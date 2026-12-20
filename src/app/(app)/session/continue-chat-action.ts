"use server";

import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/server/audit";
import { createContinuationChat } from "@/lib/server/continue-chat";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { getGuidedState } from "@/lib/server/sessions";

export async function continueInChatAction(
  sessionId: string,
): Promise<{ chatId: string; title: string } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "You need to sign in first." };

  const limit = await checkCustomLimit(`continuechat:${user.id}`, 10);
  if (!limit.allowed) {
    return { error: "Slow down a moment, then try again." };
  }

  const state = await getGuidedState(sessionId, user.id);
  if (!state || state.session.status === "abandoned") {
    return { error: "This session can no longer continue in chat." };
  }

  const chatId = await createContinuationChat(
    user.id,
    state.session,
    state.steps,
  );
  logEvent("chat_continued_from_session", { sessionId, chatId });
  return { chatId, title: state.session.problemText.trim().slice(0, 80) };
}
