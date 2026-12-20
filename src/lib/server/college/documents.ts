import "server-only";

import { createHash } from "node:crypto";
import { desc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { MAX_COLLEGE_DOC_BYTES, isCollegeTopic } from "@/lib/college";
import { errorName, logEvent } from "@/lib/server/audit";
import { getAdminClient } from "@/lib/supabase/admin";

import { deleteChunks, replaceChunks } from "./indexing";
import {
  bytesLookLikePdf,
  chunkMarkdown,
  chunkPdfPages,
  safeFileName,
  type RawChunk,
} from "./text";

export const COLLEGE_DOCS_BUCKET = "college-documents";

export type CollegeDocRow = typeof schema.collegeDocuments.$inferSelect;

let bucketReady = false;

export async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const admin = getAdminClient();
  const { data } = await admin.storage.getBucket(COLLEGE_DOCS_BUCKET);
  if (!data) {
    const { error } = await admin.storage.createBucket(COLLEGE_DOCS_BUCKET, {
      public: false,
      fileSizeLimit: MAX_COLLEGE_DOC_BYTES,
      allowedMimeTypes: ["application/pdf", "text/plain", "text/markdown"],
    });
    if (error && !/already exists/i.test(error.message)) throw error;
  }
  bucketReady = true;
}

export function resolveMediaType(
  fileName: string,
  declared: string,
): string | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf") && declared === "application/pdf") return declared;
  if (lower.endsWith(".md") || lower.endsWith(".markdown"))
    return "text/markdown";
  if (lower.endsWith(".txt")) return "text/plain";
  if (declared === "application/pdf" && lower.endsWith(".pdf")) return declared;
  return null;
}

export async function listDocuments(): Promise<CollegeDocRow[]> {
  return db
    .select()
    .from(schema.collegeDocuments)
    .orderBy(desc(schema.collegeDocuments.createdAt));
}

export async function listReadyDocuments(
  topic?: string | null,
): Promise<CollegeDocRow[]> {
  const rows = await db
    .select()
    .from(schema.collegeDocuments)
    .where(eq(schema.collegeDocuments.status, "ready"))
    .orderBy(desc(schema.collegeDocuments.createdAt));
  return topic ? rows.filter((r) => r.topic === topic) : rows;
}

export async function getDocument(id: string): Promise<CollegeDocRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(schema.collegeDocuments)
    .where(eq(schema.collegeDocuments.id, id))
    .limit(1);
  return row ?? null;
}

export type CreateUploadResult =
  | { ok: true; id: string; path: string; token: string }
  | { ok: false; error: string };

/** Step 1: reserve a row and a signed URL so the browser uploads straight to storage. */
export async function createDocumentUpload(args: {
  userId: string;
  title: string;
  topic: string;
  description: string;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  effectiveDate: Date | null;
}): Promise<CreateUploadResult> {
  if (!isCollegeTopic(args.topic)) return { ok: false, error: "Pick a topic." };
  const mediaType = resolveMediaType(args.fileName, args.mediaType);
  if (!mediaType) {
    return { ok: false, error: "Upload a PDF, a .txt file, or a .md file." };
  }
  if (args.sizeBytes <= 0 || args.sizeBytes > MAX_COLLEGE_DOC_BYTES) {
    return {
      ok: false,
      error: `Files must be under ${Math.round(MAX_COLLEGE_DOC_BYTES / 1024 / 1024)} MB.`,
    };
  }
  await ensureBucket();

  const [row] = await db
    .insert(schema.collegeDocuments)
    .values({
      title: args.title,
      topic: args.topic,
      description: args.description,
      fileName: args.fileName,
      mediaType,
      sizeBytes: args.sizeBytes,
      effectiveDate: args.effectiveDate,
      uploadedBy: args.userId,
      status: "uploading",
    })
    .returning({ id: schema.collegeDocuments.id });

  const path = `${row.id}/${safeFileName(args.fileName)}`;
  const admin = getAdminClient();
  const { data, error } = await admin.storage
    .from(COLLEGE_DOCS_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    await db
      .delete(schema.collegeDocuments)
      .where(eq(schema.collegeDocuments.id, row.id));
    return { ok: false, error: "Could not prepare the upload. Try again." };
  }
  await db
    .update(schema.collegeDocuments)
    .set({ storagePath: path })
    .where(eq(schema.collegeDocuments.id, row.id));
  return { ok: true, id: row.id, path, token: data.token };
}

