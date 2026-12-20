import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  max,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import {
  FACETS,
  facetsFor,
  isBlankAnswer,
  isFacetKey,
  selectFacetsForCount,
  type Facet,
  type FacetKey,
  type Genre,
} from "@/lib/reading";
import { errorName, logEvent } from "@/lib/server/audit";
import {
  FACET_BATCH,
  generateBrief,
  generateQuestionSet,
  type DocumentBrief,
  type GeneratedQuestion,
} from "@/lib/server/ai/reading";
import {
  getMaterial,
  lockCourse,
  READING_GENERATION_LEASE_MS,
} from "@/lib/server/course-materials";
import { parseReadingConfig, type CourseRow } from "@/lib/server/courses";
import { cancelUsage, isUsageBudgetExceeded } from "@/lib/server/usage";

export type ReadingQuestionRow = typeof schema.readingQuestions.$inferSelect;
export type ReadingSessionRow = typeof schema.readingSessions.$inferSelect;
export type ReadingTurnRow = typeof schema.readingTurns.$inferSelect;

const passageSchema = z.object({
  text: z.string(),
  page: z.number().int().nullable(),
});

const briefSchema = z.object({
  genre: z.enum(["article", "policy-case"]).default("article"),
  tradition: z.string().default(""),
  thesis: z.string().default(""),
  debate: z.string().default(""),
  gap: z.string().default(""),
  method: z.string().default(""),
  evidenceType: z.string().default(""),
  claims: z.array(z.string()).default([]),
  limits: z.string().default(""),
});

export function parseBriefRow(raw: unknown): DocumentBrief | null {
  const parsed = briefSchema.safeParse(raw ?? null);
  return parsed.success ? parsed.data : null;
}

const comprehensionAnchorsSchema = z.object({
  points: z.array(z.string()).default([]),
  passages: z.array(passageSchema).default([]),
});

const judgmentAnchorsSchema = z.object({
  supporting: z.array(passageSchema).default([]),
  weakest: z.array(passageSchema).default([]),
  tensions: z.array(z.string()).default([]),
  counterCases: z.array(z.string()).default([]),
});

export function parseAnchors(raw: unknown, mode: "comprehension" | "judgment") {
  const schemaFor =
    mode === "comprehension"
      ? comprehensionAnchorsSchema
      : judgmentAnchorsSchema;
  const parsed = schemaFor.safeParse(raw ?? {});
  return parsed.success ? parsed.data : schemaFor.parse({});
}

const pageTextSchema = z.array(z.string());

export function parsePageText(raw: unknown): string[] {
  const parsed = pageTextSchema.safeParse(raw ?? null);
  return parsed.success ? parsed.data : [];
}

export async function savePageText(
  materialId: string,
  pages: string[],
): Promise<void> {
  await db
    .update(schema.courseMaterials)
    .set({ pageText: pages })
    .where(eq(schema.courseMaterials.id, materialId));
}

export async function saveBrief(
  materialId: string,
  brief: DocumentBrief,
): Promise<void> {
  await db
    .update(schema.courseMaterials)
    .set({ brief })
    .where(eq(schema.courseMaterials.id, materialId));
}

// Ordinal follows the facet spine rather than the model's output order, so
// basic facets come before advanced ones and dependencies are satisfiable in
// sequence without the selector having to reorder.
export async function saveQuestions(
  materialId: string,
  courseId: string,
  genre: Genre,
  questions: GeneratedQuestion[],
): Promise<number> {
  const order = new Map(
    facetsFor(genre).map((f, i) => [f.key as string, i] as const),
  );
  const rows = questions
    .filter((q) => isFacetKey(q.facet) && order.has(q.facet))
    .map((q) => ({
      materialId,
      courseId,
      facet: q.facet,
      mode: q.mode,
      tier: FACETS[q.facet as keyof typeof FACETS].tier,
      ordinal: order.get(q.facet) ?? 0,
      prompt: q.prompt,
      anchors: q.anchors,
      origin: "generated" as const,
    }));
  if (rows.length === 0) return 0;

  const inserted = await db
    .insert(schema.readingQuestions)
    .values(rows)
    .onConflictDoNothing()
    .returning({ id: schema.readingQuestions.id });
  return inserted.length;
}

export async function countQuestions(
  materialId: string,
  opts?: { enabledOnly?: boolean },
): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.readingQuestions)
    .where(
      opts?.enabledOnly
        ? and(
            eq(schema.readingQuestions.materialId, materialId),
            eq(schema.readingQuestions.enabled, true),
          )
        : eq(schema.readingQuestions.materialId, materialId),
    );
  return row?.value ?? 0;
}

// A course list needs counts, not one round trip per document. Keep this scoped
// to its material IDs and preserve the enabled-only rule used by learners.
export async function countQuestionsForMaterials(
  materialIds: string[],
  opts?: { enabledOnly?: boolean },
): Promise<Map<string, number>> {
  if (materialIds.length === 0) return new Map();
  const rows = await db
    .select({
      materialId: schema.readingQuestions.materialId,
      value: count(),
    })
    .from(schema.readingQuestions)
    .where(
      and(
        inArray(schema.readingQuestions.materialId, materialIds),
        opts?.enabledOnly
          ? eq(schema.readingQuestions.enabled, true)
          : undefined,
      ),
    )
    .groupBy(schema.readingQuestions.materialId);
  return new Map(rows.map((row) => [row.materialId, row.value]));
}

