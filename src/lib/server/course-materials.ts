import { and, asc, count, eq, isNull, lt, lte, ne, or, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { errorName, logEvent } from "@/lib/server/audit";
import { getAdminClient } from "@/lib/supabase/admin";

export const COURSE_MATERIALS_BUCKET = "course-materials";

export const COURSE_MEDIA = [
  "application/pdf",
  "text/plain",
  "text/markdown",
] as const;

export const MAX_MATERIAL_FILE_BYTES = 50 * 1024 * 1024;

// Supabase signed upload tokens are valid for two hours. Keep the attempt row
// for at least that long so a token cannot recreate a path whose accounting
// record has already been deleted.
export const MATERIAL_UPLOAD_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
export const MATERIAL_UPLOAD_EXPIRY_GRACE_MS = 10 * 60 * 1000;
const MATERIAL_UPLOAD_RETENTION_MS =
  MATERIAL_UPLOAD_TOKEN_TTL_MS + MATERIAL_UPLOAD_EXPIRY_GRACE_MS;

function quotaSetting(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export const MAX_MATERIALS_PER_COURSE = quotaSetting(
  process.env.MAX_MATERIALS_PER_COURSE,
  20,
);

export const COURSE_STORAGE_BUDGET_BYTES = quotaSetting(
  process.env.COURSE_STORAGE_BUDGET_BYTES,
  200 * 1024 * 1024,
);

export type MaterialRow = typeof schema.courseMaterials.$inferSelect;

export const MATERIAL_PROCESSING_LEASE_MS = 2 * 60 * 1000;
export const READING_GENERATION_LEASE_MS = 15 * 60 * 1000;

export async function claimMaterialProcessing(
  courseId: string,
  materialId: string,
): Promise<Date | null> {
  const claimedAt = new Date();
  const staleBefore = new Date(
    claimedAt.getTime() - MATERIAL_PROCESSING_LEASE_MS,
  );
  const [claimed] = await db
    .update(schema.courseMaterials)
    .set({ processingClaimedAt: claimedAt })
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.courseId, courseId),
        eq(schema.courseMaterials.uploadState, "committed"),
        or(
          isNull(schema.courseMaterials.processingClaimedAt),
          lt(schema.courseMaterials.processingClaimedAt, staleBefore),
        ),
      ),
    )
    .returning({ id: schema.courseMaterials.id });
  return claimed ? claimedAt : null;
}

export async function releaseMaterialProcessing(
  materialId: string,
  claimedAt: Date,
): Promise<void> {
  await db
    .update(schema.courseMaterials)
    .set({ processingClaimedAt: null })
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.processingClaimedAt, claimedAt),
      ),
    );
}

export function materialExt(mediaType: string): string {
  switch (mediaType) {
    case "application/pdf":
      return "pdf";
    case "text/markdown":
      return "md";
    default:
      return "txt";
  }
}

export async function listMaterials(
  courseId: string,
  kind?: "reference" | "reading",
): Promise<MaterialRow[]> {
  return db
    .select()
    .from(schema.courseMaterials)
    .where(
      and(
        eq(schema.courseMaterials.courseId, courseId),
        eq(schema.courseMaterials.uploadState, "committed"),
        kind ? eq(schema.courseMaterials.kind, kind) : undefined,
      ),
    )
    .orderBy(asc(schema.courseMaterials.createdAt));
}

// List pages need metadata and the reading brief, never the extracted text of
// every PDF. Keep full rows available through listMaterials/getMaterial for
// processing paths that need them.
export async function listMaterialSummaries(
  courseId: string,
  kind?: "reference" | "reading",
) {
  return db
    .select({
      id: schema.courseMaterials.id,
      fileName: schema.courseMaterials.fileName,
      mediaType: schema.courseMaterials.mediaType,
      sizeBytes: schema.courseMaterials.sizeBytes,
      kind: schema.courseMaterials.kind,
      status: schema.courseMaterials.status,
      error: schema.courseMaterials.error,
      chunkCount: schema.courseMaterials.chunkCount,
      brief: schema.courseMaterials.brief,
    })
    .from(schema.courseMaterials)
    .where(
      and(
        eq(schema.courseMaterials.courseId, courseId),
        eq(schema.courseMaterials.uploadState, "committed"),
        kind ? eq(schema.courseMaterials.kind, kind) : undefined,
      ),
    )
    .orderBy(asc(schema.courseMaterials.createdAt));
}

