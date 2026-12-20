import type { NextRequest } from "next/server";
import { z } from "zod";

import { FACETS, isFacetKey } from "@/lib/reading";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import { getMaterial } from "@/lib/server/course-materials";
import { parseGuidance, parseReadingConfig } from "@/lib/server/courses";
import { generateTurn } from "@/lib/server/ai/reading-turn";
import type { Passage } from "@/lib/server/ai/reading";
import { EMBEDDING_MODEL, retrieveCourseChunks } from "@/lib/server/rag";
import {
  commitReadingTurnIfMaterialReady,
  getReadingSession,
  listQuestions,
  listTurns,
  containsDocumentQuote,
  parseAnchors,
  parsePageText,
  parseBriefRow,
  parseCoverage,
  pendingTurn,
  selectNextQuestion,
  type Coverage,
} from "@/lib/server/reading";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import {
  beginUsage,
  checkDailyBudget,
  deleteUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { classifyInjection, looksLikeGibberish } from "@/lib/server/validators";

export const maxDuration = 60;

const TURNS_PER_MINUTE = 20;

const input = z.object({
  turnNum: z.number().int().nonnegative(),
  answer: z.string().trim().min(1).max(10000),
  pasted: z.boolean().optional(),
});

export async function POST(
  req: NextRequest,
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
  if (session.status !== "active") {
    return apiError(400, "session_done", "This reading session is finished.");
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

  const limit = await checkCustomLimit(
    `readingturn:${user.id}`,
    TURNS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "message_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = input.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Write an answer first.");
  }
  const { answer } = parsed.data;

  const injection = classifyInjection(answer);
  if (injection?.action === "block") {
    logEvent("injection_marker", {
      route: "reading-turn",
      sessionId,
      marker: injection.marker,
    });
    return apiError(
      400,
      "injection_blocked",
      "Your answer contains control text aimed at the AI. Please rephrase it in plain language.",
    );
  }
  if (looksLikeGibberish(answer)) {
    return apiError(
      422,
      "answer_unclear",
      "That reads as random characters rather than an answer. Have another go.",
    );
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
    listQuestions(session.materialId, { enabledOnly: true }),
    listTurns(sessionId),
  ]);

  const pending = pendingTurn(turns);
  if (!pending || !pending.questionId) {
    return apiError(409, "no_question", "There is no open question to answer.");
  }
  if (pending.turnNum !== parsed.data.turnNum) {
    return apiError(
      409,
      "turn_changed",
      "This reading has moved on. Refresh to see your latest progress.",
    );
  }

  const question = questions.find((q) => q.id === pending.questionId);
  if (!question) {
    return apiError(409, "no_question", "That question was removed.");
  }
  const facet = isFacetKey(question.facet) ? FACETS[question.facet] : null;
  if (!facet) {
    return apiError(409, "bad_facet", "That question is misconfigured.");
  }

  // Quoting the document is what this mode asks for, so a paste that carries a
  // passage from the text is not worth flagging. Only a paste with nothing from
  // the document in it suggests the words came from somewhere else.
  let markPasted = false;
  if (parsed.data.pasted && !session.pasted) {
    const pages = parsePageText(material.pageText);
    if (!containsDocumentQuote(answer, pages)) {
      markPasted = true;
    }
  }

  const config = parseReadingConfig(guard.course.reading);
  const guidance = parseGuidance(guard.course.guidance);
  const coverage: Coverage = parseCoverage(session.coverage);
  const entry = coverage[question.id] ?? {
    facet: question.facet,
    mode: question.mode,
    turns: 0,
    done: false,
  };

  const priorTurns = turns
    .filter((t) => t.questionId === question.id && t.id !== pending.id)
    .map((t) => ({ prompt: t.prompt, answer: t.answer }));

  const anchors = question.anchors
    ? parseAnchors(question.anchors, question.mode)
    : null;

  // Adaptive discussion wanders off the prepared material, and instructor
  // written questions have no anchors at all. Both cases fall back to a
  // material scoped lookup on what the student actually wrote.
  let extraPassages: Passage[] = [];
  if (anchors === null || priorTurns.length > 0) {
    let retrievalUsageId: string | undefined;
    try {
      // `material` above is fetched by (courseId, materialId), so this only
      // reserves an embedding event after the scoped material is known valid.
      retrievalUsageId = await beginUsage({
        userId: user.id,
        kind: "embed",
        model: EMBEDDING_MODEL,
      });
      const chunks = await retrieveCourseChunks(
        { courseId: session.courseId, materialId: session.materialId },
        `${facet.intent}\n\n${answer}`,
        answer,
      );
      extraPassages = chunks
        .slice(0, 3)
        .map((c) => ({ text: c.content.slice(0, 400), page: c.page }));
      await finishUsage(retrievalUsageId, 0, 0);
    } catch (err) {
      if (retrievalUsageId) await deleteUsage(retrievalUsageId);
      logEvent("reading_retrieval_failed", {
        sessionId,
        errorName: errorName(err),
      });
    }
  }

  // Both budgets mean follow-ups allowed after the first answer. entry.turns is
  // answers already given, so 0 accepts the first answer and moves on.
  const budgetLeft =
    (question.mode === "comprehension"
      ? config.probeBudget
      : config.judgmentTurnBudget) - entry.turns;

  let result;
  try {
    const usageId = await beginUsage({
      userId: user.id,
      kind: "chat",
      model: "",
    });
    result = await generateTurn({
      facet,
      question: question.prompt,
      anchors,
      brief,
      guidance,
      priorTurns,
      answer,
      extraPassages,
      budgetLeft,
    });
    await finishUsage(usageId, result.inputTokens, result.outputTokens);
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    logEvent("reading_turn_failed", { sessionId, errorName: errorName(err) });
    return apiError(502, "ai_failed", "Could not read your answer just now.");
  }

  const nextTurns = entry.turns + 1;
  // The budget is a backstop, not a target: it forces an advance when the
  // tutor would otherwise keep pushing on a question the student cannot move.
  const forced = budgetLeft <= 0;
  const advance = result.advance || forced;

  coverage[question.id] = {
    ...entry,
    turns: nextTurns,
    done: advance,
    verdict: result.verdict ?? entry.verdict ?? null,
    position: result.position ?? entry.position ?? null,
    basis: result.basis ?? entry.basis ?? null,
    pressure: result.pressure ?? entry.pressure ?? null,
    engagedCounter:
      entry.engagedCounter ||
      result.pressure === "defended" ||
      result.pressure === "revised",
  };

  let nextTurn: {
    turnNum: number;
    prompt: string;
    facet: string;
    move: string;
  } | null = null;
  let nextTurnWrite: {
    turnNum: number;
    questionId: string;
    move: string;
    prompt: string;
  } | null = null;

  if (advance) {
    const next = selectNextQuestion(questions, coverage, config);
    if (next) {
      nextTurnWrite = {
        turnNum: turns.length,
        questionId: next.id,
        move: "open",
        prompt: next.prompt,
      };
      nextTurn = {
        turnNum: nextTurnWrite.turnNum,
        prompt: nextTurnWrite.prompt,
        facet: next.facet,
        move: "open",
      };
    }
  } else {
    nextTurnWrite = {
      turnNum: turns.length,
      questionId: question.id,
      move: result.move,
      prompt: result.reply,
    };
    nextTurn = {
      turnNum: nextTurnWrite.turnNum,
      prompt: nextTurnWrite.prompt,
      facet: question.facet,
      move: result.move,
    };
  }

  const commitResult = await commitReadingTurnIfMaterialReady({
    courseId: session.courseId,
    materialId: session.materialId,
    sessionId,
    turnId: pending.id,
    answer,
    interpretation: result.interpretation,
    verdict: result.verdict,
    gap: result.gap,
    position: result.position,
    basis: result.basis,
    tension: result.tension,
    pressure: result.pressure,
    citedPages: result.citedPages,
    coverage,
    markPasted,
    nextTurn: nextTurnWrite,
  });
  if (commitResult === "stale") {
    return apiError(
      409,
      "turn_changed",
      "This reading has moved on. Refresh to see your latest progress.",
    );
  }
  if (commitResult === "unavailable") {
    return apiError(
      409,
      "reading_unavailable",
      "This reading is no longer available.",
    );
  }

  logEvent("reading_turn", {
    sessionId,
    facet: question.facet,
    mode: question.mode,
    move: result.move,
    advance,
    forced,
  });

  const answered = Object.values(coverage).filter((c) => c.done).length;
  const started = Object.keys(coverage).length;

  return Response.json({
    interpretation: result.interpretation,
    // On an advance the tutor's closing words still matter, so they ride along
    // beside the next question rather than being dropped.
    closing: advance ? result.reply : null,
    citedPages: result.citedPages,
    next: nextTurn,
    finished: nextTurn === null,
    progress: { answered, total: questions.length, started },
  });
}
