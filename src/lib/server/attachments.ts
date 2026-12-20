import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import {
  ALLOWED_MEDIA,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from "@/lib/attachments-shared";
import { db, schema } from "@/lib/db";
import { attachmentOwnershipFilter } from "@/lib/server/attachment-security";
import { errorName, logEvent } from "@/lib/server/audit";
import {
  chatUploadUsageToday,
  completeChatUpload,
  queueFailedChatUpload,
  reserveChatUpload,
  tryChatUploadCleanup,
} from "@/lib/server/chat-upload-ledger";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export { ALLOWED_MEDIA, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_MESSAGE };

export const CHAT_UPLOADS_BUCKET = "chat-uploads";

export const MAX_MESSAGE_ATTACHMENT_BYTES = 30 * 1024 * 1024;

export const DAILY_STORAGE_BUDGET_BYTES = Number(
  process.env.STORAGE_DAILY_BUDGET_BYTES ?? 250 * 1024 * 1024,
);

export const MAX_DAILY_UPLOADS = Number(
  process.env.STORAGE_DAILY_FILE_LIMIT ?? 50,
);

export const UPLOADS_PER_MINUTE = Number(
  process.env.STORAGE_UPLOADS_PER_MINUTE ?? 20,
);

// How long the raw bytes are kept once a transcript exists. Shorter than the
// old blanket 60 days: the text substitute means purging early no longer costs
// the conversation anything, and it lowers both storage spend and how long
// student uploads sit around.
export const ATTACHMENT_RETENTION_DAYS = Number(
  process.env.ATTACHMENT_RETENTION_DAYS ?? 14,
);

// Files with no transcript have no substitute, so give them much longer before
// deleting the row outright. The catch-up sweep has many chances to fill these
// in before this fires.
export const UNTRANSCRIBED_RETENTION_DAYS = Number(
  process.env.UNTRANSCRIBED_RETENTION_DAYS ?? 30,
);

export function bytesMatchMediaType(
  bytes: Uint8Array,
  mediaType: string,
): boolean {
  const b = bytes;
  const startsWith = (sig: number[], offset = 0) =>
    sig.every((v, i) => b[offset + i] === v);
  switch (mediaType) {
    case "image/png":
      return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return startsWith([0xff, 0xd8, 0xff]);
    case "image/gif":
      return startsWith([0x47, 0x49, 0x46, 0x38]);
    case "image/webp":
      return (
        startsWith([0x52, 0x49, 0x46, 0x46]) &&
        startsWith([0x57, 0x45, 0x42, 0x50], 8)
      );
    case "application/pdf":
      return startsWith([0x25, 0x50, 0x44, 0x46, 0x2d]);
    default:
      return false;
  }
}

export type AttachmentRow = typeof schema.chatAttachments.$inferSelect;

const uuidSchema = z.string().uuid();

function isUuid(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

export function extForMedia(mediaType: string): string {
  switch (mediaType) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "application/pdf":
      return "pdf";
    default:
      return "bin";
  }
}

export async function uploadAttachment(args: {
  userId: string;
  chatId: string;
  bytes: Uint8Array;
  mediaType: string;
  fileName: string;
}): Promise<AttachmentRow> {
  const { userId, chatId, bytes, mediaType, fileName } = args;

  if (!(ALLOWED_MEDIA as readonly string[]).includes(mediaType)) {
    throw new Error("unsupported_type");
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new Error("too_large");
  }

  if (!bytesMatchMediaType(bytes, mediaType)) {
    throw new Error("content_mismatch");
  }

  const receipt = await reserveChatUpload({
    userId,
    chatId,
    sizeBytes: bytes.length,
    extension: extForMedia(mediaType),
    maxFiles: MAX_DAILY_UPLOADS,
    maxBytes: DAILY_STORAGE_BUDGET_BYTES,
  });
  try {
    const admin = getAdminClient();
    const { error } = await admin.storage
      .from(CHAT_UPLOADS_BUCKET)
      .upload(receipt.storagePath, bytes, {
        contentType: mediaType,
        upsert: false,
      });
    if (error) throw new Error("storage_upload_failed");
    return await completeChatUpload(receipt, { mediaType, fileName });
  } catch (error) {
    await queueFailedChatUpload(receipt.id);
    await tryChatUploadCleanup({ userId, chatId });
    throw error;
  }
}

export async function storageUsedTodayBytes(userId: string): Promise<number> {
  return (await chatUploadUsageToday(userId)).bytes;
}

export async function uploadsCountToday(userId: string): Promise<number> {
  return (await chatUploadUsageToday(userId)).files;
}

/**
 * Files old enough to purge whose content we already captured as text. The
 * bytes go; the row and its transcript stay, so the conversation keeps knowing
 * what was shared.
 */
export async function listPurgeableAttachments(
  beforeDays: number,
  limit = 500,
): Promise<{ id: string; storagePath: string }[]> {
  const cutoff = new Date(Date.now() - beforeDays * 86_400_000);
  return db
    .select({
      id: schema.chatAttachments.id,
      storagePath: schema.chatAttachments.storagePath,
    })
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        lt(schema.chatAttachments.createdAt, cutoff),
        isNotNull(schema.chatAttachments.transcript),
        isNull(schema.chatAttachments.storageDeletedAt),
      ),
    )
    .limit(limit);
}

