import { randomUUID } from "node:crypto";
import { and, count, eq, gte, isNull, lte, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments-shared";
import { errorName, logEvent } from "@/lib/server/audit";
import { getAdminClient } from "@/lib/supabase/admin";

const BUCKET = "chat-uploads";
const UPLOAD_TIMEOUT_MS = 15 * 60 * 1000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PATH_PATTERN = new RegExp(
  `^(${UUID})/(${UUID})/${UUID}[.](png|jpg|webp|gif|pdf)$`,
);

export type UploadReceipt = typeof schema.chatUploadEvents.$inferSelect;

function dayStart() {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export async function chatUploadUsageToday(userId: string) {
  const [row] = await db
    .select({
      files: count(),
      bytes: sql<number>`coalesce(sum(${schema.chatUploadEvents.sizeBytes}), 0)`,
    })
    .from(schema.chatUploadEvents)
    .where(
      and(
        eq(schema.chatUploadEvents.userId, userId),
        gte(schema.chatUploadEvents.createdAt, dayStart()),
      ),
    );
  return { files: row?.files ?? 0, bytes: Number(row?.bytes ?? 0) };
}

export async function reserveChatUpload(args: {
  userId: string;
  chatId: string;
  sizeBytes: number;
  extension: string;
  maxFiles: number;
  maxBytes: number;
}): Promise<UploadReceipt> {
  if (
    !Number.isSafeInteger(args.sizeBytes) ||
    args.sizeBytes <= 0 ||
    args.sizeBytes > MAX_ATTACHMENT_BYTES
  ) {
    throw new Error("too_large");
  }
  if (
    !Number.isSafeInteger(args.maxFiles) ||
    args.maxFiles <= 0 ||
    !Number.isSafeInteger(args.maxBytes) ||
    args.maxBytes <= 0
  ) {
    throw new Error("storage_quota_exceeded");
  }
  return db.transaction(async (tx) => {
    // All upload attempts for this user share the lock. No network call is
    // made while it is held, and deleting a chat never deletes this receipt.
    const [user] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, args.userId))
      .for("update");
    if (!user) throw new Error("chat_not_owned");
    const [chat] = await tx
      .select({ id: schema.chats.id })
      .from(schema.chats)
      .where(
        and(
          eq(schema.chats.id, args.chatId),
          eq(schema.chats.userId, args.userId),
        ),
      );
    if (!chat) throw new Error("chat_not_owned");
    const [usage] = await tx
      .select({
        files: count(),
        bytes: sql<number>`coalesce(sum(${schema.chatUploadEvents.sizeBytes}), 0)`,
      })
      .from(schema.chatUploadEvents)
      .where(
        and(
          eq(schema.chatUploadEvents.userId, args.userId),
          gte(schema.chatUploadEvents.createdAt, dayStart()),
        ),
      );
    if (
      (usage?.files ?? 0) >= args.maxFiles ||
      Number(usage?.bytes ?? 0) + args.sizeBytes > args.maxBytes
    ) {
      throw new Error("storage_quota_exceeded");
    }
    const id = randomUUID();
    const storagePath = `${args.userId}/${args.chatId}/${id}.${args.extension}`;
    if (!PATH_PATTERN.test(storagePath)) throw new Error("invalid_upload_path");
    const [receipt] = await tx
      .insert(schema.chatUploadEvents)
      .values({
        id,
        userId: args.userId,
        chatId: args.chatId,
        storagePath,
        sizeBytes: args.sizeBytes,
        cleanupAfter: new Date(Date.now() + UPLOAD_TIMEOUT_MS),
      })
      .returning();
    return receipt;
  });
}