export async function getMaterial(
  courseId: string,
  materialId: string,
): Promise<MaterialRow | null> {
  const [row] = await db
    .select()
    .from(schema.courseMaterials)
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.courseId, courseId),
        eq(schema.courseMaterials.uploadState, "committed"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export type SignResult =
  | {
      ok: true;
      materialId: string;
      path: string;
      token: string;
    }
  | { ok: false; error: string };

export async function lockCourse(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  courseId: string,
): Promise<void> {
  await tx.execute(
    sql`select ${schema.courses.id} from ${schema.courses} where ${schema.courses.id} = ${courseId} for update`,
  );
}

async function ensureCourseMaterialsBucket(
  requestedBytes: number,
): Promise<boolean> {
  try {
    const admin = getAdminClient();
    const current = await admin.storage.getBucket(COURSE_MATERIALS_BUCKET);
    if (current.error || !current.data) return false;

    const allowed = current.data.allowed_mime_types ?? [];
    const configured =
      current.data.public === false &&
      Number(current.data.file_size_limit) === MAX_MATERIAL_FILE_BYTES &&
      COURSE_MEDIA.every((type) => allowed.includes(type));
    if (configured) return requestedBytes <= MAX_MATERIAL_FILE_BYTES;
    if (!configured) {
      const updated = await admin.storage.updateBucket(
        COURSE_MATERIALS_BUCKET,
        {
          public: false,
          fileSizeLimit: MAX_MATERIAL_FILE_BYTES,
          allowedMimeTypes: [...COURSE_MEDIA],
        },
      );
      if (updated.error) return false;
    }

    const checked = await admin.storage.getBucket(COURSE_MATERIALS_BUCKET);
    const limit = Number(checked.data?.file_size_limit);
    return (
      !checked.error &&
      checked.data?.public === false &&
      Number.isFinite(limit) &&
      limit > 0 &&
      limit >= requestedBytes &&
      limit <= MAX_MATERIAL_FILE_BYTES &&
      COURSE_MEDIA.every((type) =>
        (checked.data?.allowed_mime_types ?? []).includes(type),
      )
    );
  } catch (err) {
    logEvent("course_bucket_check_failed", { errorName: errorName(err) });
    return false;
  }
}

type ObjectSizeResult =
  | { ok: true; size: number }
  | { ok: false; notFound: boolean; errorName: string };

function isStorageNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as {
    status?: unknown;
    statusCode?: unknown;
    name?: unknown;
  };
  const statusCode = String(value.statusCode ?? "").toLowerCase();
  return (
    value.status === 404 ||
    statusCode === "404" ||
    statusCode === "not_found" ||
    statusCode === "nosuchkey" ||
    value.name === "NotFound"
  );
}

async function storedObjectSize(
  storagePath: string,
): Promise<ObjectSizeResult> {
  try {
    const object = await getAdminClient()
      .storage.from(COURSE_MATERIALS_BUCKET)
      .info(storagePath);
    if (object.error || !object.data) {
      return {
        ok: false,
        notFound: isStorageNotFound(object.error),
        errorName: object.error?.name ?? "StorageInfoError",
      };
    }
    const size = Number(object.data.size);
    if (!Number.isSafeInteger(size) || size < 0) {
      return {
        ok: false,
        notFound: false,
        errorName: "InvalidStorageMetadata",
      };
    }
    return { ok: true, size };
  } catch (err) {
    return {
      ok: false,
      notFound: isStorageNotFound(err),
      errorName: errorName(err),
    };
  }
}

async function rejectUploadAttempt(
  courseId: string,
  materialId: string,
  error: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const rejected = await tx
      .update(schema.courseMaterials)
      .set({
        uploadState: "rejected",
        reservedBytes: MAX_MATERIAL_FILE_BYTES,
        sizeBytes: 0,
        contentHash: null,
        status: "failed",
        error,
      })
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
          eq(schema.courseMaterials.uploadState, "reserved"),
        ),
      )
      .returning({ id: schema.courseMaterials.id });
    return rejected.length > 0;
  });
}

