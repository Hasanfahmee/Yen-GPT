import type { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import {
  DEFAULT_PROBLEM_SUBJECT,
  MAX_HINTS_PER_STEP,
  isProblemSubject,
  type MoveKind,
} from "@/lib/guided";
import { generateHint } from "@/lib/server/ai/guided";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { guardSession } from "@/lib/server/session-guard";
import { listStepHints, recordHint } from "@/lib/server/sessions";
import {
  beginUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { classifyInjection } from "@/lib/server/validators";

import { aiBudgetHeaders, budgetGate, parseBody } from "../shared";

export const maxDuration = 60;

const HINTS_PER_MINUTE = 8;

const hintInput = z.object({
  stepNum: z.number().int().min(0).max(20),
  // What the student has typed so far, so the hint can respond to it.
  draft: z.string().max(4000).optional(),
});

// Hints are available on request, on the step the student is currently
// answering. They are nudges: the prompt forbids stating the answer, and the
// count per step is capped so a hint cannot become a way to extract one.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardSession(id);
  if (!guard.ok) return guard.response;
  const { user, session } = guard;

  const limit = await checkCustomLimit(
    `sessionhint:${user.id}`,
    HINTS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  if (session.status !== "active") {
    return apiError(400, "session_not_active", "This session is finished.");
  }

  const body = await parseBody(req, hintInput);
  if (!body.ok) return body.response;
  const { stepNum } = body.data;
  const draft = body.data.draft ?? "";

  const steps = await db
    .select()
    .from(schema.steps)
    .where(eq(schema.steps.sessionId, session.id))
    .orderBy(schema.steps.stepNum);

  const step = steps.find((s) => s.stepNum === stepNum);
  if (!step) {
    return apiError(404, "step_not_found", "That step does not exist.");
  }
  if (step.userResponse !== null) {
    return apiError(
      409,
      "step_answered",
      "You already answered this step. Hints are for the step in front of you.",
    );
  }

  const prior = await listStepHints(step.id);
  if (prior.length >= MAX_HINTS_PER_STEP) {
    return apiError(
      409,
      "hint_limit",
      `You have used all ${MAX_HINTS_PER_STEP} hints for this step. Write what you can, even a rough guess.`,
    );
  }

  const injection = classifyInjection(draft);
  if (injection?.action === "block") {
    logEvent("injection_marker", {
      route: "hint",
      sessionId: session.id,
      action: injection.action,
    });
    return apiError(
      400,
      "injection_blocked",
      "Your draft contains control text aimed at the AI. Please rephrase in plain language.",
    );
  }

  const gate = await budgetGate(user.id);
  if (gate.blocked) return gate.blocked;

  try {
    const usageId = await beginUsage({
      userId: user.id,
      sessionId: session.id,
      kind: "hint",
      model: "",
    });
    const result = await generateHint({
      subject: isProblemSubject(session.subjectSlug)
        ? session.subjectSlug
        : DEFAULT_PROBLEM_SUBJECT,
      topic: session.problemText,
      stepKind: (step.kind as MoveKind | null) ?? "prior-knowledge",
      question: step.question,
      history: steps
        .filter((s) => s.stepNum < stepNum)
        .map((s) => ({
          kind: (s.kind as MoveKind | null) ?? "prior-knowledge",
          question: s.question,
          answer: s.userResponse,
        })),
      priorHints: prior,
      hintNumber: prior.length + 1,
      draft,
    });
    await finishUsage(usageId, result.inputTokens, result.outputTokens);

    if (result.text.length === 0) {
      return apiError(502, "ai_failed", "Could not write a hint. Try again.");
    }

    // The step may have been answered while the model was working.
    const [fresh] = await db
      .select({ userResponse: schema.steps.userResponse })
      .from(schema.steps)
      .where(eq(schema.steps.id, step.id));
    if (!fresh || fresh.userResponse !== null) {
      return apiError(409, "step_answered", "You already answered this step.");
    }

    await recordHint({
      sessionId: session.id,
      stepId: step.id,
      text: result.text,
    });
    logEvent("guided_hint", {
      sessionId: session.id,
      stepNum,
      hintNumber: prior.length + 1,
    });

    return new Response(
      JSON.stringify({
        stepNum,
        hint: result.text,
        hintNumber: prior.length + 1,
        remaining: MAX_HINTS_PER_STEP - (prior.length + 1),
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
    logEvent("guided_hint_failed", {
      sessionId: session.id,
      errorName: errorName(err),
    });
    return apiError(502, "ai_failed", "Could not write a hint. Try again.");
  }
}
