import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import * as schema from "../../src/lib/db/schema";
import { alice, bob, id, loadServer } from "./harness";

type Availability = typeof import("../../src/lib/server/learning-availability");

test("learning availability selects a ready enrolled course and ignores disabled or archived content", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`
    create table courses (id uuid primary key, title text not null,
      reading jsonb, status text not null, updated_at timestamptz not null);
    create table course_members (course_id uuid not null, user_id uuid not null);
    create table course_materials (id uuid primary key, course_id uuid not null,
      kind text not null, upload_state text not null, status text not null);
    create table reading_questions (id uuid primary key, material_id uuid not null,
      enabled boolean not null);
  `);
  const db = drizzle(pg, { schema });
  const { getLearningAvailability } = loadServer<Availability>(
    "src/lib/server/learning-availability.ts",
    {
      react: { cache: (fn: unknown) => fn },
      "@/lib/db": { db, schema },
      "@/lib/server/courses": {
        parseReadingConfig: (raw: unknown) => ({
          enabled:
            typeof raw === "object" &&
            raw !== null &&
            "enabled" in raw &&
            raw.enabled === true,
        }),
      },
    },
  );

  assert.deepEqual(await getLearningAvailability(alice), {
    hasCourses: false,
    readingCourse: null,
    readingReady: false,
    readingCourses: [],
  });

  const newest = id(301);
  const ready = id(302);
  const archived = id(303);
  const otherUser = id(304);
  await pg.exec(`
    insert into courses (id,title,reading,status,updated_at) values
      ('${newest}','Newest','{"enabled":true}','active','2026-01-04'),
      ('${ready}','Ready','{"enabled":true}','active','2026-01-03'),
      ('${archived}','Archived','{"enabled":true}','archived','2026-01-02'),
      ('${otherUser}','Other user','{"enabled":true}','active','2026-01-01');
    insert into course_members (course_id,user_id) values
      ('${newest}','${alice}'), ('${ready}','${alice}'),
      ('${archived}','${alice}'), ('${otherUser}','${bob}');
    insert into course_materials (id,course_id,kind,upload_state,status) values
      ('${id(311)}','${newest}','reading','committed','ready'),
      ('${id(312)}','${ready}','reading','committed','ready'),
      ('${id(313)}','${archived}','reading','committed','ready'),
      ('${id(314)}','${otherUser}','reading','committed','ready'),
      ('${id(315)}','${newest}','reading','reserved','ready'),
      ('${id(316)}','${newest}','reference','committed','ready');
    insert into reading_questions (id,material_id,enabled) values
      ('${id(321)}','${id(311)}',false),
      ('${id(322)}','${id(312)}',true),
      ('${id(323)}','${id(313)}',true),
      ('${id(324)}','${id(314)}',true),
      ('${id(325)}','${id(315)}',true),
      ('${id(326)}','${id(316)}',true);
  `);

  assert.deepEqual(await getLearningAvailability(alice), {
    hasCourses: true,
    readingCourse: { id: ready, title: "Ready" },
    readingReady: true,
    readingCourses: [
      { id: newest, title: "Newest", ready: false },
      { id: ready, title: "Ready", ready: true },
    ],
  });

  await pg.exec(
    `update reading_questions set enabled=false where material_id='${id(312)}';`,
  );
  assert.deepEqual(await getLearningAvailability(alice), {
    hasCourses: true,
    readingCourse: { id: newest, title: "Newest" },
    readingReady: false,
    readingCourses: [
      { id: newest, title: "Newest", ready: false },
      { id: ready, title: "Ready", ready: false },
    ],
  });

  await pg.exec(
    `update courses set reading='{"enabled":"true"}' where id='${newest}';`,
  );
  assert.deepEqual(await getLearningAvailability(alice), {
    hasCourses: true,
    readingCourse: { id: ready, title: "Ready" },
    readingReady: false,
    readingCourses: [{ id: ready, title: "Ready", ready: false }],
  });

  await pg.exec(
    `update courses set reading='{"enabled":false}' where id='${ready}';`,
  );
  assert.deepEqual(await getLearningAvailability(alice), {
    hasCourses: true,
    readingCourse: null,
    readingReady: false,
    readingCourses: [],
  });
});
