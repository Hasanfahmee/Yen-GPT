import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import {
  buildAttachmentContext,
  downloadAttachmentBytes,
  getAttachmentsByIds,
  getAttachmentsForMessages,
  transcribePendingForChat,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from "@/lib/server/attachments";
import {
  generateChatTitle,
  streamChatReply,
  type ChatFilePart,
  type ChatTurn,
} from "@/lib/server/ai/chat";
import { CHAT_MODEL } from "@/lib/server/ai/provider";
import { guardChat } from "@/lib/server/chat-guard";
import {
  appendMessage,
  getChatMessages,
  setChatTitleIfDefault,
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
import { classifyInjection } from "@/lib/server/validators";

import { startStream } from "@/lib/server/ai/stream";

import { aiBudgetHeaders, persistPartialReplyOnAbort } from "../shared";

export const maxDuration = 60;

const MESSAGES_PER_MINUTE = 20;

const messageInput = z.object({
  content: z.string().trim().min(1).max(8000),
  model: z.string().optional(),
  attachmentIds: z
    .array(z.string().uuid())
    .max(MAX_ATTACHMENTS_PER_MESSAGE)
    .optional(),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardChat(id);
  if (!guard.ok) return guard.response;
  const { user, chat } = guard;

  const raw: unknown = await req.json().catch(() => null);
  const parsed = messageInput.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body.";
    return apiError(400, "bad_request", message);
  }
  const { content, attachmentIds } = parsed.data;

  const injection = classifyInjection(content);
  if (injection) {
    logEvent("injection_marker", {
      route: "chat-message",
      chatId: id,
      marker: injection.marker,
      action: injection.action,
    });
    if (injection.action === "block") {
      return apiError(
        400,
        "injection_blocked",
        "Your message contains control text aimed at the AI. Please rephrase in plain language.",
      );
    }
  }

  const requestedIds = attachmentIds ?? [];

  const [msgLimit, budgetState, atts, prior] = await Promise.all([
    checkCustomLimit(`chatmsg:${user.id}`, MESSAGES_PER_MINUTE),
    checkDailyBudget(user.id),
    requestedIds.length > 0
      ? getAttachmentsByIds(requestedIds, id)
      : Promise.resolve([]),
    getChatMessages(id),
  ]);

  if (!msgLimit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: msgLimit.retryAfterSeconds,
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

  const totalAttachmentBytes = atts.reduce((sum, a) => sum + a.sizeBytes, 0);
  if (totalAttachmentBytes > MAX_MESSAGE_ATTACHMENT_BYTES) {
    return apiError(
      400,
      "attachments_too_large",
      "Those attachments are too large to send together.",
    );
  }

  const priorUserCount = prior.filter((m) => m.role === "user").length;
  const isFirstUserMessage = priorUserCount === 0;

  let groundingCourse: Awaited<ReturnType<typeof resolveCourseForChat>> | null =
    null;
  if (chat.courseId) {
    groundingCourse = await resolveCourseForChat(chat.courseId, user.id);
    if (groundingCourse.status === "archived") {
      return apiError(
        403,
        "course_archived",
        "This course has been archived by its instructor. The conversation is read-only.",
      );
    }
  }

  const attachmentBlock = await buildAttachmentContext(id);

  const buildGrounding = async () => {
    if (groundingCourse?.status !== "ok") return null;
    try {
      const priorAssistant =
        [...prior].reverse().find((m) => m.role === "assistant")?.content ??
        null;
      return await buildCourseSystemPrompt(
        groundingCourse.course,
        user.id,
        content,
        priorAssistant,
        attachmentBlock,
      );
    } catch {
      return null;
    }
  };

  // Re-send the bytes of the most recent previously-uploaded file so diagrams
  // and handwriting stay visible, not just their transcript. Bounded to one
  // group so a long conversation does not re-upload every image every turn.
  const priorAttachments = await getAttachmentsForMessages(
    prior.map((m) => m.id),
  );
  const lastPriorGroup = priorAttachments.filter(
    (a) =>
      a.messageId === priorAttachments[priorAttachments.length - 1]?.messageId,
  );

  const [files, recentFiles, grounding] = await Promise.all([
    Promise.all(
      atts.map(async (att) => ({
        data: await downloadAttachmentBytes(att.storagePath),
        mediaType: att.mediaType,
      })),
    ),
    Promise.all(
      lastPriorGroup.slice(0, 2).map(async (att) => ({
        data: await downloadAttachmentBytes(att.storagePath),
        mediaType: att.mediaType,
      })),
    ).catch((): ChatFilePart[] => []),
    buildGrounding(),
  ]);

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

  // Reserve before persisting the user's turn. A request that loses the final
  // budget race must leave the conversation exactly as it was.
  let userMessageId: string;
  try {
    userMessageId = await appendMessage(
      id,
      "user",
      content,
      undefined,
      atts.map((a) => a.id),
    );
  } catch (err) {
    await cancelUsage(usageId);
    throw err;
  }

  // Catch up on anything the upload-time attempt did not finish, including
  // files uploaded before transcripts existed. Deliberately not awaited: the
  // model already has the raw bytes for anything sent this turn, and the next
  // turn re-attaches the most recent group, so nothing is invisible while this
  // is still running. Blocking here would put a ~40s PDF transcription inside
  // a 60s request budget.
  void transcribePendingForChat(id);

  const reattachTo = lastPriorGroup[0]?.messageId ?? null;
  const history: ChatTurn[] = [
    ...prior.map((m) => ({
      role: m.role,
      content: m.content,
      files:
        m.id === reattachTo && recentFiles.length > 0 ? recentFiles : undefined,
    })),
    {
      role: "user",
      content,
      files: files.length > 0 ? files : undefined,
    },
  ];

  const courseSystem: string | undefined = grounding?.system;
  const courseSources: SourceRef[] = grounding?.sources ?? [];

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
            if (isFirstUserMessage) {
              const title = await generateChatTitle(content, user.id);
              await setChatTitleIfDefault(id, title);
            }
            await finishUsage(usageId, info.inputTokens, info.outputTokens);
            logEvent("chat_reply", {
              chatId: id,
              model: info.model,
              inputTokens: info.inputTokens,
              outputTokens: info.outputTokens,
            });
          } catch (err) {
            logEvent("persist_failed", {
              route: "chat-message",
              chatId: id,
              errorName: errorName(err),
            });
          }
        },
      }),
    );
  } catch (err) {
    logEvent("chat_failed", {
      route: "chat-message",
      chatId: id,
      errorName: errorName(err),
    });
    const response = apiError(502, "ai_failed", "Could not generate a reply.");
    response.headers.set("x-user-message-id", userMessageId);
    return response;
  }

  const [bodyStream, persistStream] = stream.tee();

  persistPartialReplyOnAbort({
    textStream: persistStream,
    signal: req.signal,
    route: "chat-message",
    chatId: id,
    finished: () => finished,
    persist: async (partialText) => {
      await appendMessage(id, "assistant", partialText);
      if (isFirstUserMessage) {
        const title = await generateChatTitle(content, user.id);
        await setChatTitleIfDefault(id, title);
      }
    },
  });

  return new Response(bodyStream.pipeThrough(new TextEncoderStream()), {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      ...aiBudgetHeaders(used + 1, budget),
      "x-ai-model": CHAT_MODEL,
      "x-user-message-id": userMessageId,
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
