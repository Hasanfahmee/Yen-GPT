"use server";

import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import {
  DEFAULT_INTENTION,
  DEFAULT_PROBLEM_SUBJECT,
  isIntentionKey,
  isProblemSubject,
} from "@/lib/guided";
import { logEvent } from "@/lib/server/audit";
import { createGuidedSession, ensureUserRow } from "@/lib/server/sessions";
import {
  classifyInjection,
  looksLikeGibberish,
  topicInput,
} from "@/lib/server/validators";

export async function createSessionAction(
  _prev: { error: string } | null,
  formData: FormData,
): Promise<{ error: string } | null> {
  const user = await getCurrentUser();
  if (!user) return { error: "You need to sign in first." };

  const parsed = topicInput.safeParse({ topic: formData.get("topic") });
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Please check your input.",
    };
  }

  if (looksLikeGibberish(parsed.data.topic)) {
    return {
      error:
        "That topic reads as random characters. Describe a real topic or question in plain language.",
    };
  }

  const rawIntention = formData.get("intention");
  const intention = isIntentionKey(rawIntention)
    ? rawIntention
    : DEFAULT_INTENTION;

  const rawSubject = formData.get("subject");
  const subject = isProblemSubject(rawSubject)
    ? rawSubject
    : DEFAULT_PROBLEM_SUBJECT;

  const injection = classifyInjection(parsed.data.topic);
  if (injection) {
    logEvent("injection_marker", {
      where: "create_session",
      action: injection.action,
    });
    if (injection.action === "block") {
      return {
        error:
          "That topic contains control text aimed at the AI. Please describe the topic in plain language.",
      };
    }
  }

  await ensureUserRow(user);
  const id = await createGuidedSession(user.id, {
    topic: parsed.data.topic,
    intention,
    subject,
  });
  logEvent("session_created", { sessionId: id, intention, subject });
  redirect("/session/" + id);
}
