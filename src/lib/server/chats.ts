import { and, asc, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import { attachmentOwnershipFilter } from "@/lib/server/attachment-security";
import { tryChatUploadCleanup } from "@/lib/server/chat-upload-ledger";

export type ChatRow = typeof schema.chats.$inferSelect;
export type ChatMessageRow = typeof schema.chatMessages.$inferSelect;

const uuidSchema = z.string().uuid();

function isUuid(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

export async function createChat(
  userId: string,
  title?: string,
  courseId?: string | null,
): Promise<string> {
  const [row] = await db
    .insert(schema.chats)
    .values({
      userId,
      courseId: courseId ?? null,

      ...(title !== undefined ? { title } : {}),
    })
    .returning({ id: schema.chats.id });
  return row.id;
}

export async function getChatForUser(
  chatId: string,
  userId: string,
): Promise<ChatRow | null> {
  if (!isUuid(chatId)) return null;
  const [row] = await db
    .select()
    .from(schema.chats)
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function listChats(
  userId: string,
  limit = 50,
): Promise<ChatRow[]> {
  return db
    .select()
    .from(schema.chats)
    .where(eq(schema.chats.userId, userId))
    .orderBy(desc(schema.chats.updatedAt))
    .limit(limit);
}

export type ChatListEntry = ChatRow & { courseTitle: string | null };

export async function listChatsWithCourse(
  userId: string,
  limit = 50,
): Promise<ChatListEntry[]> {
  const rows = await db
    .select({ chat: schema.chats, courseTitle: schema.courses.title })
    .from(schema.chats)
    .leftJoin(schema.courses, eq(schema.courses.id, schema.chats.courseId))
    .where(eq(schema.chats.userId, userId))
    .orderBy(desc(schema.chats.updatedAt))
    .limit(limit);
  return rows.map((r) => ({ ...r.chat, courseTitle: r.courseTitle }));
}

export async function getChatMessages(
  chatId: string,
): Promise<ChatMessageRow[]> {
  if (!isUuid(chatId)) return [];
  return db
    .select()
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.chatId, chatId))
    .orderBy(asc(schema.chatMessages.createdAt), asc(schema.chatMessages.id));
}

export type ChatWithMessages = {
  chat: ChatRow;
  messages: ChatMessageRow[];
};

export async function getChatWithMessages(
  chatId: string,
  userId: string,
): Promise<ChatWithMessages | null> {
  const chat = await getChatForUser(chatId, userId);
  if (!chat) return null;

  const messages = await db
    .select()
    .from(schema.chatMessages)
    .where(eq(schema.chatMessages.chatId, chat.id))
    .orderBy(asc(schema.chatMessages.createdAt), asc(schema.chatMessages.id));

  return { chat, messages };
}

export async function appendMessage(
  chatId: string,
  role: "user" | "assistant",
  content: string,
  sources?: unknown,
  attachmentIds: string[] = [],
): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.chatMessages)
      .values({ chatId, role, content, sources: sources ?? null })
      .returning({ id: schema.chatMessages.id });
    if (attachmentIds.length > 0) {
      if (role !== "user") throw new Error("attachments_unavailable");
      const linked = await tx
        .update(schema.chatAttachments)
        .set({ messageId: row.id })
        .where(
          and(
            attachmentOwnershipFilter(),
            inArray(schema.chatAttachments.id, attachmentIds),
            eq(schema.chatAttachments.chatId, chatId),
          ),
        )
        .returning({ id: schema.chatAttachments.id });
      if (linked.length !== new Set(attachmentIds).size) {
        throw new Error("attachments_unavailable");
      }
    }
    await tx
      .update(schema.chats)
      .set({
        updatedAt: sql`greatest(clock_timestamp(), ${schema.chats.updatedAt} + interval '1 microsecond')`,
      })
      .where(eq(schema.chats.id, chatId));
    return row.id;
  });
}

