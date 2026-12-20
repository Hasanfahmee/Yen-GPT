import assert from "node:assert/strict";
import { test } from "node:test";

import { alice, courseId, fixture, id, loadServer } from "./harness";

type Reading = typeof import("../../src/lib/server/reading");
type Courses = typeof import("../../src/lib/server/courses");

async function setup() {
  const base = await fixture();
  const courses = loadServer<Courses>("src/lib/server/courses.ts", base.mocks);
  Object.assign(base.mocks, {
    "@/lib/server/courses": { parseReadingConfig: courses.parseReadingConfig },
    "@/lib/reading": {
      FACETS: {},
      facetsFor: () => [],
      isBlankAnswer: () => false,
      isFacetKey: () => false,
      selectFacetsForCount: () => [],
    },
    "@/lib/server/ai/reading": { FACET_BATCH: 3 },
    "@/lib/server/usage": {
      cancelUsage: async () => {},
      isUsageBudgetExceeded: () => false,
    },
  });
  await base.pg.exec(`
    create table course_materials (
      id uuid primary key, course_id uuid not null, file_name text not null,
      kind text not null, status text not null
    );
    create table reading_questions (
      id uuid primary key, material_id uuid not null, enabled boolean not null
    );
    create table reading_sessions (
      id uuid primary key, course_id uuid not null, user_id uuid not null,
      material_id uuid not null, status text not null, ended_at timestamptz,
      pasted boolean not null default false, coverage jsonb, report jsonb,
      started_at timestamptz not null default now(), elapsed_seconds integer not null default 0
    );
  `);
  return {
    ...base,
    reading: loadServer<Reading>("src/lib/server/reading.ts", base.mocks),
  };
}

test("student question counts exclude disabled questions without changing instructor counts", async (t) => {
  const { pg, reading } = await setup();
  t.after(() => pg.close());
  await pg.exec(`
    insert into reading_questions values
      ('${id(501)}', '${id(500)}', true),
      ('${id(502)}', '${id(500)}', false),
      ('${id(503)}', '${id(500)}', true),
      ('${id(504)}', '${id(505)}', false);
  `);

  assert.equal(await reading.countQuestions(id(500)), 3);
  assert.equal(await reading.countQuestions(id(500), { enabledOnly: true }), 2);
  assert.equal(await reading.countQuestions(id(505), { enabledOnly: true }), 0);
});

test("completed portfolio reviews preserve records while enforcing current course access", async (t) => {
  const { pg, reading } = await setup();
  t.after(() => pg.close());
  const materialId = id(510);
  await pg.exec(`
    update courses set reading = '{"enabled":true}' where id = '${courseId}';
    insert into course_members (course_id, user_id) values ('${courseId}', '${alice}');
    insert into course_materials values ('${materialId}', '${courseId}', 'Article.pdf', 'reading', 'ready');
    insert into reading_questions values ('${id(511)}', '${materialId}', true);
    insert into reading_sessions (id, course_id, user_id, material_id, status, ended_at)
      values ('${id(512)}', '${courseId}', '${alice}', '${materialId}', 'completed', now());
  `);
  const reviewable = async () =>
    (await reading.listReadingPortfolio(alice))[0]?.reviewable;
  assert.equal(await reviewable(), true);

  await pg.exec("update reading_questions set enabled = false");
  assert.equal(
    await reviewable(),
    true,
    "completed record survives disabled questions",
  );
  await pg.exec("update reading_questions set enabled = true");
  await pg.exec("update courses set reading = '{\"enabled\":false}'");
  assert.equal(
    await reviewable(),
    true,
    "completed record survives Reading being disabled",
  );
  await pg.exec("update courses set reading = '{\"enabled\":true}'");
  await pg.exec("update course_materials set status = 'archived'");
  assert.equal(
    await reviewable(),
    true,
    "completed record survives material archival",
  );
  await pg.exec("update course_materials set status = 'ready'");
  await pg.exec("update courses set status = 'archived'");
  assert.equal(await reviewable(), false, "student course is archived");
  await pg.exec("update courses set status = 'active'");
  await pg.exec("delete from course_members");
  assert.equal(await reviewable(), false, "student no longer has access");
});

test("historical review selects the exact completed attempt and rejects mismatched access context", async (t) => {
  const { pg, reading } = await setup();
  t.after(() => pg.close());
  const materialId = id(530);
  const sessionId = id(531);
  await pg.exec(`insert into reading_sessions (id, course_id, user_id, material_id, status)
    values ('${sessionId}', '${courseId}', '${alice}', '${materialId}', 'completed'),
      ('${id(532)}', '${courseId}', '${alice}', '${materialId}', 'completed'),
      ('${id(533)}', '${courseId}', '${alice}', '${materialId}', 'active')`);
  const args = { sessionId, courseId, materialId, userId: alice };
  assert.equal((await reading.getReadingReviewSession(args))?.id, sessionId);
  for (const mismatch of [
    { userId: id(599) },
    { courseId: id(599) },
    { materialId: id(599) },
    { sessionId: id(533) },
    { sessionId: "invalid" },
  ]) {
    assert.equal(
      await reading.getReadingReviewSession({ ...args, ...mismatch }),
      null,
    );
  }
});
