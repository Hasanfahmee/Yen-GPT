import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { guardSession } from "@/lib/server/session-guard";
import { reviseMoveAnswer, saveMoveAnswer } from "@/lib/server/sessions";
import {
  classifyInjection,
  looksLikeGibberish,
  moveAnswerInput,
} from "@/lib/server/validators";
import { db, schema } from "@/lib/db";
import { and, eq, gt, isNotNull } from "drizzle-orm";

import { noContent, parseBody } from "../shared";

const ANSWERS_PER_MINUTE = 30;

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardSession(id);
  if (!guard.ok) return guard.response;
  const { user, session } = guard;

  const limit = await checkCustomLimit(
    `sessionanswer:${user.id}`,
    ANSWERS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  if (session.status !== "active") {
    return apiError(400, "session_not_active", "This session is finished.");
  }

  const body = await parseBody(req, moveAnswerInput);
  if (!body.ok) return body.response;
  const { stepNum, answer } = body.data;

  const injection = classifyInjection(answer);
  if (injection) {
    logEvent("injection_marker", {
      route: "answer",
      sessionId: session.id,
      action: injection.action,
    });
    if (injection.action === "block") {
      return apiError(
        400,
        "injection_blocked",
        "Your answer contains control text aimed at the AI. Please rephrase in plain language.",
      );
    }
  }

  if (looksLikeGibberish(answer)) {
    return apiError(
      422,
      "answer_unclear",
      "That answer reads as random characters. Write your thinking in your own words, even a rough guess counts.",
    );
  }

  const [step] = await db
    .select({
      id: schema.steps.id,
      userResponse: schema.steps.userResponse,
    })
    .from(schema.steps)
    .where(
      and(
        eq(schema.steps.sessionId, session.id),
        eq(schema.steps.stepNum, stepNum),
      ),
    )
    .limit(1);
  if (!step) {
    return apiError(400, "no_such_move", "That move does not exist yet.");
  }

  if (step.userResponse !== null) {
    const [laterAnswered] = await db
      .select({ id: schema.steps.id })
      .from(schema.steps)
      .where(
        and(
          eq(schema.steps.sessionId, session.id),
          gt(schema.steps.stepNum, stepNum),
          isNotNull(schema.steps.userResponse),
        ),
      )
      .limit(1);
    if (laterAnswered) {
      return apiError(
        409,
        "revision_too_late",
        "Only your most recent answer can be revised.",
      );
    }
    await reviseMoveAnswer({ sessionId: session.id, stepNum, answer });
    logEvent("guided_answer_revised", { sessionId: session.id, stepNum });
    return noContent();
  }

  await saveMoveAnswer({ sessionId: session.id, stepNum, answer });
  return noContent();
}