export async function createMaterialForUpload(args: {
  courseId: string;
  userId: string;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  contentHash?: string | null;
  kind?: "reference" | "reading";
}): Promise<SignResult> {
  if (!(COURSE_MEDIA as readonly string[]).includes(args.mediaType)) {
    return {
      ok: false,
      error: "Only PDF, plain text, and Markdown files work here.",
    };
  }
  if (
    !Number.isSafeInteger(args.sizeBytes) ||
    args.sizeBytes <= 0 ||
    args.sizeBytes > MAX_MATERIAL_FILE_BYTES
  ) {
    return { ok: false, error: "Files can be up to 50 MB each." };
  }

  if (!(await ensureCourseMaterialsBucket(args.sizeBytes))) {
    return {
      ok: false,
      error: "Course uploads are temporarily unavailable. Try again shortly.",
    };
  }

  const safeName = args.fileName.trim().slice(0, 200);
  const expiresAt = new Date(Date.now() + MATERIAL_UPLOAD_RETENTION_MS);
  const reserved: { id: string; path: string } | { error: string } =
    await db.transaction(async (tx) => {
      await lockCourse(tx, args.courseId);

      if (args.contentHash) {
        const [dupe] = await tx
          .select({ fileName: schema.courseMaterials.fileName })
          .from(schema.courseMaterials)
          .where(
            and(
              eq(schema.courseMaterials.courseId, args.courseId),
              sql`(${schema.courseMaterials.uploadState} = 'committed' or ${schema.courseMaterials.uploadExpiresAt} > now())`,
              eq(schema.courseMaterials.contentHash, args.contentHash),
            ),
          )
          .limit(1);
        if (dupe)
          return {
            error: `This file is already in the course as ${dupe.fileName}.`,
          };
      }

      const [usage] = await tx
        .select({
          files: sql<number>`coalesce(sum(case when ${schema.courseMaterials.uploadState} = 'committed' or ${schema.courseMaterials.uploadExpiresAt} > now() then 1 else 0 end), 0)`,
          bytes: sql<number>`coalesce(sum(case when ${schema.courseMaterials.uploadState} = 'committed' then ${schema.courseMaterials.sizeBytes} when ${schema.courseMaterials.uploadExpiresAt} > now() then ${schema.courseMaterials.reservedBytes} else 0 end), 0)`,
        })
        .from(schema.courseMaterials)
        .where(eq(schema.courseMaterials.courseId, args.courseId));
      if (Number(usage?.files ?? 0) >= MAX_MATERIALS_PER_COURSE) {
        return {
          error: `A course can hold up to ${MAX_MATERIALS_PER_COURSE} files. Delete one first.`,
        };
      }
      if (
        Number(usage?.bytes ?? 0) + MAX_MATERIAL_FILE_BYTES >
        COURSE_STORAGE_BUDGET_BYTES
      ) {
        return {
          error: "This course is out of storage space. Delete a file first.",
        };
      }

      const [row] = await tx
        .insert(schema.courseMaterials)
        .values({
          courseId: args.courseId,
          uploadedBy: args.userId,
          storagePath: "",
          fileName: safeName,
          mediaType: args.mediaType,
          sizeBytes: args.sizeBytes,
          uploadState: "reserved",
          reservedBytes: MAX_MATERIAL_FILE_BYTES,
          uploadExpiresAt: expiresAt,
          contentHash: args.contentHash ?? null,
          kind: args.kind ?? "reference",
        })
        .returning({ id: schema.courseMaterials.id });
      const path = `${args.courseId}/${row.id}.${materialExt(args.mediaType)}`;
      await tx
        .update(schema.courseMaterials)
        .set({ storagePath: path })
        .where(eq(schema.courseMaterials.id, row.id));
      return { id: row.id, path };
    });
  if ("error" in reserved) return { ok: false, error: reserved.error };

  const admin = getAdminClient();
  let signed: Awaited<
    ReturnType<ReturnType<typeof admin.storage.from>["createSignedUploadUrl"]>
  >;
  try {
    signed = await admin.storage
      .from(COURSE_MATERIALS_BUCKET)
      .createSignedUploadUrl(reserved.path);
  } catch (err) {
    await rejectUploadAttempt(
      args.courseId,
      reserved.id,
      "Upload URL creation failed.",
    );
    logEvent("course_upload_sign_failed", {
      courseId: args.courseId,
      errorName: errorName(err),
    });
    return {
      ok: false,
      error: "Could not prepare the upload. Try again shortly.",
    };
  }
  if (signed.error || !signed.data) {
    await rejectUploadAttempt(
      args.courseId,
      reserved.id,
      "Upload URL creation failed.",
    );
    logEvent("course_upload_sign_failed", {
      courseId: args.courseId,
      errorName: signed.error?.name ?? "unknown",
    });
    return {
      ok: false,
      error: "Could not prepare the upload. Try again shortly.",
    };
  }

  // Start retention after Supabase returns because the token is minted during
  // that call. The pre-call expiry above remains a conservative fallback if
  // the request outcome is uncertain or this update fails.
  await db.transaction(async (tx) => {
    await lockCourse(tx, args.courseId);
    await tx
      .update(schema.courseMaterials)
      .set({
        uploadExpiresAt: new Date(Date.now() + MATERIAL_UPLOAD_RETENTION_MS),
      })
      .where(
        and(
          eq(schema.courseMaterials.id, reserved.id),
          eq(schema.courseMaterials.uploadState, "reserved"),
        ),
      );
  });

  return {
    ok: true,
    materialId: reserved.id,
    path: reserved.path,
    token: signed.data.token,
  };
}

