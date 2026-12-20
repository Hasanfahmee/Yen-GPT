import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { answerCollegeQuestion } from "@/lib/server/college/answer";
import { guardStudent } from "@/lib/server/college/guard";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { isUsageBudgetExceeded } from "@/lib/server/usage";
import { classifyInjection, looksLikeGibberish } from "@/lib/server/validators";
import { isCollegeTopic } from "@/lib/college";
import { ensureUserRow } from "@/lib/server/sessions";

export const maxDuration = 60;

const ASKS_PER_MINUTE = 12;

const askInput = z.object({
  question: z.string().trim().min(3, "Ask a full question.").max(500),
  topic: z.string().max(40).optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(1500),
      }),
    )
    .max(12)
    .optional(),
});

export async function POST(req: NextRequest) {
  const guard = await guardStudent();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `collegeask:${user.id}`,
    ASKS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = askInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(
      400,
      "bad_request",
      parsed.error.issues[0]?.message ?? "Invalid request.",
    );
  }
  const { question, history } = parsed.data;

  if (looksLikeGibberish(question)) {
    return apiError(
      422,
      "unclear",
      "That does not read as a question. Try again in plain words.",
    );
  }
  const injection = classifyInjection(question);
  if (injection?.action === "block") {
    logEvent("injection_marker", {
      route: "college_ask",
      action: injection.action,
    });
    return apiError(
      400,
      "injection_blocked",
      "Please ask the question in plain language.",
    );
  }

  await ensureUserRow(user);
  try {
    const result = await answerCollegeQuestion({
      userId: user.id,
      question,
      history,
      topic: isCollegeTopic(parsed.data.topic) ? parsed.data.topic : null,
    });
    logEvent("college_ask", {
      status: result.status,
      sources: result.sources.length,
    });
    return Response.json(result);
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    return apiError(502, "ai_failed", "Could not answer right now.");
  }
}