export async function listQuestions(
  materialId: string,
  opts?: { enabledOnly?: boolean },
): Promise<ReadingQuestionRow[]> {
  const where = opts?.enabledOnly
    ? and(
        eq(schema.readingQuestions.materialId, materialId),
        eq(schema.readingQuestions.enabled, true),
      )
    : eq(schema.readingQuestions.materialId, materialId);
  return db
    .select()
    .from(schema.readingQuestions)
    .where(where)
    .orderBy(asc(schema.readingQuestions.ordinal));
}

// Generated rows are derived data and safe to rebuild. Instructor-authored and
// instructor-edited rows are not, so regeneration leaves them alone.
export async function clearGeneratedQuestions(
  materialId: string,
): Promise<void> {
  await db
    .delete(schema.readingQuestions)
    .where(
      and(
        eq(schema.readingQuestions.materialId, materialId),
        eq(schema.readingQuestions.origin, "generated"),
      ),
    );
}

export type ClearGeneratedReadingContentResult =
  | "cleared"
  | "in_use"
  | "not_found";

// The material row lock conflicts with the FK key-share lock taken by a new
// reading session. Whichever transaction wins is therefore visible to the
// other: regeneration cannot clear questions out from under an existing
// session, including one being created concurrently.
export async function clearGeneratedReadingContentForRegeneration(
  materialId: string,
  opts: { resetBrief: boolean },
): Promise<ClearGeneratedReadingContentResult> {
  return db.transaction(async (tx) => {
    const [material] = await tx
      .select({ id: schema.courseMaterials.id })
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.id, materialId),
          eq(schema.courseMaterials.uploadState, "committed"),
        ),
      )
      .for("update");
    if (!material) return "not_found";

    const [sessions] = await tx
      .select({ value: count() })
      .from(schema.readingSessions)
      .where(eq(schema.readingSessions.materialId, materialId));
    if ((sessions?.value ?? 0) > 0) return "in_use";

    if (opts.resetBrief) {
      await tx
        .update(schema.courseMaterials)
        .set({ brief: null })
        .where(eq(schema.courseMaterials.id, materialId));
    }
    await tx
      .delete(schema.readingQuestions)
      .where(
        and(
          eq(schema.readingQuestions.materialId, materialId),
          eq(schema.readingQuestions.origin, "generated"),
        ),
      );
    return "cleared";
  });
}

export async function countReadingSessions(
  materialId: string,
): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.readingSessions)
    .where(eq(schema.readingSessions.materialId, materialId));
  return row?.value ?? 0;
}

export async function countQuestionsByMode(
  materialId: string,
  mode: "comprehension" | "judgment",
): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.readingQuestions)
    .where(
      and(
        eq(schema.readingQuestions.materialId, materialId),
        eq(schema.readingQuestions.mode, mode),
      ),
    );
  return row?.value ?? 0;
}

export type ReadingPhase =
  | "brief"
  | "questions-comprehension"
  | "questions-judgment"
  | "busy";

export async function claimReadingGeneration(
  materialId: string,
): Promise<Date | null> {
  const claimedAt = new Date();
  const expiredBefore = new Date(
    claimedAt.getTime() - READING_GENERATION_LEASE_MS,
  );
  const [claimed] = await db
    .update(schema.courseMaterials)
    .set({ readingGenerationClaimedAt: claimedAt })
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.uploadState, "committed"),
        or(
          isNull(schema.courseMaterials.readingGenerationClaimedAt),
          lt(schema.courseMaterials.readingGenerationClaimedAt, expiredBefore),
        ),
      ),
    )
    .returning({ id: schema.courseMaterials.id });
  return claimed ? claimedAt : null;
}

export async function releaseReadingGeneration(
  materialId: string,
  claimedAt: Date,
): Promise<void> {
  await db
    .update(schema.courseMaterials)
    .set({ readingGenerationClaimedAt: null })
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.readingGenerationClaimedAt, claimedAt),
      ),
    );
}