export type FinalizeUploadResult =
  | { ok: true; sizeBytes: number }
  | {
      ok: false;
      reason: "not_found" | "not_uploaded" | "rejected" | "retryable";
      error: string;
    };

export async function finalizeMaterialUpload(
  courseId: string,
  materialId: string,
): Promise<FinalizeUploadResult> {
  const [attempt] = await db
    .select()
    .from(schema.courseMaterials)
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.courseId, courseId),
      ),
    )
    .limit(1);
  if (!attempt) {
    return {
      ok: false,
      reason: "not_found",
      error: "That upload no longer exists.",
    };
  }
  if (attempt.uploadState === "committed") {
    return { ok: true, sizeBytes: attempt.sizeBytes };
  }
  if (attempt.uploadState !== "reserved") {
    return {
      ok: false,
      reason: "rejected",
      error: "That upload can no longer be used.",
    };
  }

  const objectSize = await storedObjectSize(attempt.storagePath);
  if (!objectSize.ok && !objectSize.notFound) {
    logEvent("course_upload_info_failed", {
      courseId,
      materialId,
      errorName: objectSize.errorName,
    });
    const committed = await getMaterial(courseId, materialId);
    if (committed) return { ok: true, sizeBytes: committed.sizeBytes };
    return {
      ok: false,
      reason: "retryable",
      error: "Storage could not verify this upload yet. Try again shortly.",
    };
  }
  if (!objectSize.ok) {
    const rejected = await rejectUploadAttempt(
      courseId,
      materialId,
      "The uploaded object could not be verified.",
    );
    if (!rejected) {
      const committed = await getMaterial(courseId, materialId);
      if (committed) return { ok: true, sizeBytes: committed.sizeBytes };
    } else {
      await removeMaterialObject(attempt.storagePath);
    }
    return {
      ok: false,
      reason: "not_uploaded",
      error: "The file did not reach storage. Try uploading it again.",
    };
  }
  const actualSize = objectSize.size;

  const outcome = await db.transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const [current] = await tx
      .select()
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
        ),
      )
      .limit(1);
    if (!current) return { kind: "not_found" as const };
    if (current.uploadState === "committed") {
      return { kind: "committed" as const, sizeBytes: current.sizeBytes };
    }
    if (current.uploadState !== "reserved")
      return { kind: "rejected" as const };

    if (
      current.uploadExpiresAt === null ||
      current.uploadExpiresAt <= new Date()
    ) {
      await tx
        .update(schema.courseMaterials)
        .set({
          uploadState: "rejected",
          reservedBytes: 0,
          sizeBytes: 0,
          uploadExpiresAt: current.uploadExpiresAt ?? new Date(),
          contentHash: null,
          status: "failed",
          error: "Upload authorization expired before finalization.",
        })
        .where(eq(schema.courseMaterials.id, materialId));
      return { kind: "invalid" as const };
    }

    const invalidSize =
      actualSize > MAX_MATERIAL_FILE_BYTES || actualSize !== current.sizeBytes;
    const [used] = await tx
      .select({
        value: sql<number>`coalesce(sum(${schema.courseMaterials.sizeBytes}), 0)`,
      })
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.courseId, courseId),
          eq(schema.courseMaterials.uploadState, "committed"),
          ne(schema.courseMaterials.id, materialId),
        ),
      );
    if (
      invalidSize ||
      Number(used?.value ?? 0) + actualSize > COURSE_STORAGE_BUDGET_BYTES
    ) {
      await tx
        .update(schema.courseMaterials)
        .set({
          uploadState: "rejected",
          reservedBytes: MAX_MATERIAL_FILE_BYTES,
          sizeBytes: 0,
          uploadExpiresAt: current.uploadExpiresAt ?? new Date(),
          contentHash: null,
          status: "failed",
          error: invalidSize
            ? "Uploaded size did not match the signed request."
            : "Course storage quota exceeded.",
        })
        .where(eq(schema.courseMaterials.id, materialId));
      return { kind: "invalid" as const };
    }

    await tx
      .update(schema.courseMaterials)
      .set({
        uploadState: "committed",
        reservedBytes: 0,
        sizeBytes: actualSize,
        finalizedAt: new Date(),
        error: null,
      })
      .where(eq(schema.courseMaterials.id, materialId));
    return { kind: "committed" as const, sizeBytes: actualSize };
  });

  if (outcome.kind === "committed") {
    return { ok: true, sizeBytes: outcome.sizeBytes };
  }
  if (outcome.kind === "not_found") {
    return {
      ok: false,
      reason: "not_found",
      error: "That upload no longer exists.",
    };
  }
  if (outcome.kind === "invalid")
    await removeMaterialObject(attempt.storagePath);
  return {
    ok: false,
    reason: "rejected",
    error:
      outcome.kind === "invalid"
        ? "The uploaded file did not match the signed request."
        : "That upload can no longer be used.",
  };
}

