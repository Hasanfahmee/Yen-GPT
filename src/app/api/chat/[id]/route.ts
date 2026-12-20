import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { listAttachmentsForChat } from "@/lib/server/attachments";
import { guardChat } from "@/lib/server/chat-guard";
import { deleteChat, getChatMessages, renameChat } from "@/lib/server/chats";

import {
  getChatHistory,
  getChatHistoryRevision,
  parseChatHistoryOptions,
} from "@/lib/server/chat-history";

const renameInput = z.object({
  title: z.string().trim().min(1).max(80),
});

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardChat(id);
  if (!guard.ok) return guard.response;

  const params = new URL(req.url).searchParams;
  if (params.get("view") === "revision") {
    const revision = await getChatHistoryRevision(id, guard.user.id);
    if (!revision) return apiError(404, "not_found");
    return Response.json(
      { id: guard.chat.id, revision },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (params.get("view") === "metadata") {
    return Response.json(
      { id: guard.chat.id, title: guard.chat.title },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (params.get("view") === "messages") {
    const options = parseChatHistoryOptions(params);
    if (!options)
      return apiError(400, "bad_request", "Invalid chat history request.");
    const page = await getChatHistory(id, guard.user.id, options);
    if (!page) return apiError(404, "not_found");
    return Response.json(
      { id: guard.chat.id, title: guard.chat.title, ...page },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const [messages, attachments] = await Promise.all([
    getChatMessages(id),
    listAttachmentsForChat(id),
  ]);
  const attachmentsByMessage = new Map<
    string,
    { id: string; fileName: string; mediaType: string }[]
  >();
  for (const attachment of attachments) {
    if (!attachment.messageId) continue;
    const linked = attachmentsByMessage.get(attachment.messageId) ?? [];
    linked.push({
      id: attachment.id,
      fileName: attachment.fileName,
      mediaType: attachment.mediaType,
    });
    attachmentsByMessage.set(attachment.messageId, linked);
  }

  return Response.json(
    {
      id: guard.chat.id,
      title: guard.chat.title,
      messages: messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
        ...(Array.isArray(message.sources) && message.sources.length > 0
          ? { sources: message.sources }
          : {}),
        ...(attachmentsByMessage.has(message.id)
          ? { attachments: attachmentsByMessage.get(message.id) }
          : {}),
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardChat(id);
  if (!guard.ok) return guard.response;

  const raw: unknown = await req.json().catch(() => null);
  const parsed = renameInput.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body.";
    return apiError(400, "bad_request", message);
  }

  const renamed = await renameChat(id, guard.user.id, parsed.data.title);
  if (!renamed) return apiError(404, "not_found");

  return Response.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardChat(id);
  if (!guard.ok) return guard.response;

  const deleted = await deleteChat(id, guard.user.id);
  if (!deleted) return apiError(404, "not_found");

  return Response.json({ ok: true });
}