// Reading mode needs a brief and a question set before a student can open a
// document, and both want the whole text in context. They run as extra phases
// on the material polling loop rather than a new job runner: the caller
// re-invokes until this returns null, which is exactly the budget shape two
// large one-off generations need.
//
// Returns the phase it just completed (keep polling), "busy" when another
// worker owns the lease, or null when there is nothing left to generate.
export async function advanceReadingGeneration(args: {
  course: CourseRow;
  materialId: string;
  userId: string;
  reservedUsageId?: string;
  claimedAt?: Date;
  throwOnFailure?: boolean;
}): Promise<ReadingPhase | null> {
  const { course, materialId, userId } = args;
  let reservedUsageId = args.reservedUsageId;
  const cancelReservation = async () => {
    if (!reservedUsageId) return;
    const id = reservedUsageId;
    reservedUsageId = undefined;
    await cancelUsage(id);
  };
  const claimedAt =
    args.claimedAt ?? (await claimReadingGeneration(materialId));
  if (!claimedAt) {
    await cancelReservation();
    return "busy";
  }

  try {
    // The lease must precede every state read. A request can wait while another
    // worker finishes and releases; reading first would let the waiter acquire
    // afterward and generate from a stale brief or covered-facet snapshot.
    const material = await getMaterial(course.id, materialId);
    if (!material) {
      await cancelReservation();
      return null;
    }
    // The file's own kind decides this, not the course flag. A reference upload
    // feeds course chat and never needs questions; the course flag only controls
    // whether students see reading mode at all.
    if (material.kind !== "reading") {
      await cancelReservation();
      return null;
    }

    const pages = parsePageText(material.pageText);
    // Materials uploaded before page_text existed have nothing to generate from,
    // and blocking readiness over it would strand a file course chat can use.
    if (pages.length === 0) {
      await cancelReservation();
      return null;
    }

    const brief = parseBriefRow(material.brief);
    const plan: { mode: "comprehension" | "judgment"; batch: Facet[] }[] = [];
    if (brief) {
      const facets = selectFacetsForCount(
        brief.genre,
        parseReadingConfig(course.reading).questionCount,
      );
      const covered = new Set(await listCoveredFacets(materialId));
      for (const mode of ["comprehension", "judgment"] as const) {
        const missing = facets.filter(
          (f) => f.mode === mode && !covered.has(f.key),
        );
        for (let i = 0; i < missing.length; i += FACET_BATCH) {
          plan.push({ mode, batch: missing.slice(i, i + FACET_BATCH) });
        }
      }
      if (plan.length === 0) {
        await cancelReservation();
        return null;
      }
    }

    if (!brief) {
      const callUsageId = reservedUsageId;
      reservedUsageId = undefined;
      const result = await generateBrief(pages, userId, callUsageId);
      await saveBrief(materialId, result.value);
      logEvent("reading_brief_generated", {
        courseId: course.id,
        materialId,
        genre: result.value.genre,
      });
      return "brief";
    }

    for (const { mode, batch } of plan) {
      const callUsageId = reservedUsageId;
      reservedUsageId = undefined;
      const result = await generateQuestionSet(
        pages,
        brief,
        batch,
        mode,
        userId,
        callUsageId,
      );
      const saved = await saveQuestions(
        materialId,
        course.id,
        brief.genre,
        result.value,
      );
      logEvent("reading_questions_generated", {
        courseId: course.id,
        materialId,
        mode,
        requested: batch.length,
        saved,
      });

      // A batch can come back unparseable, usually when a hard facet is alone
      // in it. Skip past it and try the next batch rather than abandoning
      // generation: aborting here once cost an article every one of its
      // judgment questions because a single comprehension batch failed.
      // Progress still terminates, because a run where no batch saves anything
      // falls through the loop and returns null.
      if (saved === 0) {
        logEvent("reading_questions_empty", {
          courseId: course.id,
          materialId,
          mode,
          facets: batch.map((f) => f.key).join(","),
        });
        continue;
      }

      return mode === "comprehension"
        ? "questions-comprehension"
        : "questions-judgment";
    }

    return null;
  } catch (err) {
    await cancelReservation();
    if (isUsageBudgetExceeded(err)) throw err;
    logEvent("reading_generation_failed", {
      courseId: course.id,
      materialId,
      errorName: errorName(err),
    });
    // A generation failure must not strand the upload. The material still
    // works for course chat, and the instructor can regenerate from the
    // Reading tab once the cause is fixed.
    if (args.throwOnFailure) throw err;
    return null;
  } finally {
    await releaseReadingGeneration(materialId, claimedAt);
  }
}

export async function clearBrief(materialId: string): Promise<void> {
  await db
    .update(schema.courseMaterials)
    .set({ brief: null })
    .where(eq(schema.courseMaterials.id, materialId));
}

export async function updateReadingQuestion(
  courseId: string,
  questionId: string,
  patch: { prompt?: string; enabled?: boolean },
): Promise<boolean> {
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.prompt !== undefined) {
    set.prompt = patch.prompt;
    // A reworded question is the instructor's, not the model's, so a later
    // regenerate must not silently overwrite it.
    set.origin = "instructor";
  }
  if (patch.enabled !== undefined) set.enabled = patch.enabled;

  const updated = await db
    .update(schema.readingQuestions)
    .set(set)
    .where(
      and(
        eq(schema.readingQuestions.id, questionId),
        eq(schema.readingQuestions.courseId, courseId),
      ),
    )
    .returning({ id: schema.readingQuestions.id });
  return updated.length > 0;
}