export async function downloadMaterialBytes(
  material: MaterialRow,
): Promise<Uint8Array> {
  const download = async (): Promise<Uint8Array | null> => {
    const { data, error } = await getAdminClient()
      .storage.from(COURSE_MATERIALS_BUCKET)
      .download(material.storagePath);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  };
  const matches = (bytes: Uint8Array | null): bytes is Uint8Array =>
    bytes !== null &&
    bytes.byteLength > 0 &&
    bytes.byteLength <= MAX_MATERIAL_FILE_BYTES &&
    bytes.byteLength === material.sizeBytes;

  const first = await download();
  if (matches(first)) return first;
  const retry = await download();
  if (matches(retry)) return retry;

  // A short response or transient download failure is not evidence that the
  // durable object changed. Quarantine only when the trusted metadata endpoint
  // confirms deletion or a different stored size.
  const verified = await storedObjectSize(material.storagePath);
  if (!verified.ok && !verified.notFound) {
    throw new Error(
      `course_material_download_unverified: ${verified.errorName}`,
    );
  }
  if (verified.ok && verified.size === material.sizeBytes) {
    throw new Error("course_material_download_incomplete");
  }

  {
    await db.transaction(async (tx) => {
      await lockCourse(tx, material.courseId);
      await tx
        .delete(schema.courseChunks)
        .where(eq(schema.courseChunks.materialId, material.id));
      await tx
        .update(schema.courseMaterials)
        .set({
          uploadState: "rejected",
          reservedBytes:
            material.uploadExpiresAt && material.uploadExpiresAt > new Date()
              ? MAX_MATERIAL_FILE_BYTES
              : 0,
          sizeBytes: 0,
          contentHash: null,
          pageText: null,
          brief: null,
          chunkCount: 0,
          status: "failed",
          uploadExpiresAt: material.uploadExpiresAt ?? new Date(),
          error: "Stored object size changed after upload verification.",
        })
        .where(
          and(
            eq(schema.courseMaterials.id, material.id),
            eq(schema.courseMaterials.courseId, material.courseId),
            eq(schema.courseMaterials.uploadState, "committed"),
          ),
        );
    });
    await removeMaterialObject(material.storagePath);
    throw new Error("course_material_size_mismatch");
  }
}

export async function removeMaterialObject(
  storagePath: string,
): Promise<boolean> {
  if (storagePath.length === 0) return true;
  try {
    const admin = getAdminClient();
    const { error } = await admin.storage
      .from(COURSE_MATERIALS_BUCKET)
      .remove([storagePath]);
    if (error) {
      logEvent("course_storage_cleanup_failed", {
        errorName: error.name || "StorageError",
      });
      return false;
    }
    return true;
  } catch (err) {
    logEvent("course_storage_cleanup_failed", { errorName: errorName(err) });
    return false;
  }
}

