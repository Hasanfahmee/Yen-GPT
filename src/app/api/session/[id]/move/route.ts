import type { NextRequest } from "next/server";
import { z } from "zod";

import {
  FIVE_STEPS,
  DEFAULT_PROBLEM_SUBJECT,
  isProblemSubject,
  type MoveKind,
} from "@/lib/guided";
import { generateMove } from "@/lib/server/ai/guided";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { guardSession } from "@/lib/server/session-guard";
import { appendMove } from "@/lib/server/sessions";
import {
  beginUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { db, schema } from "@/lib/db";
import { asc, eq } from "drizzle-orm";

import { aiBudgetHeaders, budgetGate, parseBody } from "../shared";

export const maxDuration = 60;

const MOVES_PER_MINUTE = 20;

const moveInput = z.object({ model: z.string().optional() });

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardSession(id);
  if (!guard.ok) return guard.response;
  const { user, session } = guard;

  const limit = await checkCustomLimit(
    `sessionmove:${user.id}`,
    MOVES_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const body = await parseBody(req, moveInput);
  if (!body.ok) return body.response;

  if (session.status !== "active") {
    return apiError(400, "session_not_active", "This session is finished.");
  }
  const playbook: readonly MoveKind[] = FIVE_STEPS;
  const subject = isProblemSubject(session.subjectSlug)
    ? session.subjectSlug
    : DEFAULT_PROBLEM_SUBJECT;

  const steps = await db
    .select()
    .from(schema.steps)
    .where(eq(schema.steps.sessionId, session.id))
    .orderBy(asc(schema.steps.stepNum));

  const last = steps[steps.length - 1];
  if (last && last.userResponse === null) {
    return new Response(
      JSON.stringify({
        stepNum: last.stepNum,
        kind: last.kind,
        question: last.question,
      }),
      {
        headers: {
          "content-type": "application/json",
          ...(await budgetHeadersSnapshot(user.id)),
        },
      },
    );
  }

  const nextIndex = steps.length;
  if (nextIndex >= playbook.length) {
    return apiError(409, "no_more_moves", "All five steps are done.");
  }
  const kind = playbook[nextIndex];

  const gate = await budgetGate(user.id);
  if (gate.blocked) return gate.blocked;

  try {
    const usageId = await beginUsage({
      userId: user.id,
      sessionId: session.id,
      kind: "scaffold",
      model: "",
    });
    const result = await generateMove({
      subject,
      topic: session.problemText,
      moveKind: kind,
      history: steps.map((s) => ({
        kind: (s.kind as MoveKind) ?? "offer-context",
        question: s.question,
        answer: s.userResponse,
      })),
    });

    if (result.unclear) {
      await finishUsage(usageId, result.inputTokens, result.outputTokens);
      logEvent("guided_move_unclear", {
        sessionId: session.id,
        stepNum: nextIndex,
        unclear: result.unclear,
      });
      if (result.unclear === "topic") {
        return apiError(
          422,
          "topic_unclear",
          "This topic reads as random characters, so there is nothing to think through yet. Start a new session with a genuine topic.",
        );
      }
      return apiError(
        422,
        "answer_unclear",
        "Your last answer reads as random characters, not something we can build on. Revise it below and we will pick up from there.",
      );
    }

    await appendMove({
      sessionId: session.id,
      stepNum: nextIndex,
      kind,
      question: result.text,
    });
    await finishUsage(usageId, result.inputTokens, result.outputTokens);
    logEvent("guided_move", {
      sessionId: session.id,
      stepNum: nextIndex,
      kind,
    });

    return new Response(
      JSON.stringify({
        stepNum: nextIndex,
        kind,
        question: result.text,
        interpretation: result.interpretation,
      }),
      {
        headers: {
          "content-type": "application/json",
          ...aiBudgetHeaders(gate.used + 1, gate.budget),
        },
      },
    );
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    logEvent("guided_move_failed", {
      sessionId: session.id,
      stepNum: nextIndex,
      errorName: errorName(err),
    });
    return apiError(502, "ai_failed", "Could not generate the next move.");
  }
}

async function budgetHeadersSnapshot(
  userId: string,
): Promise<Record<string, string>> {
  const { used, budget } = await budgetGate(userId).then((g) => ({
    used: g.used,
    budget: g.budget,
  }));
  return aiBudgetHeaders(used, budget);
}