/** Marks the bytes gone while keeping the row and its transcript. */
export async function markStoragePurged(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(schema.chatAttachments)
    .set({ storageDeletedAt: new Date() })
    .where(inArray(schema.chatAttachments.id, ids));
  await db
    .update(schema.chatUploadEvents)
    .set({ deletedAt: new Date() })
    .where(inArray(schema.chatUploadEvents.id, ids));
}

/**
 * Files we never managed to transcribe, kept far longer before giving up. There
 * is no text substitute for these, so deleting one loses the content for good.
 */
export async function listExpiredAttachments(
  beforeDays: number,
  limit = 500,
): Promise<{ id: string; storagePath: string }[]> {
  const cutoff = new Date(Date.now() - beforeDays * 86_400_000);
  return db
    .select({
      id: schema.chatAttachments.id,
      storagePath: schema.chatAttachments.storagePath,
    })
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        lt(schema.chatAttachments.createdAt, cutoff),
        isNull(schema.chatAttachments.transcript),
      ),
    )
    .limit(limit);
}

export async function deleteAttachmentRows(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .delete(schema.chatAttachments)
    .where(inArray(schema.chatAttachments.id, ids));
  await db
    .update(schema.chatUploadEvents)
    .set({ deletedAt: new Date() })
    .where(inArray(schema.chatUploadEvents.id, ids));
}

export async function listAttachmentsForChat(
  chatId: string,
): Promise<AttachmentRow[]> {
  if (!isUuid(chatId)) return [];
  return db
    .select()
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        eq(schema.chatAttachments.chatId, chatId),
      ),
    )
    .orderBy(asc(schema.chatAttachments.createdAt));
}

export async function getAttachmentsByIds(
  ids: string[],
  chatId: string,
): Promise<AttachmentRow[]> {
  if (!isUuid(chatId)) return [];
  const validIds = ids.filter((id) => isUuid(id));
  if (validIds.length === 0) return [];

  return db
    .select()
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        inArray(schema.chatAttachments.id, validIds),
        eq(schema.chatAttachments.chatId, chatId),
      ),
    );
}

export async function linkAttachmentsToMessage(
  ids: string[],
  messageId: string,
  chatId: string,
): Promise<void> {
  if (!isUuid(chatId) || !isUuid(messageId)) return;
  const validIds = ids.filter((id) => isUuid(id));
  if (validIds.length === 0) return;

  await db
    .update(schema.chatAttachments)
    .set({ messageId })
    .where(
      and(
        attachmentOwnershipFilter(),
        inArray(schema.chatAttachments.id, validIds),
        eq(schema.chatAttachments.chatId, chatId),
        sql`exists (select 1 from public.chat_messages as destination
          where destination.id = ${messageId}::uuid
            and destination.chat_id = ${chatId}::uuid
            and destination.role = 'user')`,
      ),
    );
}