// A reading session outlives a request: a student may sit with an article for
// half an hour, and pdf.js keeps fetching pages the whole time. A short-lived
// URL would 403 mid-read.
export const MATERIAL_URL_TTL_SECONDS = 4 * 60 * 60;

export async function createMaterialSignedUrl(
  storagePath: string,
): Promise<string | null> {
  if (storagePath.length === 0) return null;
  const admin = getAdminClient();
  const { data, error } = await admin.storage
    .from(COURSE_MATERIALS_BUCKET)
    .createSignedUrl(storagePath, MATERIAL_URL_TTL_SECONDS);
  if (error || !data) {
    logEvent("course_material_sign_failed", {
      errorName: error?.name ?? "unknown",
    });
    return null;
  }
  return data.signedUrl;
}

export type DeleteMaterialResult =
  | { ok: true }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "processing" }
  | { ok: false; reason: "in_use"; sessions: number };

// Reading sessions hold assessed student reasoning. An instructor tidying up
// files must not destroy that as a side effect, so deletion is refused while
// sessions exist and the material is archived instead. The restrict FK on
// reading_sessions.material_id enforces this at the database level too.
export async function deleteMaterial(
  courseId: string,
  materialId: string,
): Promise<DeleteMaterialResult> {
  const result = await db.transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const [material] = await tx
      .select()
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
          eq(schema.courseMaterials.uploadState, "committed"),
        ),
      )
      .limit(1)
      .for("update");
    if (!material) return { kind: "not_found" as const };
    const now = Date.now();
    if (
      (material.processingClaimedAt &&
        material.processingClaimedAt >
          new Date(now - MATERIAL_PROCESSING_LEASE_MS)) ||
      (material.readingGenerationClaimedAt &&
        material.readingGenerationClaimedAt >
          new Date(now - READING_GENERATION_LEASE_MS))
    ) {
      return { kind: "processing" as const };
    }

    const [sessions] = await tx
      .select({ value: count() })
      .from(schema.readingSessions)
      .where(eq(schema.readingSessions.materialId, materialId));
    const inUse = sessions?.value ?? 0;
    if (inUse > 0) return { kind: "in_use" as const, sessions: inUse };

    const cleanupAfter =
      material.uploadExpiresAt && material.uploadExpiresAt > new Date()
        ? material.uploadExpiresAt
        : new Date();
    await tx
      .delete(schema.courseChunks)
      .where(eq(schema.courseChunks.materialId, materialId));
    await tx
      .update(schema.courseMaterials)
      .set({
        uploadState: "deleted",
        reservedBytes:
          material.uploadExpiresAt && material.uploadExpiresAt > new Date()
            ? MAX_MATERIAL_FILE_BYTES
            : 0,
        sizeBytes: 0,
        uploadExpiresAt: cleanupAfter,
        contentHash: null,
        pageText: null,
        brief: null,
        chunkCount: 0,
        status: "failed",
        error: "Deleted.",
      })
      .where(eq(schema.courseMaterials.id, materialId));
    await tx
      .update(schema.courses)
      .set({
        starters: null,
        materialRevision: sql`${schema.courses.materialRevision} + 1`,
      })
      .where(eq(schema.courses.id, courseId));
    return {
      kind: "deleted" as const,
      storagePath: material.storagePath,
      cleanupAfter,
    };
  });
  if (result.kind === "not_found") return { ok: false, reason: "not_found" };
  if (result.kind === "processing") {
    return { ok: false, reason: "processing" };
  }
  if (result.kind === "in_use") {
    return { ok: false, reason: "in_use", sessions: result.sessions };
  }
  const objectRemoved = await removeMaterialObject(result.storagePath);
  if (objectRemoved && result.cleanupAfter <= new Date()) {
    await db.transaction(async (tx) => {
      await lockCourse(tx, courseId);
      await tx
        .delete(schema.courseMaterials)
        .where(
          and(
            eq(schema.courseMaterials.id, materialId),
            eq(schema.courseMaterials.uploadState, "deleted"),
            lte(schema.courseMaterials.uploadExpiresAt, new Date()),
          ),
        );
    });
  }
  return { ok: true };
}

