import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, courseId, fixture, id, loadServer } from "./harness";

type Reading = typeof import("../../src/lib/server/reading");
type QuestionsRoute =
  typeof import("../../src/app/api/course/[id]/material/[materialId]/questions/route");

const materialId = id(40);
const sessionId = id(41);
const questionId = id(42);
const turnId = id(43);

async function setup() {
  const base = await fixture();
  await base.pg.exec(`
    create table course_materials (
      id uuid primary key,
      course_id uuid not null references courses(id) on delete cascade,
      upload_state text not null default 'committed',
      brief jsonb
    );
    create table reading_sessions (
      id uuid primary key,
      user_id uuid not null references users(id),
      course_id uuid not null references courses(id),
      material_id uuid not null references course_materials(id)
    );
    create type reading_origin as enum ('generated', 'instructor');
    create table reading_questions (
      id uuid primary key,
      material_id uuid not null references course_materials(id) on delete cascade,
      origin reading_origin not null default 'generated'
    );
    create table reading_turns (
      id uuid primary key,
      session_id uuid not null references reading_sessions(id) on delete cascade,
      question_id uuid references reading_questions(id) on delete set null
    );
  `);
  base.mocks["@/lib/reading"] = {
    FACETS: {},
    facetsFor: () => [],
    isBlankAnswer: () => false,
    isFacetKey: () => false,
    selectFacetsForCount: () => [],
  };
  base.mocks["@/lib/server/ai/reading"] = {
    FACET_BATCH: 3,
    generateBrief: async () => {
      throw new Error("not used");
    },
    generateQuestionSet: async () => {
      throw new Error("not used");
    },
  };
  base.mocks["@/lib/server/course-materials"] = {
    getMaterial: async () => null,
  };
  base.mocks["@/lib/server/courses"] = {
    parseReadingConfig: () => ({ questionCount: 0 }),
  };
  base.mocks["@/lib/server/usage"] = {
    cancelUsage: async () => {},
    isUsageBudgetExceeded: () => false,
  };
  return {
    ...base,
    reading: loadServer<Reading>("src/lib/server/reading.ts", base.mocks),
  };
}

test("destructive regeneration preserves questions referenced by student work", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  await ctx.pg.query(
    "insert into course_materials (id,course_id,brief) values ($1,$2,$3)",
    [materialId, courseId, { thesis: "original" }],
  );
  await ctx.pg.query(
    "insert into reading_sessions (id,user_id,course_id,material_id) values ($1,$2,$3,$4)",
    [sessionId, bob, courseId, materialId],
  );
  await ctx.pg.query(
    "insert into reading_questions (id,material_id,origin) values ($1,$2,'generated')",
    [questionId, materialId],
  );
  await ctx.pg.query(
    "insert into reading_turns (id,session_id,question_id) values ($1,$2,$3)",
    [turnId, sessionId, questionId],
  );

  assert.equal(
    await ctx.reading.clearGeneratedReadingContentForRegeneration(materialId, {
      resetBrief: true,
    }),
    "in_use",
  );
  const questions = await ctx.pg.query("select id from reading_questions");
  assert.deepEqual(questions.rows, [{ id: questionId }]);
  const turns = await ctx.pg.query<{ question_id: string | null }>(
    "select question_id from reading_turns where id=$1",
    [turnId],
  );
  assert.equal(turns.rows[0].question_id, questionId);
  const material = await ctx.pg.query<{ brief: unknown }>(
    "select brief from course_materials where id=$1",
    [materialId],
  );
  assert.deepEqual(material.rows[0].brief, { thesis: "original" });
});

test("regeneration clears generated content when no reading session exists", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  await ctx.pg.query(
    "insert into course_materials (id,course_id,brief) values ($1,$2,$3)",
    [materialId, courseId, { thesis: "original" }],
  );
  await ctx.pg.query(
    "insert into reading_questions (id,material_id,origin) values ($1,$2,'generated')",
    [questionId, materialId],
  );

  assert.equal(
    await ctx.reading.clearGeneratedReadingContentForRegeneration(materialId, {
      resetBrief: true,
    }),
    "cleared",
  );
  assert.equal(
    (await ctx.pg.query("select id from reading_questions")).rows.length,
    0,
  );
  const material = await ctx.pg.query<{ brief: unknown }>(
    "select brief from course_materials where id=$1",
    [materialId],
  );
  assert.equal(material.rows[0].brief, null);
});

test("the regeneration route releases its AI reservation without calling AI when student work exists", async () => {
  let canceled = 0;
  let released = 0;
  let generated = 0;
  const mocks: Record<string, unknown> = {
    "@/lib/server/api-error": {
      apiError: (status: number, code: string, message: string) =>
        Response.json({ error: { code, message } }, { status }),
    },
    "@/lib/server/audit": { logEvent: () => {} },
    "@/lib/server/course-guard": {
      guardCourse: async () => ({
        ok: true,
        user: { id: bob },
        course: { id: courseId, reading: { enabled: true } },
        role: "instructor",
      }),
    },
    "@/lib/server/course-materials": {
      getMaterial: async () => ({ pageText: ["text"] }),
    },
    "@/lib/server/courses": {
      parseReadingConfig: () => ({ enabled: true }),
    },
    "@/lib/server/reading": {
      claimReadingGeneration: async () => new Date(),
      clearGeneratedReadingContentForRegeneration: async () => "in_use",
      releaseReadingGeneration: async () => {
        released++;
      },
      advanceReadingGeneration: async () => {
        generated++;
        return null;
      },
      countQuestions: async () => 1,
      parsePageText: () => ["text"],
    },
    "@/lib/server/rate-limit": {
      checkCustomLimit: async () => ({ allowed: true }),
    },
    "@/lib/server/usage": {
      beginUsage: async () => id(44),
      cancelUsage: async () => {
        canceled++;
      },
      isUsageBudgetExceeded: () => false,
    },
    "@/lib/server/ai/provider": { CHAT_MODEL: "test-model" },
  };
  const route = loadServer<QuestionsRoute>(
    "src/app/api/course/[id]/material/[materialId]/questions/route.ts",
    mocks,
  );
  const response = await route.POST(
    new Request("https://example.test", {
      method: "POST",
      body: JSON.stringify({ regenerate: true }),
    }) as never,
    { params: Promise.resolve({ id: courseId, materialId }) },
  );

  assert.equal(response.status, 409);
  assert.equal(canceled, 1);
  assert.equal(released, 1);
  assert.equal(generated, 0);
});
