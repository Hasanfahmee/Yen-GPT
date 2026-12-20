import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";
import { courseId, fixture, id, loadServer } from "./harness";

test("course lists batch question counts and omit document bodies and assessor anchors", async (t) => {
  const ctx = await fixture();
  t.after(() => ctx.pg.close());
  await ctx.pg.exec(`
    create table course_materials (id uuid primary key, course_id uuid not null,
      file_name text not null, media_type text not null, size_bytes integer not null,
      kind text not null, status text not null, error text, chunk_count integer not null,
      brief jsonb, page_text jsonb, upload_state text not null, created_at timestamptz default now());
    create table reading_questions (id uuid primary key, material_id uuid not null,
      course_id uuid not null, facet text, mode text, tier text, ordinal integer,
      prompt text, origin text, enabled boolean, anchors jsonb);
  `);
  const queries: string[] = [];
  const db = drizzle(ctx.pg, {
    schema,
    logger: {
      logQuery(query) {
        queries.push(query);
      },
    },
  });
  const mocks = {
    ...ctx.mocks,
    "@/lib/db": { db, schema },
    "@/lib/reading": {
      FACETS: {},
      facetsFor: () => [],
      isBlankAnswer: () => false,
      isFacetKey: () => false,
      selectFacetsForCount: () => [],
    },
    "@/lib/server/courses": { parseReadingConfig: () => ({ enabled: true }) },
    "@/lib/server/ai/reading": { FACET_BATCH: 3 },
    "@/lib/server/usage": {
      cancelUsage: async () => {},
      isUsageBudgetExceeded: () => false,
    },
  };
  const reading = loadServer<typeof import("../../src/lib/server/reading")>(
    "src/lib/server/reading.ts",
    mocks,
  );
  const materials = loadServer<
    typeof import("../../src/lib/server/course-materials")
  >("src/lib/server/course-materials.ts", mocks);
  const ids = Array.from({ length: 20 }, (_, i) => id(700 + i));
  for (const [index, materialId] of ids.entries()) {
    await ctx.pg.query(
      `insert into course_materials
      (id,course_id,file_name,media_type,size_bytes,kind,status,chunk_count,brief,page_text,upload_state)
      values ($1,$2,$3,'application/pdf',1024,'reading','ready',1,'{}',$4,'committed')`,
      [
        materialId,
        courseId,
        `Reading ${index}.pdf`,
        JSON.stringify(["x".repeat(100_000)]),
      ],
    );
    await ctx.pg.query(
      `insert into reading_questions
      (id,material_id,course_id,facet,mode,tier,ordinal,prompt,origin,enabled,anchors)
      values ($1,$2,$3,'thesis','comprehension','basic',0,'Question?','generated',$4,$5)`,
      [
        id(800 + index),
        materialId,
        courseId,
        index % 2 === 0,
        JSON.stringify({ private: "y".repeat(10_000) }),
      ],
    );
  }
  queries.length = 0;
  const enabled = await reading.countQuestionsForMaterials(ids, {
    enabledOnly: true,
  });
  assert.equal(queries.length, 1, "20 documents use one grouped count query");
  assert.equal(enabled.size, 10);
  assert.equal(enabled.get(ids[0]), 1);
  assert.equal(enabled.get(ids[1]), undefined);
  assert.equal((await reading.countQuestionsForMaterials(ids)).size, 20);
  queries.length = 0;
  assert.equal((await reading.countQuestionsForMaterials([])).size, 0);
  assert.equal(queries.length, 0, "empty material list does not query");

  const summaries = await materials.listMaterialSummaries(courseId, "reading");
  assert.equal(summaries.length, 20);
  assert.ok(summaries.every((row) => !("pageText" in row)));
  assert.ok(
    JSON.stringify(summaries).length < 10_000,
    "list metadata excludes 2 MB of extracted text",
  );
  const questions = await reading.listQuestionsForCourse(courseId);
  assert.equal(questions.size, 20);
  assert.equal(questions.get(ids[0])?.[0].hasAnchors, true);
  assert.ok([...questions.values()].flat().every((row) => !("anchors" in row)));
  assert.ok(
    JSON.stringify([...questions]).length < 15_000,
    "question metadata excludes 200 KB of anchors",
  );

  await ctx.pg.query(
    "update course_materials set upload_state='reserved' where id=$1",
    [ids[0]],
  );
  assert.equal((await materials.listMaterialSummaries(courseId)).length, 19);
  assert.equal((await materials.listMaterialSummaries(id(999))).length, 0);
  assert.equal((await reading.listQuestionsForCourse(id(999))).size, 0);
});