export async function renameChat(
  chatId: string,
  userId: string,
  title: string,
): Promise<boolean> {
  if (!isUuid(chatId)) return false;

  const cleaned = title.trim().slice(0, 80);

  const updated = await db
    .update(schema.chats)
    .set({
      title: cleaned,
      updatedAt: sql`greatest(clock_timestamp(), ${schema.chats.updatedAt} + interval '1 microsecond')`,
    })
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
    .returning({ id: schema.chats.id });

  return updated.length > 0;
}

export async function deleteChat(
  chatId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(chatId)) return false;

  const deleted = await db
    .delete(schema.chats)
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
    .returning({ id: schema.chats.id });

  if (deleted.length > 0) await tryChatUploadCleanup({ userId, chatId });
  return deleted.length > 0;
}

export async function deleteLastAssistantMessage(
  chatId: string,
  expectedMessageId: string,
): Promise<boolean> {
  if (!isUuid(chatId) || !isUuid(expectedMessageId)) return false;

  return db.transaction(async (tx) => {
    const [last] = await tx
      .select({ id: schema.chatMessages.id, role: schema.chatMessages.role })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.chatId, chatId))
      .orderBy(
        desc(schema.chatMessages.createdAt),
        desc(schema.chatMessages.id),
      )
      .limit(1);
    if (!last || last.role !== "assistant" || last.id !== expectedMessageId) {
      return false;
    }

    const deleted = await tx
      .delete(schema.chatMessages)
      .where(eq(schema.chatMessages.id, last.id))
      .returning({ id: schema.chatMessages.id });
    if (deleted.length > 0) {
      await tx
        .update(schema.chats)
        .set({
          updatedAt: sql`greatest(clock_timestamp(), ${schema.chats.updatedAt} + interval '1 microsecond')`,
        })
        .where(eq(schema.chats.id, chatId));
    }
    return deleted.length > 0;
  });
}

export type RollbackInfo = {
  userContent: string;

  attachmentPaths: string[];

  deletedMessages: number;
};

export async function rollbackLastUserMessage(
  chatId: string,
): Promise<RollbackInfo | null> {
  if (!isUuid(chatId)) return null;

  return db.transaction(async (tx) => {
    const [lastUser] = await tx
      .select()
      .from(schema.chatMessages)
      .where(
        and(
          eq(schema.chatMessages.chatId, chatId),
          eq(schema.chatMessages.role, "user"),
        ),
      )
      .orderBy(
        desc(schema.chatMessages.createdAt),
        desc(schema.chatMessages.id),
      )
      .limit(1);
    if (!lastUser) return null;

    const linked = await tx
      .select({ storagePath: schema.chatAttachments.storagePath })
      .from(schema.chatAttachments)
      .where(
        and(
          attachmentOwnershipFilter(),
          eq(schema.chatAttachments.messageId, lastUser.id),
        ),
      );

    const deleted = await tx
      .delete(schema.chatMessages)
      .where(
        and(
          eq(schema.chatMessages.chatId, chatId),
          or(
            eq(schema.chatMessages.id, lastUser.id),
            and(
              eq(schema.chatMessages.role, "assistant"),
              gte(schema.chatMessages.createdAt, lastUser.createdAt),
            ),
          ),
        ),
      )
      .returning({ id: schema.chatMessages.id });

    if (deleted.length > 0) {
      await tx
        .update(schema.chats)
        .set({
          updatedAt: sql`greatest(clock_timestamp(), ${schema.chats.updatedAt} + interval '1 microsecond')`,
        })
        .where(eq(schema.chats.id, chatId));
    }

    return {
      userContent: lastUser.content,
      attachmentPaths: linked.map((r) => r.storagePath),
      deletedMessages: deleted.length,
    };
  });
}

export async function setChatTitleIfDefault(
  chatId: string,
  title: string,
): Promise<void> {
  if (!isUuid(chatId)) return;

  const cleaned = title.trim().slice(0, 80);

  await db
    .update(schema.chats)
    .set({
      title: cleaned,
      updatedAt: sql`greatest(clock_timestamp(), ${schema.chats.updatedAt} + interval '1 microsecond')`,
    })
    .where(
      and(eq(schema.chats.id, chatId), eq(schema.chats.title, "New chat")),
    );
}
