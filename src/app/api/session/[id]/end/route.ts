import type { NextRequest } from "next/server";
import { z } from "zod";

import {
  DEFAULT_PROBLEM_SUBJECT,
  isProblemSubject,
  type MoveKind,
} from "@/lib/guided";
import { generateSummary } from "@/lib/server/ai/guided";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { guardSession } from "@/lib/server/session-guard";
import { finalizeGuidedSession } from "@/lib/server/sessions";
import {
  beginUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { db, schema } from "@/lib/db";
import { asc, eq } from "drizzle-orm";

import { aiBudgetHeaders, budgetGate, parseBody } from "../shared";

export const maxDuration = 60;

const ENDS_PER_MINUTE = 10;

const endInput = z.object({
  pasted: z.boolean().optional(),
  model: z.string().max(64).optional(),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardSession(id);
  if (!guard.ok) return guard.response;
  const { user, session } = guard;

  const limit = await checkCustomLimit(
    `sessionend:${user.id}`,
    ENDS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  if (session.status === "completed" && session.summary) {
    return Response.json({
      summary: session.summary,
      elapsedSeconds: session.elapsedSeconds,
    });
  }

  const body = await parseBody(req, endInput);
  if (!body.ok) return body.response;

  const steps = await db
    .select()
    .from(schema.steps)
    .where(eq(schema.steps.sessionId, session.id))
    .orderBy(asc(schema.steps.stepNum));

  const answered = steps.filter(
    (s) => (s.userResponse ?? "").trim().length > 0,
  );
  if (answered.length === 0) {
    return apiError(400, "nothing_to_summarize", "Answer a step first.");
  }

  const gate = await budgetGate(user.id);
  if (gate.blocked) return gate.blocked;

  try {
    const usageId = await beginUsage({
      userId: user.id,
      sessionId: session.id,
      kind: "judge",
      model: "",
    });
    const result = await generateSummary({
      topic: session.problemText,
      subject: isProblemSubject(session.subjectSlug)
        ? session.subjectSlug
        : DEFAULT_PROBLEM_SUBJECT,
      turns: steps.map((s) => ({
        kind: (s.kind as MoveKind | null) ?? undefined,
        question: s.question,
        answer: s.userResponse,
      })),
      pasted: Boolean(body.data.pasted),
    });
    await finishUsage(usageId, result.inputTokens, result.outputTokens);

    // The record states plainly what the tutor did, including any hints the
    // student asked for, so it stays honest about who did the reasoning.
    const hintCount = session.hintsUsed;
    result.summary.qualiaDid =
      hintCount > 0
        ? `Asked questions and gave ${hintCount} ${
            hintCount === 1 ? "hint" : "hints"
          } on request. Gave no answers.`
        : "Asked questions. Gave no answers.";

    const { elapsedSeconds, summary } = await finalizeGuidedSession(session, {
      summary: result.summary,
      pasted: Boolean(body.data.pasted),
    });
    logEvent("guided_completed", {
      sessionId: session.id,
      moves: answered.length,
    });

    return new Response(JSON.stringify({ summary, elapsedSeconds }), {
      headers: {
        "content-type": "application/json",
        ...aiBudgetHeaders(gate.used + 1, gate.budget),
      },
    });
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    logEvent("guided_end_failed", {
      sessionId: session.id,
      errorName: errorName(err),
    });
    return apiError(502, "ai_failed", "Could not summarise the session.");
  }
}
