import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { ChatAttachment, ChatSource } from "@/components/chat/chat-types";
import {
  CHAT_HISTORY_PAGE_SIZE,
  type ChatHistoryPage,
} from "@/lib/chat-history";
import { db, schema } from "@/lib/db";
import { attachmentOwnershipFilter } from "@/lib/server/attachment-security";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
type Cursor = { at: string; id: string };
const conversationRevision = sql<string>`to_char(${schema.chats.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Validate a cached transcript without fetching messages or attachment data. */
export async function getChatHistoryRevision(
  chatId: string,
  userId: string,
): Promise<string | null> {
  const [chat] = await db
    .select({ revision: conversationRevision })
    .from(schema.chats)
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
    .limit(1);
  return chat?.revision ?? null;
}

export type ChatHistoryOptions = {
  before?: string;
  from?: string;
  target?: string;
};

export function decodeChatHistoryCursor(value: string): Cursor | null {
  if (!value || value.length > 256 || !/^[A-Za-z0-9_-]+$/.test(value))
    return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (
      typeof parsed?.at !== "string" ||
      typeof parsed?.id !== "string" ||
      !UUID.test(parsed.id) ||
      !TIMESTAMP.test(parsed.at)
    )
      return null;
    const date = new Date(parsed.at);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 19) !== parsed.at.slice(0, 19)
    )
      return null;
    return { at: parsed.at, id: parsed.id };
  } catch {
    return null;
  }
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function parseChatHistoryOptions(
  params: URLSearchParams,
): ChatHistoryOptions | null {
  const keys = ["before", "from", "target"] as const;
  if (
    keys.some((key) => params.getAll(key).length > 1) ||
    keys.filter((key) => params.has(key)).length > 1
  )
    return null;
  const options: ChatHistoryOptions = {};
  for (const key of keys) {
    if (!params.has(key)) continue;
    const value = params.get(key)!;
    if (key === "target" ? !UUID.test(value) : !decodeChatHistoryCursor(value))
      return null;
    options[key] = value;
  }
  return options;
}

/** Display-only history. Model context and proof snapshots keep their full reads. */
export async function getChatHistory(
  chatId: string,
  userId: string,
  options: ChatHistoryOptions = {},
): Promise<ChatHistoryPage | null> {
  const m = schema.chatMessages;
  // Do not round the pagination key through JavaScript's millisecond Date.
  const exactTime = sql<string>`to_char(${m.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const ownership = and(eq(m.chatId, chatId), eq(schema.chats.userId, userId));
  let cursor = options.before
    ? decodeChatHistoryCursor(options.before)
    : options.from
      ? decodeChatHistoryCursor(options.from)
      : null;
  if ((options.before || options.from) && !cursor)
    throw new Error("Invalid chat history cursor");
  if (options.target) {
    const [target] = await db
      .select({ id: m.id, at: exactTime })
      .from(m)
      .innerJoin(schema.chats, eq(schema.chats.id, m.chatId))
      .where(and(ownership, eq(m.id, options.target)))
      .limit(1);
    if (!target) return null;
    cursor = target;
  }
  const range = Boolean(options.from || options.target);
  const boundary = cursor
    ? range
      ? sql`(${m.createdAt}, ${m.id}) >= (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
      : sql`(${m.createdAt}, ${m.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
    : undefined;
  const query = db
    .select({
      id: m.id,
      role: m.role,
      content: m.content,
      sources: m.sources,
      at: exactTime,
      revision: conversationRevision,
    })
    .from(m)
    .innerJoin(schema.chats, eq(schema.chats.id, m.chatId))
    .where(and(ownership, boundary))
    .orderBy(
      range ? asc(m.createdAt) : desc(m.createdAt),
      range ? asc(m.id) : desc(m.id),
    );
  const fetched = await (range
    ? query
    : query.limit(CHAT_HISTORY_PAGE_SIZE + 1));
  const rows = range
    ? fetched
    : fetched.slice(0, CHAT_HISTORY_PAGE_SIZE).reverse();
  // A saved boundary can outlive an externally deleted/revised tail. Reload
  // one latest page rather than implying that the entire chat is empty.
  if (options.from && rows.length === 0) {
    return getChatHistory(chatId, userId);
  }
  let hasOlder = !range && fetched.length > CHAT_HISTORY_PAGE_SIZE;
  if (range && rows.length > 0) {
    const [older] = await db
      .select({ id: m.id })
      .from(m)
      .innerJoin(schema.chats, eq(schema.chats.id, m.chatId))
      .where(
        and(
          ownership,
          sql`(${m.createdAt}, ${m.id}) < (${rows[0].at}::timestamptz, ${rows[0].id}::uuid)`,
        ),
      )
      .limit(1);
    hasOlder = Boolean(older);
  }
  const attachments =
    rows.length === 0
      ? []
      : await db
          .select({
            id: schema.chatAttachments.id,
            messageId: schema.chatAttachments.messageId,
            fileName: schema.chatAttachments.fileName,
            mediaType: schema.chatAttachments.mediaType,
          })
          .from(schema.chatAttachments)
          .where(
            and(
              eq(schema.chatAttachments.chatId, chatId),
              eq(schema.chatAttachments.userId, userId),
              inArray(
                schema.chatAttachments.messageId,
                rows.map((row) => row.id),
              ),
              attachmentOwnershipFilter(),
            ),
          )
          .orderBy(asc(schema.chatAttachments.createdAt));
  const byMessage = new Map<string, ChatAttachment[]>();
  for (const { messageId, ...attachment } of attachments) {
    if (!messageId) continue;
    const linked = byMessage.get(messageId) ?? [];
    linked.push(attachment);
    byMessage.set(messageId, linked);
  }
  const startCursor = rows[0]
    ? encodeCursor({ at: rows[0].at, id: rows[0].id })
    : null;
  return {
    messages: rows.map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      createdAt: new Date(row.at).toISOString(),
      ...(Array.isArray(row.sources) && row.sources.length > 0
        ? { sources: row.sources as ChatSource[] }
        : {}),
      ...(byMessage.has(row.id) ? { attachments: byMessage.get(row.id) } : {}),
    })),
    history: {
      hasOlder,
      olderCursor: hasOlder ? startCursor : null,
      startCursor,
      ...(rows[0] ? { revision: rows[0].revision } : {}),
    },
  };
}