export async function saveAttachmentTranscript(
  attachmentId: string,
  transcript: string,
): Promise<void> {
  if (!isUuid(attachmentId)) return;
  await db
    .update(schema.chatAttachments)
    .set({ transcript })
    .where(
      and(
        attachmentOwnershipFilter(),
        eq(schema.chatAttachments.id, attachmentId),
      ),
    );
}

/**
 * Download, transcribe, store. Safe to call more than once for the same file:
 * it no-ops if a transcript already landed.
 *
 * Never throws. A missing transcript degrades to the pre-transcript behaviour,
 * which is not worth failing an upload or a reply over.
 */
export async function transcribeAttachmentById(
  attachmentId: string,
): Promise<void> {
  if (!isUuid(attachmentId)) return;
  const claimedAt = new Date();
  let claimed = false;
  try {
    const [row] = await db
      .update(schema.chatAttachments)
      .set({ transcribeClaimedAt: claimedAt })
      .where(
        and(
          attachmentOwnershipFilter(),
          eq(schema.chatAttachments.id, attachmentId),
          isNull(schema.chatAttachments.transcript),
          isNull(schema.chatAttachments.storageDeletedAt),
          or(
            isNull(schema.chatAttachments.transcribeClaimedAt),
            lt(
              schema.chatAttachments.transcribeClaimedAt,
              new Date(Date.now() - 120_000),
            ),
          ),
        ),
      )
      .returning();
    if (!row) return;
    claimed = true;

    const { transcribeAttachment } = await import("@/lib/server/ai/chat");
    const data = await downloadAttachmentBytes(row.storagePath);
    const text = await transcribeAttachment(
      { data, mediaType: row.mediaType },
      row.fileName,
      row.userId,
    );
    if (text) {
      await saveAttachmentTranscript(row.id, text);
    } else {
      // Usually a transient stall against the model. The catch-up sweep will
      // retry, but log it so a systematic failure is visible rather than
      // silently leaving files without transcripts.
      logEvent("transcribe_empty", {
        attachmentId,
        mediaType: row.mediaType,
      });
    }
  } catch (err) {
    logEvent("transcribe_failed", {
      attachmentId,
      errorName: errorName(err),
    });
  } finally {
    if (claimed) {
      try {
        await db
          .update(schema.chatAttachments)
          .set({ transcribeClaimedAt: null })
          .where(
            and(
              eq(schema.chatAttachments.id, attachmentId),
              eq(schema.chatAttachments.transcribeClaimedAt, claimedAt),
            ),
          );
      } catch (error) {
        logEvent("transcribe_release_failed", { errorName: errorName(error) });
      }
    }
  }
}

/** How long to let the upload-time attempt finish before the sweep may retry. */
const TRANSCRIBE_GRACE_MS = 90_000;

/**
 * Catch-up sweep. Covers anything the upload-time attempt did not finish,
 * including files uploaded before transcripts existed at all.
 *
 * The grace window keeps this from racing an attempt that is still running,
 * and the limit keeps a chat with many untranscribed files from fanning out.
 */
export async function transcribePendingForChat(
  chatId: string,
  limit = 2,
): Promise<void> {
  if (!isUuid(chatId)) return;
  try {
    const rows = await db
      .select({ id: schema.chatAttachments.id })
      .from(schema.chatAttachments)
      .where(
        and(
          attachmentOwnershipFilter(),
          eq(schema.chatAttachments.chatId, chatId),
          isNotNull(schema.chatAttachments.messageId),
          isNull(schema.chatAttachments.transcript),
          lt(
            schema.chatAttachments.createdAt,
            new Date(Date.now() - TRANSCRIBE_GRACE_MS),
          ),
        ),
      )
      .orderBy(asc(schema.chatAttachments.createdAt))
      .limit(limit);

    for (const r of rows) await transcribeAttachmentById(r.id);
  } catch (err) {
    logEvent("transcribe_sweep_failed", {
      chatId,
      errorName: errorName(err),
    });
  }
}