export async function completeChatUpload(
  receipt: UploadReceipt,
  file: { mediaType: string; fileName: string },
) {
  return db.transaction(async (tx) => {
    const [chat] = await tx
      .select({ id: schema.chats.id })
      .from(schema.chats)
      .where(
        and(
          eq(schema.chats.id, receipt.chatId),
          eq(schema.chats.userId, receipt.userId),
        ),
      )
      .for("update");
    if (!chat) throw new Error("chat_not_owned");
    const [current] = await tx
      .select()
      .from(schema.chatUploadEvents)
      .where(eq(schema.chatUploadEvents.id, receipt.id))
      .for("update");
    if (
      !current ||
      current.deletedAt ||
      current.completedAt ||
      !current.cleanupAfter ||
      current.cleanupAfter.getTime() <= Date.now()
    )
      throw new Error("upload_expired");
    if (current.chatId !== receipt.chatId || current.userId !== receipt.userId)
      throw new Error("chat_not_owned");
    const [attachment] = await tx
      .insert(schema.chatAttachments)
      .values({
        id: current.id,
        chatId: current.chatId,
        userId: current.userId,
        storagePath: current.storagePath,
        sizeBytes: current.sizeBytes,
        mediaType: file.mediaType,
        fileName: file.fileName.slice(0, 200),
      })
      .returning();
    await tx
      .update(schema.chatUploadEvents)
      .set({ completedAt: new Date(), cleanupAfter: null })
      .where(eq(schema.chatUploadEvents.id, receipt.id));
    return attachment;
  });
}

export async function queueFailedChatUpload(id: string) {
  await db
    .update(schema.chatUploadEvents)
    .set({ cleanupAfter: new Date(), deletedAt: null })
    .where(eq(schema.chatUploadEvents.id, id));
}

export async function drainChatUploadCleanup(
  opts: { userId?: string; chatId?: string; limit?: number } = {},
): Promise<number> {
  const events = await db
    .select()
    .from(schema.chatUploadEvents)
    .where(
      and(
        isNull(schema.chatUploadEvents.deletedAt),
        lte(schema.chatUploadEvents.cleanupAfter, new Date()),
        opts.userId
          ? eq(schema.chatUploadEvents.userId, opts.userId)
          : undefined,
        opts.chatId
          ? eq(schema.chatUploadEvents.chatId, opts.chatId)
          : undefined,
      ),
    )
    .orderBy(schema.chatUploadEvents.cleanupAfter)
    .limit(opts.limit ?? 100);
  const valid = events.filter((event) => {
    const match = PATH_PATTERN.exec(event.storagePath);
    return match?.[1] === event.userId && match[2] === event.chatId;
  });
  if (valid.length === 0) return 0;
  const admin = getAdminClient();
  const { error } = await admin.storage
    .from(BUCKET)
    .remove(valid.map((event) => event.storagePath));
  if (error) throw new Error("chat_storage_cleanup_failed");
  for (const event of valid) {
    // Repeated removal is harmless; preserving the original due time prevents
    // marking a subsequently requeued in-flight failure as already cleaned.
    await db
      .update(schema.chatUploadEvents)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(schema.chatUploadEvents.id, event.id),
          eq(schema.chatUploadEvents.cleanupAfter, event.cleanupAfter!),
        ),
      );
  }
  return valid.length;
}

export async function tryChatUploadCleanup(opts: {
  userId: string;
  chatId: string;
}) {
  try {
    await drainChatUploadCleanup(opts);
  } catch (error) {
    logEvent("chat_storage_cleanup_deferred", { errorName: errorName(error) });
  }
}

// Find old objects left by the previous delete flow or direct storage writes.
// The grace period excludes uploads that may still be in flight. Only the app's
// exact path format is eligible; no file contents are read.
export async function reconcileChatUploadOrphans(limit = 100): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const rows = (await db.execute(sql`
    select o.name as path, o.created_at as created_at
    from storage.objects o
    where o.bucket_id = ${BUCKET} and o.created_at < ${cutoff} and o.name ~ ${PATH_PATTERN.source}
      and not exists (select 1 from public.chat_attachments a where a.storage_path = o.name)
      and not exists (select 1 from public.chat_upload_events e where e.storage_path = o.name and e.deleted_at is null)
    order by o.created_at limit ${limit}
  `)) as unknown as { path: string; created_at: string }[];
  let queued = 0;
  for (const row of rows) {
    const match = PATH_PATTERN.exec(row.path);
    if (!match) continue;
    await db
      .insert(schema.chatUploadEvents)
      .values({
        userId: match[1],
        chatId: match[2],
        storagePath: row.path,
        sizeBytes: 0,
        createdAt: new Date(row.created_at),
        cleanupAfter: new Date(),
      })
      .onConflictDoUpdate({
        target: schema.chatUploadEvents.storagePath,
        set: { cleanupAfter: new Date(), deletedAt: null },
      });
    queued++;
  }
  return queued;
}