export async function setMaterialArchived(
  courseId: string,
  materialId: string,
  archived: boolean,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const [updated] = await tx
      .update(schema.courseMaterials)
      .set({ status: archived ? "archived" : "ready" })
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
          eq(schema.courseMaterials.uploadState, "committed"),
          eq(schema.courseMaterials.status, archived ? "ready" : "archived"),
        ),
      )
      .returning({ id: schema.courseMaterials.id });
    if (!updated) return false;

    await tx
      .update(schema.courses)
      .set({
        starters: null,
        materialRevision: sql`${schema.courses.materialRevision} + 1`,
      })
      .where(eq(schema.courses.id, courseId));
    return true;
  });
}

export async function purgeOwnedCoursesStorage(userId: string): Promise<void> {
  const rows = await db
    .select({ storagePath: schema.courseMaterials.storagePath })
    .from(schema.courseMaterials)
    .innerJoin(
      schema.courses,
      eq(schema.courses.id, schema.courseMaterials.courseId),
    )
    .where(eq(schema.courses.ownerId, userId));
  const paths = rows.map((r) => r.storagePath).filter((p) => p.length > 0);
  if (paths.length === 0) return;

  const admin = getAdminClient();
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    try {
      const { error } = await admin.storage
        .from(COURSE_MATERIALS_BUCKET)
        .remove(batch);
      if (error) {
        logEvent("course_storage_cleanup_failed", {
          errorName: error.name || "StorageError",
        });
      }
    } catch (err) {
      logEvent("course_storage_cleanup_failed", { errorName: errorName(err) });
    }
  }
}

export async function purgeCourseStorage(courseId: string): Promise<void> {
  const materials = await db
    .select({ storagePath: schema.courseMaterials.storagePath })
    .from(schema.courseMaterials)
    .where(eq(schema.courseMaterials.courseId, courseId));
  const paths = materials.map((m) => m.storagePath).filter((p) => p.length > 0);
  if (paths.length === 0) return;
  try {
    const admin = getAdminClient();
    const { error } = await admin.storage
      .from(COURSE_MATERIALS_BUCKET)
      .remove(paths);
    if (error) {
      logEvent("course_storage_cleanup_failed", {
        errorName: error.name || "StorageError",
      });
    }
  } catch (err) {
    logEvent("course_storage_cleanup_failed", { errorName: errorName(err) });
  }
}

export async function insertChunkRows(
  materialId: string,
  courseId: string,
  chunks: { content: string; page: number | null }[],
): Promise<void> {
  const BATCH = 200;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const slice = chunks.slice(i, i + BATCH);
    await db
      .insert(schema.courseChunks)
      .values(
        slice.map((chunk, j) => ({
          materialId,
          courseId,
          idx: i + j,
          page: chunk.page,
          content: chunk.content,
        })),
      )
      .onConflictDoNothing();
  }
  await db
    .update(schema.courseMaterials)
    .set({ chunkCount: chunks.length })
    .where(eq(schema.courseMaterials.id, materialId));
}

export async function deleteChunksForMaterial(
  materialId: string,
): Promise<void> {
  await db
    .delete(schema.courseChunks)
    .where(eq(schema.courseChunks.materialId, materialId));
  await db
    .update(schema.courseMaterials)
    .set({ chunkCount: 0 })
    .where(eq(schema.courseMaterials.id, materialId));
}

export type PendingChunk = { id: string; content: string };

export async function nextPendingChunks(
  materialId: string,
  limit: number,
): Promise<PendingChunk[]> {
  return db
    .select({
      id: schema.courseChunks.id,
      content: schema.courseChunks.content,
    })
    .from(schema.courseChunks)
    .where(
      and(
        eq(schema.courseChunks.materialId, materialId),
        isNull(schema.courseChunks.embedding),
      ),
    )
    .orderBy(asc(schema.courseChunks.idx))
    .limit(limit);
}

export async function countChunks(
  materialId: string,
): Promise<{ total: number; embedded: number }> {
  const [row] = await db
    .select({
      total: count(),
      embedded: count(schema.courseChunks.embedding),
    })
    .from(schema.courseChunks)
    .where(eq(schema.courseChunks.materialId, materialId));
  return { total: row?.total ?? 0, embedded: row?.embedded ?? 0 };
}

export async function saveChunkEmbeddings(
  rows: { id: string; embedding: number[] }[],
): Promise<void> {
  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx
        .update(schema.courseChunks)
        .set({ embedding: row.embedding })
        .where(eq(schema.courseChunks.id, row.id));
    }
  });
}

