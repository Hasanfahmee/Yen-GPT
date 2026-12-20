import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import {
  buildAttachmentContext,
  downloadAttachmentBytes,
  listAttachmentsForChat,
} from "@/lib/server/attachments";
import {
  streamChatReply,
  type ChatFilePart,
  type ChatTurn,
} from "@/lib/server/ai/chat";
import { CHAT_MODEL } from "@/lib/server/ai/provider";
import { guardChat } from "@/lib/server/chat-guard";
import {
  appendMessage,
  deleteLastAssistantMessage,
  getChatMessages,
} from "@/lib/server/chats";
import {
  buildCourseSystemPrompt,
  resolveCourseForChat,
} from "@/lib/server/course-chat";
import type { SourceRef } from "@/lib/server/rag";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import {
  beginUsage,
  cancelUsage,
  checkDailyBudget,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";

import { startStream } from "@/lib/server/ai/stream";

import { aiBudgetHeaders, persistPartialReplyOnAbort } from "../shared";

export const maxDuration = 60;

const REGENERATES_PER_MINUTE = 20;

const regenerateInput = z.object({});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardChat(id);
  if (!guard.ok) return guard.response;
  const { user, chat } = guard;

  const raw: unknown = await req.json().catch(() => null);

  const parsed = regenerateInput.safeParse(raw ?? {});
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const [limit, budgetState, messages] = await Promise.all([
    checkCustomLimit(`chatregen:${user.id}`, REGENERATES_PER_MINUTE),
    checkDailyBudget(user.id),
    getChatMessages(id),
  ]);

  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const { allowed, used, budget } = budgetState;
  if (!allowed) {
    return apiError(
      429,
      "budget_exceeded",
      "You have used today's AI budget. It resets at midnight UTC.",
    );
  }

  const last = messages[messages.length - 1];
  if (!last) {
    return apiError(
      409,
      "nothing_to_regenerate",
      "There is no reply to regenerate yet.",
    );
  }

  const hasTrailingAssistant = last.role === "assistant";
  const remaining = hasTrailingAssistant ? messages.slice(0, -1) : messages;

  let lastUserIdx = -1;
  for (let i = remaining.length - 1; i >= 0; i--) {
    if (remaining[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx === -1) {
    return apiError(
      409,
      "nothing_to_regenerate",
      "There is no reply to regenerate yet.",
    );
  }
  const lastUserMessage = remaining[lastUserIdx];

  const files: ChatFilePart[] = [];
  const chatAttachments = await listAttachmentsForChat(id);
  for (const att of chatAttachments) {
    if (att.messageId !== lastUserMessage.id) continue;
    // Purged files have no bytes left, only a transcript, which already
    // reaches the model through attachmentBlock.
    if (att.storageDeletedAt) continue;
    const data = await downloadAttachmentBytes(att.storagePath);
    files.push({ data, mediaType: att.mediaType });
  }

  const history: ChatTurn[] = remaining.map((m, i) => ({
    role: m.role,
    content: m.content,
    files: i === lastUserIdx && files.length > 0 ? files : undefined,
  }));

  const attachmentBlock = await buildAttachmentContext(id);

  let courseSystem: string | undefined;
  let courseSources: SourceRef[] = [];
  if (chat.courseId) {
    const resolved = await resolveCourseForChat(chat.courseId, user.id);
    if (resolved.status === "archived") {
      return apiError(
        403,
        "course_archived",
        "This course has been archived by its instructor. The conversation is read-only.",
      );
    }
    if (resolved.status === "ok") {
      const priorAssistant =
        remaining
          .slice(0, lastUserIdx)
          .reverse()
          .find((m) => m.role === "assistant")?.content ?? null;
      const grounding = await buildCourseSystemPrompt(
        resolved.course,
        user.id,
        lastUserMessage.content,
        priorAssistant,
        attachmentBlock,
      );
      courseSystem = grounding.system;
      courseSources = grounding.sources;
    }
  }

  let usageId: string;
  try {
    usageId = await beginUsage({
      userId: user.id,
      kind: "chat",
      model: CHAT_MODEL,
    });
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      const response = apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
      for (const [name, value] of Object.entries(
        aiBudgetHeaders(err.used, err.budget),
      )) {
        response.headers.set(name, value);
      }
      return response;
    }
    throw err;
  }

  // Claim allowance before removing the old reply. A request that loses the
  // final budget race must not corrupt the conversation it was regenerating.
  if (hasTrailingAssistant) {
    const deleted = await deleteLastAssistantMessage(id, last.id);
    if (!deleted) {
      await cancelUsage(usageId);
      return apiError(
        409,
        "nothing_to_regenerate",
        "There is no reply to regenerate yet.",
      );
    }
  }

  let finished = false;

  let stream: ReadableStream<string>;
  try {
    stream = await startStream(() =>
      streamChatReply(history, {
        system: courseSystem,
        attachmentBlock,
        signal: req.signal,
        onFinish: async (info) => {
          finished = true;
          try {
            await appendMessage(
              id,
              "assistant",
              info.text,
              courseSources.length > 0 ? courseSources : undefined,
            );
            await finishUsage(usageId, info.inputTokens, info.outputTokens);
            logEvent("chat_reply", {
              chatId: id,
              model: info.model,
              regenerated: true,
              inputTokens: info.inputTokens,
              outputTokens: info.outputTokens,
            });
          } catch (err) {
            logEvent("persist_failed", {
              route: "chat-regenerate",
              chatId: id,
              errorName: errorName(err),
            });
          }
        },
      }),
    );
  } catch (err) {
    logEvent("chat_failed", {
      route: "chat-regenerate",
      chatId: id,
      errorName: errorName(err),
    });
    return apiError(502, "ai_failed", "Could not regenerate a reply.");
  }

  const [bodyStream, persistStream] = stream.tee();

  persistPartialReplyOnAbort({
    textStream: persistStream,
    signal: req.signal,
    route: "chat-regenerate",
    chatId: id,
    finished: () => finished,
    persist: async (partialText) => {
      await appendMessage(id, "assistant", partialText);
    },
  });

  return new Response(bodyStream.pipeThrough(new TextEncoderStream()), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      ...aiBudgetHeaders(used + 1, budget),
      "x-ai-model": CHAT_MODEL,
      ...(courseSources.length > 0
        ? {
            "x-course-sources": encodeURIComponent(
              JSON.stringify(courseSources),
            ),
          }
        : {}),
    },
  });
}
