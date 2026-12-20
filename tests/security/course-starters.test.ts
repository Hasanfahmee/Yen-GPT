import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import * as schema from "../../src/lib/db/schema";
import { bob, id, loadServer } from "./harness";

type CourseChat = typeof import("../../src/lib/server/course-chat");
type CourseMaterials = typeof import("../../src/lib/server/course-materials");

const courseId = id(200);
const foreignCourseId = id(201);

async function setup(
  generateText: (args: unknown) => Promise<{
    text: string;
    usage: { inputTokens: number; outputTokens: number };
  }>,
) {
  const pg = new PGlite();
  await pg.exec(`
    create table courses (
      id uuid primary key,
      status text not null default 'active',
      starters jsonb,
      material_revision integer not null default 0,
      updated_at timestamptz not null default now()
    );
    create table course_materials (
      id uuid primary key,
      course_id uuid not null references courses(id),
      upload_state text not null default 'committed',
      status text not null,
      kind text not null,
      error text
    );
    create table course_chunks (
      id uuid primary key,
      material_id uuid not null references course_materials(id),
      course_id uuid not null references courses(id),
      idx integer not null,
      content text not null
    );
    insert into courses (id)
      values ('${courseId}'), ('${foreignCourseId}');
  `);
  const db = drizzle(pg, { schema });
  const mocks: Record<string, unknown> = {
    "@/lib/db": { db, schema },
    "@/lib/server/ai/prompts": { renderPrompt: () => "" },
    "@/lib/server/ai/provider": {
      CHAT_MODEL: "chat-test",
      THINKING: { minimal: {} },
      getModel: () => ({}),
    },
    "@/lib/server/audit": { errorName: () => "Error", logEvent: () => {} },
    "@/lib/server/courses": {
      getCourseAccess: async () => null,
      parseGuidance: () => ({}),
    },
    "@/lib/server/rag": {
      EMBEDDING_MODEL: "embed-test",
      buildSources: () => [],
      formatContextBlock: () => "",
      retrieveCourseChunks: async () => [],
    },
    "@/lib/server/usage": {
      beginUsage: async () => id(299),
      deleteUsage: async () => {},
      finishUsage: async () => {},
    },
    "@/lib/supabase/admin": {
      getAdminClient: () => {
        throw new Error("Storage must not be used by these tests");
      },
    },
    ai: { generateText },
  };
  return {
    pg,
    chat: loadServer<CourseChat>("src/lib/server/course-chat.ts", mocks),
    materials: loadServer<CourseMaterials>(
      "src/lib/server/course-materials.ts",
      mocks,
    ),
  };
}

test("starter refresh reads only committed ready reference chunks in the course", async (t) => {
  let prompt = "";
  const ctx = await setup(async (args) => {
    prompt = JSON.stringify(args);
    return {
      text: '["One?","Two?","Three?"]',
      usage: { inputTokens: 1, outputTokens: 1 },
    };
  });
  t.after(() => ctx.pg.close());

  const eligible = id(210);
  const archived = id(211);
  const reading = id(212);
  const reserved = id(213);
  const foreignMaterial = id(214);
  await ctx.pg.exec(`
    insert into course_materials (id, course_id, status, kind) values
      ('${eligible}', '${courseId}', 'ready', 'reference'),
      ('${archived}', '${courseId}', 'archived', 'reference'),
      ('${reading}', '${courseId}', 'ready', 'reading'),
      ('${reserved}', '${courseId}', 'ready', 'reference'),
      ('${foreignMaterial}', '${foreignCourseId}', 'ready', 'reference');
    update course_materials set upload_state='reserved' where id='${reserved}';
    insert into course_chunks (id, material_id, course_id, idx, content) values
      ('${id(220)}', '${eligible}', '${courseId}', 0, 'ELIGIBLE_SENTINEL'),
      ('${id(221)}', '${archived}', '${courseId}', 0, 'ARCHIVED_SENTINEL'),
      ('${id(222)}', '${reading}', '${courseId}', 0, 'READING_SENTINEL'),
      ('${id(223)}', '${reserved}', '${courseId}', 0, 'RESERVED_SENTINEL'),
      ('${id(224)}', '${foreignMaterial}', '${courseId}', 0, 'FOREIGN_MATERIAL_SENTINEL'),
      ('${id(225)}', '${eligible}', '${foreignCourseId}', 0, 'FOREIGN_CHUNK_SENTINEL');
  `);

  await ctx.chat.refreshCourseStarters(
    { id: courseId, title: "Course" } as never,
    bob,
  );

  assert.match(prompt, /ELIGIBLE_SENTINEL/);
  for (const excluded of [
    "ARCHIVED_SENTINEL",
    "READING_SENTINEL",
    "RESERVED_SENTINEL",
    "FOREIGN_MATERIAL_SENTINEL",
    "FOREIGN_CHUNK_SENTINEL",
  ]) {
    assert.doesNotMatch(prompt, new RegExp(excluded));
  }
  const stored = await ctx.pg.query<{ starters: string[] }>(
    "select starters from courses where id=$1",
    [courseId],
  );
  assert.deepEqual(stored.rows[0]?.starters, ["One?", "Two?", "Three?"]);
  const revision = await ctx.pg.query<{ material_revision: number }>(
    "select material_revision from courses where id=$1",
    [courseId],
  );
  assert.equal(revision.rows[0]?.material_revision, 0);
});