export async function deleteReadingQuestion(
  courseId: string,
  questionId: string,
): Promise<boolean> {
  const deleted = await db
    .delete(schema.readingQuestions)
    .where(
      and(
        eq(schema.readingQuestions.id, questionId),
        eq(schema.readingQuestions.courseId, courseId),
      ),
    )
    .returning({ id: schema.readingQuestions.id });
  return deleted.length > 0;
}

// Instructor-authored questions carry no anchors: nothing read the document to
// prepare them. The turn loop falls back to retrieval for these, which is what
// the off-anchor path exists for.
export async function addInstructorQuestion(
  courseId: string,
  materialId: string,
  facet: FacetKey,
  prompt: string,
): Promise<boolean> {
  const material = await getMaterial(courseId, materialId);
  if (!material) return false;

  const [maxRow] = await db
    .select({ value: max(schema.readingQuestions.ordinal) })
    .from(schema.readingQuestions)
    .where(eq(schema.readingQuestions.materialId, materialId));

  const facetDef = FACETS[facet];
  await db.insert(schema.readingQuestions).values({
    materialId,
    courseId,
    facet,
    mode: facetDef.mode,
    tier: facetDef.tier,
    ordinal: (maxRow?.value ?? -1) + 1,
    prompt,
    anchors: null,
    origin: "instructor",
  });
  return true;
}

// Which facets already have a question, so a resumed generation asks only for
// what is still missing rather than re-requesting the whole tier.
export async function listCoveredFacets(materialId: string): Promise<string[]> {
  const rows = await db
    .select({ facet: schema.readingQuestions.facet })
    .from(schema.readingQuestions)
    .where(eq(schema.readingQuestions.materialId, materialId));
  return rows.map((r) => r.facet);
}

// Coverage carries different things per mode, because the two are not
// measuring the same thing. Comprehension records whether the reading was
// accurate; judgment records what position the student took, what it rested
// on, and how it moved when pressed.
export type CoverageEntry = {
  facet: string;
  mode: "comprehension" | "judgment";
  turns: number;
  done: boolean;
  verdict?: string | null;
  position?: string | null;
  basis?: string | null;
  pressure?: string | null;
  engagedCounter?: boolean;
};

export type Coverage = Record<string, CoverageEntry>;

const coverageEntrySchema = z.object({
  facet: z.string(),
  mode: z.enum(["comprehension", "judgment"]),
  turns: z.number().int().min(0).default(0),
  done: z.boolean().default(false),
  verdict: z.string().nullable().optional(),
  position: z.string().nullable().optional(),
  basis: z.string().nullable().optional(),
  pressure: z.string().nullable().optional(),
  engagedCounter: z.boolean().optional(),
});

export function parseCoverage(raw: unknown): Coverage {
  const parsed = z.record(z.string(), coverageEntrySchema).safeParse(raw ?? {});
  return parsed.success ? parsed.data : {};
}

export async function getOrCreateReadingSession(
  courseId: string,
  materialId: string,
  userId: string,
): Promise<ReadingSessionRow> {
  const [existing] = await db
    .select()
    .from(schema.readingSessions)
    .where(
      and(
        eq(schema.readingSessions.userId, userId),
        eq(schema.readingSessions.materialId, materialId),
        eq(schema.readingSessions.status, "active"),
      ),
    )
    .orderBy(asc(schema.readingSessions.startedAt))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(schema.readingSessions)
    .values({ userId, courseId, materialId, coverage: {} })
    .returning();
  return created;
}

export async function getReadingSession(
  sessionId: string,
): Promise<ReadingSessionRow | null> {
  const [row] = await db
    .select()
    .from(schema.readingSessions)
    .where(eq(schema.readingSessions.id, sessionId))
    .limit(1);
  return row ?? null;
}

