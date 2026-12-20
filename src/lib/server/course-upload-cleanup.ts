import { and, asc, eq, isNull, lt, lte, or } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { logEvent } from "@/lib/server/audit";
import { getAdminClient } from "@/lib/supabase/admin";

const COURSE_MATERIALS_BUCKET = "course-materials";
const CLEANUP_CLAIM_MS = 5 * 60 * 1000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const COURSE_MATERIAL_PATH = new RegExp(`^(${UUID})/(${UUID})[.](pdf|txt|md)$`);

export function isExactCourseMaterialPath(args: {
  courseId: string;
  materialId: string;
  storagePath: string;
}): boolean {
  const match = COURSE_MATERIAL_PATH.exec(args.storagePath);
  return match?.[1] === args.courseId && match[2] === args.materialId;
}

export async function drainCourseUploadCleanup(
  opts: { limit?: number; now?: Date } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const limit = Math.max(1, Math.min(opts.limit ?? 100, 500));
  const staleBefore = new Date(now.getTime() - CLEANUP_CLAIM_MS);
  const candidates = await db
    .select({ id: schema.courseUploadCleanup.id })
    .from(schema.courseUploadCleanup)
    .where(
      and(
        isNull(schema.courseUploadCleanup.deletedAt),
        lte(schema.courseUploadCleanup.cleanupAfter, now),
        or(
          isNull(schema.courseUploadCleanup.claimedAt),
          lt(schema.courseUploadCleanup.claimedAt, staleBefore),
        ),
      ),
    )
    .orderBy(asc(schema.courseUploadCleanup.cleanupAfter))
    .limit(limit);

  const claimed: (typeof schema.courseUploadCleanup.$inferSelect)[] = [];
  for (const candidate of candidates) {
    const [row] = await db
      .update(schema.courseUploadCleanup)
      .set({ claimedAt: now })
      .where(
        and(
          eq(schema.courseUploadCleanup.id, candidate.id),
          isNull(schema.courseUploadCleanup.deletedAt),
          lte(schema.courseUploadCleanup.cleanupAfter, now),
          or(
            isNull(schema.courseUploadCleanup.claimedAt),
            lt(schema.courseUploadCleanup.claimedAt, staleBefore),
          ),
        ),
      )
      .returning();
    if (row) claimed.push(row);
  }

  const valid = [];
  for (const row of claimed) {
    if (
      isExactCourseMaterialPath({
        courseId: row.courseId,
        materialId: row.materialId,
        storagePath: row.storagePath,
      })
    ) {
      valid.push(row);
      continue;
    }
    await db
      .update(schema.courseUploadCleanup)
      .set({ deletedAt: now, claimedAt: null })
      .where(
        and(
          eq(schema.courseUploadCleanup.id, row.id),
          eq(schema.courseUploadCleanup.claimedAt, now),
          isNull(schema.courseUploadCleanup.deletedAt),
        ),
      );
    logEvent("course_cleanup_path_rejected", {
      courseId: row.courseId,
      materialId: row.materialId,
    });
  }

  if (valid.length === 0) return 0;
  const admin = getAdminClient();
  const { error } = await admin.storage
    .from(COURSE_MATERIALS_BUCKET)
    .remove(valid.map((row) => row.storagePath));
  if (error) throw new Error("course_storage_cleanup_failed");

  let cleaned = 0;
  for (const row of valid) {
    const updated = await db
      .update(schema.courseUploadCleanup)
      .set({ deletedAt: now, claimedAt: null })
      .where(
        and(
          eq(schema.courseUploadCleanup.id, row.id),
          eq(schema.courseUploadCleanup.claimedAt, now),
          isNull(schema.courseUploadCleanup.deletedAt),
        ),
      )
      .returning({ id: schema.courseUploadCleanup.id });
    cleaned += updated.length;
  }
  return cleaned;
}