test("archive invalidation wins a race with an in-flight starter refresh", async (t) => {
  const hooks = { archive: async (): Promise<void> => {} };
  const ctx = await setup(async () => {
    await hooks.archive();
    return {
      text: '["STALE_ONE","STALE_TWO","STALE_THREE"]',
      usage: { inputTokens: 1, outputTokens: 1 },
    };
  });
  t.after(() => ctx.pg.close());

  const materialId = id(230);
  await ctx.pg.exec(`
    update courses set starters='["old"]' where id='${courseId}';
    insert into course_materials (id, course_id, status, kind)
      values ('${materialId}', '${courseId}', 'ready', 'reference');
    insert into course_chunks (id, material_id, course_id, idx, content)
      values ('${id(231)}', '${materialId}', '${courseId}', 0, 'SOURCE_SENTINEL');
  `);
  hooks.archive = async () => {
    assert.equal(
      await ctx.materials.setMaterialArchived(courseId, materialId, true),
      true,
    );
  };

  await ctx.chat.refreshCourseStarters(
    { id: courseId, title: "Course" } as never,
    bob,
  );

  let stored = await ctx.pg.query<{
    starters: string[] | null;
    status: string;
    material_revision: number;
  }>(
    `select c.starters, c.material_revision, m.status from courses c
       join course_materials m on m.course_id=c.id where m.id=$1`,
    [materialId],
  );
  assert.deepEqual(stored.rows, [
    { starters: null, status: "archived", material_revision: 1 },
  ]);

  await ctx.pg.query("update courses set starters='[\"stale\"]' where id=$1", [
    courseId,
  ]);
  assert.equal(
    await ctx.materials.setMaterialArchived(courseId, materialId, false),
    true,
  );
  stored = await ctx.pg.query<{
    starters: string[] | null;
    status: string;
    material_revision: number;
  }>(
    `select c.starters, c.material_revision, m.status from courses c
       join course_materials m on m.course_id=c.id where m.id=$1`,
    [materialId],
  );
  assert.deepEqual(stored.rows, [
    { starters: null, status: "ready", material_revision: 2 },
  ]);
});

test("a new reference becoming ready invalidates an older in-flight refresh", async (t) => {
  const hooks = { ready: async (): Promise<void> => {} };
  let transitionResult: "not-called" | "ok" | unknown = "not-called";
  const ctx = await setup(async () => {
    await hooks.ready();
    return {
      text: '["STALE_ONE","STALE_TWO","STALE_THREE"]',
      usage: { inputTokens: 1, outputTokens: 1 },
    };
  });
  t.after(() => ctx.pg.close());

  const oldMaterial = id(240);
  const newMaterial = id(241);
  await ctx.pg.exec(`
    update courses set starters='["old"]' where id='${courseId}';
    insert into course_materials (id, course_id, status, kind) values
      ('${oldMaterial}', '${courseId}', 'ready', 'reference'),
      ('${newMaterial}', '${courseId}', 'processing', 'reference');
    insert into course_chunks (id, material_id, course_id, idx, content) values
      ('${id(242)}', '${oldMaterial}', '${courseId}', 0, 'OLD_SOURCE'),
      ('${id(243)}', '${newMaterial}', '${courseId}', 0, 'NEW_SOURCE');
  `);
  hooks.ready = async () => {
    try {
      await ctx.materials.setMaterialStatus(courseId, newMaterial, "ready");
      transitionResult = "ok";
    } catch (err) {
      transitionResult = err;
      throw err;
    }
  };

  await ctx.chat.refreshCourseStarters(
    { id: courseId, title: "Course" } as never,
    bob,
  );
  assert.equal(transitionResult, "ok");

  const stored = await ctx.pg.query<{
    starters: string[] | null;
    material_revision: number;
    status: string;
  }>(
    `select c.starters, c.material_revision, m.status from courses c
       join course_materials m on m.course_id=c.id where m.id=$1`,
    [newMaterial],
  );
  assert.deepEqual(stored.rows, [
    { starters: null, material_revision: 1, status: "ready" },
  ]);
});