export async function getReadingReviewSession(args: {
  sessionId: string;
  courseId: string;
  materialId: string;
  userId: string;
}): Promise<ReadingSessionRow | null> {
  if (!z.string().uuid().safeParse(args.sessionId).success) return null;
  const [row] = await db
    .select()
    .from(schema.readingSessions)
    .where(
      and(
        eq(schema.readingSessions.id, args.sessionId),
        eq(schema.readingSessions.courseId, args.courseId),
        eq(schema.readingSessions.materialId, args.materialId),
        eq(schema.readingSessions.userId, args.userId),
        eq(schema.readingSessions.status, "completed"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listTurns(sessionId: string): Promise<ReadingTurnRow[]> {
  return db
    .select()
    .from(schema.readingTurns)
    .where(eq(schema.readingTurns.sessionId, sessionId))
    .orderBy(asc(schema.readingTurns.turnNum));
}

// The question in play is whichever one the last unanswered turn belongs to.
export function pendingTurn(turns: ReadingTurnRow[]): ReadingTurnRow | null {
  const last = turns[turns.length - 1];
  return last && last.answer === null ? last : null;
}

// Ordering rules, in priority order: a facet whose prerequisites are not yet
// done is not offered; advanced facets wait until the basics are covered
// enough; otherwise take them in spine order.
export function selectNextQuestion(
  questions: ReadingQuestionRow[],
  coverage: Coverage,
  config: { requireBasicBeforeAdvanced: boolean; targetCoverage: number },
): ReadingQuestionRow | null {
  const enabled = questions.filter((q) => q.enabled);
  const doneFacets = new Set(
    Object.values(coverage)
      .filter((c) => c.done)
      .map((c) => c.facet),
  );

  const basics = enabled.filter((q) => q.tier === "basic");
  const basicsDone = basics.filter((q) => doneFacets.has(q.facet)).length;
  const basicRatio = basics.length === 0 ? 1 : basicsDone / basics.length;
  const advancedUnlocked =
    !config.requireBasicBeforeAdvanced || basicRatio >= config.targetCoverage;

  for (const q of enabled) {
    if (coverage[q.id]?.done) continue;
    if (q.tier === "advanced" && !advancedUnlocked) continue;

    const facet = isFacetKey(q.facet) ? FACETS[q.facet] : null;
    if (facet) {
      // A prerequisite that has no question in this set cannot block anything.
      const present = new Set(enabled.map((e) => e.facet));
      const blocked = facet.dependsOn.some(
        (dep) => present.has(dep) && !doneFacets.has(dep),
      );
      if (blocked) continue;
    }
    return q;
  }
  return null;
}

type AppendTurnArgs = {
  sessionId: string;
  turnNum: number;
  questionId: string;
  move: string;
  prompt: string;
};

export async function appendTurn(
  args: AppendTurnArgs,
): Promise<ReadingTurnRow> {
  const [row] = await db
    .insert(schema.readingTurns)
    .values({
      sessionId: args.sessionId,
      turnNum: args.turnNum,
      questionId: args.questionId,
      move: args.move as "open",
      prompt: args.prompt,
    })
    .returning();
  return row;
}

type RecordAnswerArgs = {
  turnId: string;
  answer: string;
  interpretation: string | null;
  verdict: string | null;
  gap: string | null;
  position: string | null;
  basis: string | null;
  tension: string | null;
  pressure: string | null;
  citedPages: number[];
};

export async function recordAnswer(args: RecordAnswerArgs): Promise<void> {
  await db
    .update(schema.readingTurns)
    .set({
      answer: args.answer,
      interpretation: args.interpretation,
      verdict: args.verdict,
      gap: args.gap,
      position: args.position,
      basis: args.basis,
      tension: args.tension,
      pressure: args.pressure,
      citedPages: args.citedPages,
      completedAt: new Date(),
    })
    .where(eq(schema.readingTurns.id, args.turnId));
}

export async function saveCoverage(
  sessionId: string,
  coverage: Coverage,
): Promise<void> {
  await db
    .update(schema.readingSessions)
    .set({ coverage })
    .where(eq(schema.readingSessions.id, sessionId));
}

export async function markSessionPasted(sessionId: string): Promise<void> {
  await db
    .update(schema.readingSessions)
    .set({ pasted: true })
    .where(eq(schema.readingSessions.id, sessionId));
}

type ReadingTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function materialIsReady(
  tx: ReadingTransaction,
  courseId: string,
  materialId: string,
): Promise<boolean> {
  const [material] = await tx
    .select({ id: schema.courseMaterials.id })
    .from(schema.courseMaterials)
    .where(
      and(
        eq(schema.courseMaterials.id, materialId),
        eq(schema.courseMaterials.courseId, courseId),
        eq(schema.courseMaterials.uploadState, "committed"),
        eq(schema.courseMaterials.status, "ready"),
      ),
    )
    .limit(1);
  return material !== undefined;
}

export async function commitReadingTurnIfMaterialReady(
  args: RecordAnswerArgs & {
    courseId: string;
    materialId: string;
    sessionId: string;
    coverage: Coverage;
    markPasted: boolean;
    nextTurn: Omit<AppendTurnArgs, "sessionId"> | null;
  },
): Promise<"committed" | "stale" | "unavailable"> {
  return db.transaction(async (tx) => {
    // Archival takes this same lock. Whichever transaction gets it first
    // defines whether the generated turn is allowed to become durable.
    await lockCourse(tx, args.courseId);
    if (!(await materialIsReady(tx, args.courseId, args.materialId))) {
      return "unavailable";
    }
    const [session] = await tx
      .select({ status: schema.readingSessions.status })
      .from(schema.readingSessions)
      .where(eq(schema.readingSessions.id, args.sessionId))
      .limit(1);
    if (session?.status !== "active") return "stale";

    // A timed-out client may retry while the first request is still running.
    // Only the first transaction may consume this question and append a next turn.
    const updated = await tx
      .update(schema.readingTurns)
      .set({
        answer: args.answer,
        interpretation: args.interpretation,
        verdict: args.verdict,
        gap: args.gap,
        position: args.position,
        basis: args.basis,
        tension: args.tension,
        pressure: args.pressure,
        citedPages: args.citedPages,
        completedAt: new Date(),
      })
      .where(
        and(
          eq(schema.readingTurns.id, args.turnId),
          eq(schema.readingTurns.sessionId, args.sessionId),
          isNull(schema.readingTurns.answer),
        ),
      )
      .returning({ id: schema.readingTurns.id });
    if (updated.length === 0) return "stale";

    if (args.markPasted) {
      await tx
        .update(schema.readingSessions)
        .set({ pasted: true })
        .where(eq(schema.readingSessions.id, args.sessionId));
    }

    if (args.nextTurn) {
      await tx.insert(schema.readingTurns).values({
        sessionId: args.sessionId,
        turnNum: args.nextTurn.turnNum,
        questionId: args.nextTurn.questionId,
        move: args.nextTurn.move as "open",
        prompt: args.nextTurn.prompt,
      });
    }

    await tx
      .update(schema.readingSessions)
      .set({ coverage: args.coverage })
      .where(
        and(
          eq(schema.readingSessions.id, args.sessionId),
          eq(schema.readingSessions.courseId, args.courseId),
          eq(schema.readingSessions.materialId, args.materialId),
        ),
      );
    return "committed";
  });
}

export async function finalizeReadingSession(args: {
  sessionId: string;
  report: unknown;
  elapsedSeconds: number;
}): Promise<void> {
  await db
    .update(schema.readingSessions)
    .set({
      status: "completed",
      report: args.report,
      endedAt: new Date(),
      elapsedSeconds: args.elapsedSeconds,
    })
    .where(eq(schema.readingSessions.id, args.sessionId));
}

export async function finalizeReadingSessionIfMaterialReady(args: {
  courseId: string;
  materialId: string;
  sessionId: string;
  report: unknown;
  elapsedSeconds: number;
  expectedTurnCount: number;
  expectedAnsweredCount: number;
}): Promise<"committed" | "stale" | "unavailable"> {
  return db.transaction(async (tx) => {
    await lockCourse(tx, args.courseId);
    if (!(await materialIsReady(tx, args.courseId, args.materialId))) {
      return "unavailable";
    }
    const currentTurns = await tx
      .select({ answer: schema.readingTurns.answer })
      .from(schema.readingTurns)
      .where(eq(schema.readingTurns.sessionId, args.sessionId));
    if (
      currentTurns.length !== args.expectedTurnCount ||
      currentTurns.filter((turn) => turn.answer !== null).length !==
        args.expectedAnsweredCount
    ) {
      return "stale";
    }
    await tx
      .update(schema.readingSessions)
      .set({
        status: "completed",
        report: args.report,
        endedAt: new Date(),
        elapsedSeconds: args.elapsedSeconds,
      })
      .where(
        and(
          eq(schema.readingSessions.id, args.sessionId),
          eq(schema.readingSessions.courseId, args.courseId),
          eq(schema.readingSessions.materialId, args.materialId),
        ),
      );
    return "committed";
  });
}

export type MaterialProgress = {
  materialId: string;
  status: "completed" | "active";
  answered: number;
};

// One row per material the student has opened, so the picker can show where
// they left off without loading every session's turns.
export async function listProgressForUser(
  courseId: string,
  userId: string,
): Promise<MaterialProgress[]> {
  const rows = await db
    .select({
      materialId: schema.readingSessions.materialId,
      status: schema.readingSessions.status,
      coverage: schema.readingSessions.coverage,
    })
    .from(schema.readingSessions)
    .where(
      and(
        eq(schema.readingSessions.courseId, courseId),
        eq(schema.readingSessions.userId, userId),
      ),
    );

  const best = new Map<string, MaterialProgress>();
  for (const r of rows) {
    const answered = Object.values(parseCoverage(r.coverage)).filter(
      (c) => c.done,
    ).length;
    const entry: MaterialProgress = {
      materialId: r.materialId,
      status: r.status === "completed" ? "completed" : "active",
      answered,
    };
    const existing = best.get(r.materialId);
    if (!existing || entry.answered > existing.answered) {
      best.set(r.materialId, entry);
    }
  }
  return [...best.values()];
}

// The shell needs to know whether this user is in a reading-mode course so the
// mode switch can say "Reading" instead of "Guided". One indexed lookup on
// every app page load, so it stays a single joined query.
export async function findReadingCourseForUser(
  userId: string,
): Promise<{ id: string; title: string } | null> {
  const rows = await db
    .select({
      id: schema.courses.id,
      title: schema.courses.title,
      reading: schema.courses.reading,
    })
    .from(schema.courseMembers)
    .innerJoin(
      schema.courses,
      eq(schema.courses.id, schema.courseMembers.courseId),
    )
    .where(
      and(
        eq(schema.courseMembers.userId, userId),
        eq(schema.courses.status, "active"),
        sql<boolean>`${schema.courses.reading} @> ${JSON.stringify({ enabled: true })}::jsonb`,
      ),
    )
    .orderBy(desc(schema.courses.updatedAt))
    .limit(20);

  for (const r of rows) {
    if (parseReadingConfig(r.reading).enabled) {
      return { id: r.id, title: r.title };
    }
  }
  return null;
}

export type StudentCoverage = {
  sessionId: string;
  materialId: string;
  // Attempts group by user, not by name: names are not unique and a student
  // can have several sessions on one text after reading it again.
  userId: string;
  studentName: string;
  studentEmail: string;
  status: string;
  pasted: boolean;
  startedAt: string;
  entries: CoverageEntry[];
};

// What the instructor sees. Deliberately split by mode downstream: a
// comprehension facet reports whether the reading was accurate, a judgment
// facet reports what position was taken and how it moved under pressure.
export async function listCourseCoverage(
  courseId: string,
): Promise<StudentCoverage[]> {
  const rows = await db
    .select({
      sessionId: schema.readingSessions.id,
      materialId: schema.readingSessions.materialId,
      userId: schema.readingSessions.userId,
      status: schema.readingSessions.status,
      pasted: schema.readingSessions.pasted,
      coverage: schema.readingSessions.coverage,
      startedAt: schema.readingSessions.startedAt,
      displayName: schema.users.displayName,
      email: schema.users.email,
    })
    .from(schema.readingSessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.readingSessions.userId))
    .where(eq(schema.readingSessions.courseId, courseId))
    .orderBy(desc(schema.readingSessions.startedAt))
    .limit(300);

  return rows.map((r) => ({
    sessionId: r.sessionId,
    materialId: r.materialId,
    userId: r.userId,
    studentName: r.displayName ?? r.email.split("@")[0],
    studentEmail: r.email,
    status: r.status,
    pasted: r.pasted,
    startedAt: r.startedAt.toISOString(),
    entries: Object.values(parseCoverage(r.coverage)),
  }));
}

// One query for the whole course rather than one per material. The pool is
// three connections wide and the course page already fans out for roster,
// materials, and stats; adding an N-way fan-out on top of that wedges the
// Supavisor pooler (porsager/postgres#970), which is the same lesson
// adminUsageSnapshot records.
export async function listQuestionsForCourse(courseId: string) {
  const rows = await db
    .select({
      id: schema.readingQuestions.id,
      materialId: schema.readingQuestions.materialId,
      facet: schema.readingQuestions.facet,
      mode: schema.readingQuestions.mode,
      tier: schema.readingQuestions.tier,
      ordinal: schema.readingQuestions.ordinal,
      prompt: schema.readingQuestions.prompt,
      origin: schema.readingQuestions.origin,
      enabled: schema.readingQuestions.enabled,
      hasAnchors: sql<boolean>`${schema.readingQuestions.anchors} is not null`,
    })
    .from(schema.readingQuestions)
    .where(eq(schema.readingQuestions.courseId, courseId))
    .orderBy(asc(schema.readingQuestions.ordinal));

  const byMaterial = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byMaterial.get(r.materialId);
    if (list) list.push(r);
    else byMaterial.set(r.materialId, [r]);
  }
  return byMaterial;
}

// The most recent session for this student and text, whatever its status.
// The picker's "Review" needs the finished one; asking only for an active
// session made review silently start a fresh attempt and wipe the record from
// view.
export async function getLatestReadingSession(
  materialId: string,
  userId: string,
): Promise<ReadingSessionRow | null> {
  const [row] = await db
    .select()
    .from(schema.readingSessions)
    .where(
      and(
        eq(schema.readingSessions.userId, userId),
        eq(schema.readingSessions.materialId, materialId),
      ),
    )
    .orderBy(desc(schema.readingSessions.startedAt))
    .limit(1);
  return row ?? null;
}

export async function startReadingSession(
  courseId: string,
  materialId: string,
  userId: string,
): Promise<string> {
  const [created] = await db
    .insert(schema.readingSessions)
    .values({ userId, courseId, materialId, coverage: {} })
    .returning({ id: schema.readingSessions.id });
  return created.id;
}

export type ReadingPortfolioEntry = {
  sessionId: string;
  courseId: string;
  courseTitle: string;
  materialId: string;
  fileName: string;
  endedAt: string | null;
  pasted: boolean;
  covered: number;
  positions: number;
  report: unknown;
  reviewable: boolean;
};

export async function listReadingPortfolio(
  userId: string,
): Promise<ReadingPortfolioEntry[]> {
  const rows = await db
    .select({
      sessionId: schema.readingSessions.id,
      courseId: schema.readingSessions.courseId,
      courseTitle: schema.courses.title,
      materialId: schema.readingSessions.materialId,
      fileName: schema.courseMaterials.fileName,
      endedAt: schema.readingSessions.endedAt,
      pasted: schema.readingSessions.pasted,
      coverage: schema.readingSessions.coverage,
      report: schema.readingSessions.report,
      courseOwnerId: schema.courses.ownerId,
      courseStatus: schema.courses.status,
      memberRole: schema.courseMembers.role,
      materialKind: schema.courseMaterials.kind,
    })
    .from(schema.readingSessions)
    .innerJoin(
      schema.courseMaterials,
      eq(schema.courseMaterials.id, schema.readingSessions.materialId),
    )
    .innerJoin(
      schema.courses,
      eq(schema.courses.id, schema.readingSessions.courseId),
    )
    .leftJoin(
      schema.courseMembers,
      and(
        eq(schema.courseMembers.courseId, schema.readingSessions.courseId),
        eq(schema.courseMembers.userId, userId),
      ),
    )
    .where(
      and(
        eq(schema.readingSessions.userId, userId),
        eq(schema.readingSessions.status, "completed"),
      ),
    )
    .orderBy(desc(schema.readingSessions.endedAt))
    .limit(60);

  return rows.map((r) => {
    const entries = Object.values(parseCoverage(r.coverage));
    return {
      sessionId: r.sessionId,
      courseId: r.courseId,
      courseTitle: r.courseTitle,
      materialId: r.materialId,
      fileName: r.fileName,
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
      pasted: r.pasted,
      // Answered, not merely closed. The tutor marks a question done when its
      // follow-ups run out, so counting `done` credited a student for
      // questions they answered "idk" to. "help" is a retired verdict that
      // older sessions still carry.
      covered: entries.filter(
        (c) => c.done && c.verdict !== "no-attempt" && c.verdict !== "help",
      ).length,
      positions: entries.filter(
        (c) => c.mode === "judgment" && c.done && !isBlankAnswer(c.position),
      ).length,
      report: r.report,
      reviewable:
        r.materialKind === "reading" &&
        (r.courseOwnerId === userId ||
          (r.memberRole !== null &&
            (r.courseStatus === "active" || r.memberRole === "instructor"))),
    };
  });
}

export type TurnDetail = {
  turnNum: number;
  move: string;
  prompt: string;
  answer: string | null;
  interpretation: string | null;
  gap: string | null;
  verdict: string | null;
  tension: string | null;
  citedPages: number[];
};

export type QuestionDetail = {
  questionId: string;
  facet: string;
  mode: "comprehension" | "judgment";
  question: string;
  turns: TurnDetail[];
  verdict: string | null;
  gap: string | null;
  position: string | null;
  basis: string | null;
  pressure: string | null;
};

// Loaded only when an instructor opens a student, not for every student on
// page load. Transcripts are the heavy part and the pool is three wide.
export async function getSessionDetail(
  sessionId: string,
): Promise<{ session: ReadingSessionRow; questions: QuestionDetail[] } | null> {
  const session = await getReadingSession(sessionId);
  if (!session) return null;

  const [turns, questions] = await Promise.all([
    listTurns(sessionId),
    listQuestions(session.materialId),
  ]);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const coverage = parseCoverage(session.coverage);

  const grouped = new Map<string, TurnDetail[]>();
  for (const t of turns) {
    if (!t.questionId) continue;
    const list = grouped.get(t.questionId) ?? [];
    list.push({
      turnNum: t.turnNum,
      move: t.move,
      prompt: t.prompt,
      answer: t.answer,
      interpretation: t.interpretation,
      gap: t.gap,
      verdict: t.verdict,
      tension: t.tension,
      citedPages: Array.isArray(t.citedPages) ? (t.citedPages as number[]) : [],
    });
    grouped.set(t.questionId, list);
  }

  const detail: QuestionDetail[] = [];
  for (const [questionId, list] of grouped) {
    const q = byId.get(questionId);
    const c = coverage[questionId];
    detail.push({
      questionId,
      facet: q?.facet ?? c?.facet ?? "unknown",
      mode: (q?.mode ?? c?.mode ?? "comprehension") as
        | "comprehension"
        | "judgment",
      question: q?.prompt ?? list[0]?.prompt ?? "",
      turns: list.sort((a, b) => a.turnNum - b.turnNum),
      verdict: c?.verdict ?? null,
      // The single most useful field for an instructor, and the one the
      // summary view was throwing away: what was missing from the answer.
      gap: [...list].reverse().find((t) => t.gap !== null)?.gap ?? null,
      position: c?.position ?? null,
      basis: c?.basis ?? null,
      pressure: c?.pressure ?? null,
    });
  }
  detail.sort(
    (a, b) => (a.turns[0]?.turnNum ?? 0) - (b.turns[0]?.turnNum ?? 0),
  );
  return { session, questions: detail };
}

// Reading mode asks students to point at passages, so a paste is usually the
// student quoting the document rather than a sign the thinking came from
// somewhere else.
//
// The test is whether the answer contains ANY verbatim run from the document,
// not whether it is mostly document text. Requiring a majority punished the
// best answers: quote a passage, then argue about it, and most of what you
// wrote is correctly your own, which read as suspicious.
const QUOTE_WINDOW = 40;

export function containsDocumentQuote(
  answer: string,
  pages: string[],
): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, " ").trim();
  const body = norm(answer);
  if (body.length < QUOTE_WINDOW) return false;

  const doc = norm(pages.join(" "));
  if (doc.length === 0) return false;

  // Step by a third of the window so a quote is not missed for sitting across
  // a window boundary.
  const step = Math.max(1, Math.floor(QUOTE_WINDOW / 3));
  for (let i = 0; i + QUOTE_WINDOW <= body.length; i += step) {
    if (doc.includes(body.slice(i, i + QUOTE_WINDOW))) return true;
  }
  return false;
}