export async function setMaterialStatus(
  courseId: string,
  materialId: string,
  status: "processing" | "ready" | "failed",
  error?: string | null,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const [material] = await tx
      .select({
        kind: schema.courseMaterials.kind,
        status: schema.courseMaterials.status,
      })
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
          eq(schema.courseMaterials.uploadState, "committed"),
        ),
      )
      .limit(1)
      .for("update");
    if (!material) return;

    await tx
      .update(schema.courseMaterials)
      .set({ status, error: error ?? null })
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.courseId, courseId),
        ),
      );

    const eligibilityChanged =
      material.kind === "reference" &&
      material.status !== status &&
      (material.status === "ready" || status === "ready");
    if (eligibilityChanged) {
      await tx
        .update(schema.courses)
        .set({
          starters: null,
          materialRevision: sql`${schema.courses.materialRevision} + 1`,
        })
        .where(eq(schema.courses.id, courseId));
    }
  });
}

export async function sweepStalledMaterials(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const stalled = await db
    .update(schema.courseMaterials)
    .set({
      status: "failed",
      error: "Processing stalled. Retry the upload processing.",
    })
    .where(
      and(
        eq(schema.courseMaterials.status, "processing"),
        eq(schema.courseMaterials.uploadState, "committed"),
        lt(schema.courseMaterials.createdAt, cutoff),
      ),
    )
    .returning({ id: schema.courseMaterials.id });
  return stalled.length;
}

// Remove abandoned/rejected upload objects only after their signed token can
// no longer recreate the exact path. The "cleaning" claim makes concurrent
// sweepers idempotent; finalization refuses any claimed attempt.
export async function cleanupExpiredMaterialUploads(
  now = new Date(),
): Promise<number> {
  const candidates = await db
    .select({
      id: schema.courseMaterials.id,
      courseId: schema.courseMaterials.courseId,
    })
    .from(schema.courseMaterials)
    .where(lte(schema.courseMaterials.uploadExpiresAt, now))
    .orderBy(asc(schema.courseMaterials.uploadExpiresAt))
    .limit(100);

  let cleaned = 0;
  for (const candidate of candidates) {
    const claimed = await db.transaction(async (tx) => {
      await lockCourse(tx, candidate.courseId);
      const [current] = await tx
        .select()
        .from(schema.courseMaterials)
        .where(eq(schema.courseMaterials.id, candidate.id))
        .limit(1);
      if (!current?.uploadExpiresAt || current.uploadExpiresAt > now) {
        return null;
      }
      if (current.uploadState === "committed") {
        await tx
          .update(schema.courseMaterials)
          .set({ uploadExpiresAt: null })
          .where(eq(schema.courseMaterials.id, current.id));
        return null;
      }
      if (current.uploadState !== "cleaning") {
        await tx
          .update(schema.courseMaterials)
          .set({ uploadState: "cleaning", reservedBytes: 0 })
          .where(eq(schema.courseMaterials.id, current.id));
      }
      return { path: current.storagePath };
    });
    if (!claimed) continue;

    const objectRemoved = await removeMaterialObject(claimed.path);
    if (!objectRemoved) continue;
    const removed = await db.transaction(async (tx) => {
      await lockCourse(tx, candidate.courseId);
      return tx
        .delete(schema.courseMaterials)
        .where(
          and(
            eq(schema.courseMaterials.id, candidate.id),
            eq(schema.courseMaterials.uploadState, "cleaning"),
            lte(schema.courseMaterials.uploadExpiresAt, now),
          ),
        )
        .returning({ id: schema.courseMaterials.id });
    });
    cleaned += removed.length;
  }
  return cleaned;
}

export async function courseStorageUsedBytes(
  courseId: string,
): Promise<number> {
  const [row] = await db
    .select({
      value: sql<number>`coalesce(sum(case when ${schema.courseMaterials.uploadState} = 'committed' then ${schema.courseMaterials.sizeBytes} when ${schema.courseMaterials.uploadExpiresAt} > now() then ${schema.courseMaterials.reservedBytes} else 0 end), 0)`,
    })
    .from(schema.courseMaterials)
    .where(eq(schema.courseMaterials.courseId, courseId));
  return Number(row?.value ?? 0);
}