async function extractChunks(
  bytes: Uint8Array,
  mediaType: string,
): Promise<{ chunks: RawChunk[]; pages: number }> {
  if (mediaType === "application/pdf") {
    if (!bytesLookLikePdf(bytes)) throw new Error("content_mismatch");
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    const extracted = await extractText(pdf);
    return {
      chunks: chunkPdfPages(extracted.text),
      pages: extracted.totalPages,
    };
  }
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return { chunks: chunkMarkdown(text), pages: 0 };
}

export type FinalizeResult =
  | { ok: true; chunks: number; embedded: number }
  | { ok: false; error: string };

/** Step 2: read the uploaded file, extract text, chunk, index, mark ready. */
export async function processDocument(id: string): Promise<FinalizeResult> {
  const doc = await getDocument(id);
  if (!doc) return { ok: false, error: "Document not found." };

  await db
    .update(schema.collegeDocuments)
    .set({ status: "processing", error: null, updatedAt: new Date() })
    .where(eq(schema.collegeDocuments.id, id));

  const fail = async (message: string): Promise<FinalizeResult> => {
    await db
      .update(schema.collegeDocuments)
      .set({ status: "failed", error: message, updatedAt: new Date() })
      .where(eq(schema.collegeDocuments.id, id));
    return { ok: false, error: message };
  };

  try {
    const admin = getAdminClient();
    const { data, error } = await admin.storage
      .from(COLLEGE_DOCS_BUCKET)
      .download(doc.storagePath);
    if (error || !data) {
      return fail("The file did not reach storage. Upload it again.");
    }
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_COLLEGE_DOC_BYTES) {
      return fail("The uploaded file is empty or too large.");
    }

    const hash = createHash("sha256").update(bytes).digest("hex");
    const duplicates = await db
      .select({
        id: schema.collegeDocuments.id,
        title: schema.collegeDocuments.title,
      })
      .from(schema.collegeDocuments)
      .where(eq(schema.collegeDocuments.contentHash, hash));
    const dup = duplicates.find((d) => d.id !== id);
    if (dup)
      return fail(`This file is already in the library as "${dup.title}".`);

    const { chunks, pages } = await extractChunks(bytes, doc.mediaType);
    if (chunks.length === 0) {
      return fail(
        "No readable text found. Scanned image PDFs need OCR before upload.",
      );
    }

    const result = await replaceChunks(
      {
        sourceType: "document",
        sourceId: id,
        title: doc.title,
        topic: doc.topic,
      },
      chunks,
    );
    await db
      .update(schema.collegeDocuments)
      .set({
        status: "ready",
        error: null,
        contentHash: hash,
        pageCount: pages,
        chunkCount: chunks.length,
        sizeBytes: bytes.byteLength,
        updatedAt: new Date(),
      })
      .where(eq(schema.collegeDocuments.id, id));
    logEvent("college_document_ready", {
      documentId: id,
      chunks: chunks.length,
      embedded: result.embedded,
    });
    return { ok: true, chunks: chunks.length, embedded: result.embedded };
  } catch (err) {
    logEvent("college_document_failed", {
      documentId: id,
      errorName: errorName(err),
    });
    return fail(
      err instanceof Error && err.message === "content_mismatch"
        ? "That file is not a real PDF."
        : "Could not read this file.",
    );
  }
}

export async function updateDocumentMeta(
  id: string,
  patch: {
    title: string;
    topic: string;
    description: string;
    effectiveDate: Date | null;
  },
): Promise<void> {
  const doc = await getDocument(id);
  if (!doc) return;
  await db
    .update(schema.collegeDocuments)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.collegeDocuments.id, id));
  // Titles and topics are stored on chunks for search; refresh them.
  if (doc.status === "ready") await processDocument(id);
}

export async function deleteDocument(id: string): Promise<boolean> {
  const doc = await getDocument(id);
  if (!doc) return false;
  await deleteChunks("document", id);
  await db
    .delete(schema.collegeDocuments)
    .where(eq(schema.collegeDocuments.id, id));
  if (doc.storagePath) {
    try {
      await getAdminClient()
        .storage.from(COLLEGE_DOCS_BUCKET)
        .remove([doc.storagePath]);
    } catch (err) {
      logEvent("college_storage_cleanup_failed", { errorName: errorName(err) });
    }
  }
  return true;
}

export async function signedDocumentUrl(
  doc: CollegeDocRow,
): Promise<string | null> {
  if (!doc.storagePath || doc.status !== "ready") return null;
  const { data, error } = await getAdminClient()
    .storage.from(COLLEGE_DOCS_BUCKET)
    .createSignedUrl(doc.storagePath, 60 * 60);
  return error || !data ? null : data.signedUrl;
}