// A single assignment PDF transcribes to roughly 6.5k characters, so the old
// 6k total budget silently cut the tail off one file. The tail of an assignment
// is its last question, which is exactly what a student works on late in a
// session. These are ~10k tokens total against a very large context window.
const MAX_TRANSCRIPT_CHARS = 40_000;
const MAX_TRANSCRIPT_CHARS_PER_FILE = 15_000;

/**
 * Keep the head and the tail when a file is too long, rather than the head
 * alone. An assignment's first and last questions are both live; the middle is
 * the safest thing to drop.
 */
function clampTranscript(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const half = Math.floor((limit - 40) / 2);
  return `${text.slice(0, half)}\n\n[... middle of this file omitted ...]\n\n${text.slice(-half)}`;
}

/**
 * Every file the student has shared in this chat, as text, for the system
 * prompt. This lives in the system prompt rather than inline in the history
 * because windowHistory drops messages past the most recent 30, and an
 * assignment uploaded on turn 1 is exactly the thing that must not fall out.
 */
export async function buildAttachmentContext(chatId: string): Promise<string> {
  if (!isUuid(chatId)) return "";
  const rows = await db
    .select({
      fileName: schema.chatAttachments.fileName,
      transcript: schema.chatAttachments.transcript,
      createdAt: schema.chatAttachments.createdAt,
    })
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        eq(schema.chatAttachments.chatId, chatId),
        isNotNull(schema.chatAttachments.messageId),
        isNotNull(schema.chatAttachments.transcript),
      ),
    )
    .orderBy(asc(schema.chatAttachments.createdAt));

  if (rows.length === 0) return "";

  let budget = MAX_TRANSCRIPT_CHARS;
  const blocks: string[] = [];
  // Newest first so the most recently shared file keeps its text when the
  // budget runs out, but each file is clamped head-and-tail first so one long
  // upload cannot crowd the others out entirely.
  for (const r of [...rows].reverse()) {
    if (budget <= 0) break;
    const clamped = clampTranscript(
      r.transcript ?? "",
      Math.min(MAX_TRANSCRIPT_CHARS_PER_FILE, budget),
    );
    if (clamped.length === 0) continue;
    budget -= clamped.length;
    blocks.unshift(`<file name="${r.fileName}">\n${clamped}\n</file>`);
  }
  return blocks.join("\n\n");
}

/** Excludes purged files, since their bytes are gone and only the transcript remains. */
export async function getAttachmentsForMessages(
  messageIds: string[],
): Promise<AttachmentRow[]> {
  const valid = messageIds.filter((id) => isUuid(id));
  if (valid.length === 0) return [];
  return db
    .select()
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        inArray(schema.chatAttachments.messageId, valid),
        isNull(schema.chatAttachments.storageDeletedAt),
      ),
    )
    .orderBy(asc(schema.chatAttachments.createdAt));
}

export async function downloadAttachmentBytes(
  storagePath: string,
): Promise<Uint8Array> {
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(CHAT_UPLOADS_BUCKET)
    .download(storagePath);
  if (error || !data) {
    throw new Error(
      `storage_download_failed: ${error?.message ?? "no data returned"}`,
    );
  }
  return new Uint8Array(await data.arrayBuffer());
}

type ServerSupabaseClient = Awaited<ReturnType<typeof createClient>>;

export async function removeStorageObjects(
  client: ServerSupabaseClient,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  try {
    const { error } = await client.storage
      .from(CHAT_UPLOADS_BUCKET)
      .remove(paths);
    if (error) {
      logEvent("storage_cleanup_failed", {
        count: paths.length,
        errorName: error.name || "StorageError",
      });
    }
  } catch (err) {
    logEvent("storage_cleanup_failed", {
      count: paths.length,
      errorName: errorName(err),
    });
  }
}

export async function getAttachmentForUser(
  attachmentId: string,
  userId: string,
): Promise<AttachmentRow | null> {
  if (!isUuid(attachmentId)) return null;
  const [row] = await db
    .select()
    .from(schema.chatAttachments)
    .where(
      and(
        attachmentOwnershipFilter(),
        eq(schema.chatAttachments.id, attachmentId),
        eq(schema.chatAttachments.userId, userId),
      ),
    )
    .limit(1);
  return row ?? null;
}
