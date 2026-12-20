import type { NextRequest } from "next/server";

import { FACETS, isFacetKey } from "@/lib/reading";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import { getMaterial } from "@/lib/server/course-materials";
import {
  generateReadingReport,
  type ReadingReport,
} from "@/lib/server/ai/reading-turn";
import {
  finalizeReadingSessionIfMaterialReady,
  getReadingSession,
  listQuestions,
  listTurns,
  parseBriefRow,
} from "@/lib/server/reading";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { checkDailyBudget, isUsageBudgetExceeded } from "@/lib/server/usage";

export const maxDuration = 60;

// A longer gap is a tab left open, not reading. Wall clock from startedAt
// recorded 4.2 hours for a nine answer session.
const IDLE_GAP_MS = 15 * 60 * 1000;

// Time actually worked: the walk from one answer to the next, idle gaps
// dropped. Returns 0 rather than guessing when there is nothing to measure.
function activeSeconds(
  startedAt: Date,
  turns: { completedAt: Date | null }[],
): number {
  const marks = turns
    .map((t) => t.completedAt)
    .filter((d): d is Date => d !== null)
    .map((d) => d.getTime())
    .sort((a, b) => a - b);
  if (marks.length === 0) return 0;

  let total = 0;
  let prev = startedAt.getTime();
  for (const mark of marks) {
    const gap = mark - prev;
    if (gap > 0 && gap <= IDLE_GAP_MS) total += gap;
    prev = mark;
  }
  return Math.max(0, Math.round(total / 1000));
}

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;

  const session = await getReadingSession(sessionId);
  if (!session) return apiError(404, "not_found", "That session is gone.");

  const guard = await guardCourse(session.courseId);
  if (!guard.ok) return guard.response;
  const { user } = guard;

  if (session.userId !== user.id) {
    return apiError(404, "not_found", "That session is gone.");
  }
  const stored = session.report as ReadingReport | null;
  const storedHasContent =
    stored !== null &&
    (stored.understood?.length > 0 ||
      stored.misread?.length > 0 ||
      stored.positions?.length > 0 ||
      stored.openings?.length > 0);

  // A completed session with an empty record means generation failed, not that
  // the student did nothing. Rebuild it instead of serving the blank card back.
  if (session.status !== "active" && storedHasContent) {
    return Response.json({
      report: stored,
      elapsedSeconds: session.elapsedSeconds,
    });
  }

  const material = await getMaterial(session.courseId, session.materialId);
  const brief = material ? parseBriefRow(material.brief) : null;
  if (!material || material.status !== "ready" || !brief) {
    return apiError(
      409,
      "reading_unavailable",
      "This reading is no longer available.",
    );
  }

  const limit = await checkCustomLimit(`readingend:${user.id}`, 10);
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const budget = await checkDailyBudget(user.id);
  if (!budget.allowed) {
    return apiError(
      429,
      "budget_exceeded",
      "You have used today's AI budget. It resets at midnight UTC.",
    );
  }

  const [questions, turns] = await Promise.all([
    listQuestions(session.materialId),
    listTurns(sessionId),
  ]);

  const byId = new Map(questions.map((q) => [q.id, q]));
  // Only turns that opened a question carry its wording; follow-ups are the
  // tutor's own words and would read as questions the student never got.
  const answered = turns
    .filter((t) => t.answer !== null && t.questionId !== null)
    .map((t) => {
      const q = byId.get(t.questionId as string);
      const facet = q && isFacetKey(q.facet) ? FACETS[q.facet] : null;
      return {
        facet: q?.facet ?? "unknown",
        label: facet?.label ?? "Question",
        mode: (q?.mode ?? "comprehension") as "comprehension" | "judgment",
        question: t.move === "open" ? t.prompt : (q?.prompt ?? t.prompt),
        answer: t.answer,
        verdict: t.verdict,
        position: t.position,
        pressure: t.pressure,
      };
    });

  // Rebuilding a finished session must not restart the clock, so keep what was
  // recorded the first time round.
  const elapsedSeconds =
    session.status !== "active" && session.elapsedSeconds > 0
      ? session.elapsedSeconds
      : activeSeconds(session.startedAt, turns);

  if (answered.length === 0) {
    const commitResult = await finalizeReadingSessionIfMaterialReady({
      courseId: session.courseId,
      materialId: session.materialId,
      sessionId,
      report: { understood: [], misread: [], positions: [], openings: [] },
      elapsedSeconds,
      expectedTurnCount: turns.length,
      expectedAnsweredCount: 0,
    });
    if (commitResult === "stale") {
      return apiError(
        409,
        "reading_changed",
        "Your reading changed while the record was being written. Please try again.",
      );
    }
    if (commitResult === "unavailable") {
      return apiError(
        409,
        "reading_unavailable",
        "This reading is no longer available.",
      );
    }
    return Response.json({
      report: { understood: [], misread: [], positions: [], openings: [] },
      elapsedSeconds,
    });
  }

  try {
    const result = await generateReadingReport({
      title: material.fileName,
      brief,
      turns: answered,
      userId: user.id,
    });
    if (result.empty) {
      logEvent("reading_report_empty", {
        sessionId,
        answered: answered.length,
      });
      return apiError(
        502,
        "ai_failed",
        "Could not write your record. Please try again.",
      );
    }
    const commitResult = await finalizeReadingSessionIfMaterialReady({
      courseId: session.courseId,
      materialId: session.materialId,
      sessionId,
      report: result.report,
      elapsedSeconds,
      expectedTurnCount: turns.length,
      expectedAnsweredCount: answered.length,
    });
    if (commitResult === "stale") {
      return apiError(
        409,
        "reading_changed",
        "Your reading changed while the record was being written. Please try again.",
      );
    }
    if (commitResult === "unavailable") {
      return apiError(
        409,
        "reading_unavailable",
        "This reading is no longer available.",
      );
    }
    logEvent("reading_session_ended", {
      sessionId,
      answered: answered.length,
      pasted: session.pasted,
      empty: result.empty,
    });
    return Response.json({ report: result.report, elapsedSeconds });
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    logEvent("reading_report_failed", { sessionId, errorName: errorName(err) });
    return apiError(502, "ai_failed", "Could not write your record.");
  }
}
