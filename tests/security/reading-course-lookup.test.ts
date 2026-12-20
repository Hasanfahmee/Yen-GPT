import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, fixture, id, loadServer } from "./harness";

type Reading = typeof import("../../src/lib/server/reading");
type Courses = typeof import("../../src/lib/server/courses");

test("reading navigation finds an older enabled course behind 20 newer memberships", async (t) => {
  const { pg, mocks } = await fixture();
  t.after(() => pg.close());

  const olderReadingId = id(400);
  const addCourse = async (
    number: number,
    title: string,
    reading: object,
    updatedAt: string,
  ) => {
    const courseId = id(number);
    await pg.query(
      `insert into courses (id, owner_id, title, join_code, reading, updated_at)
       values ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        courseId,
        bob,
        title,
        `join-${number}`,
        JSON.stringify(reading),
        updatedAt,
      ],
    );
    await pg.query(
      `insert into course_members (course_id, user_id) values ($1, $2)`,
      [courseId, bob],
    );
  };

  await addCourse(400, "Older reading", { enabled: true }, "2025-01-01");
  for (let n = 401; n <= 422; n++) {
    await addCourse(
      n,
      `Newer non-reading ${n}`,
      { enabled: false },
      "2026-01-01",
    );
  }
  // This row passes the JSON predicate but fails the full configuration
  // parser, so the lookup must keep checking the next candidate.
  await addCourse(
    423,
    "Invalid reading config",
    { enabled: true, probeBudget: 999 },
    "2026-02-01",
  );

  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const listed = await courses.listCoursesForUser(bob);
  assert.equal(
    listed.find((course) => course.id === olderReadingId)?.readingEnabled,
    true,
  );
  assert.equal(
    listed.find((course) => course.id === id(401))?.readingEnabled,
    false,
  );
  assert.equal(
    listed.find((course) => course.id === id(423))?.readingEnabled,
    false,
  );
  mocks["@/lib/server/courses"] = {
    parseReadingConfig: courses.parseReadingConfig,
  };
  mocks["@/lib/reading"] = {
    FACETS: {},
    facetsFor: () => [],
    isBlankAnswer: () => false,
    isFacetKey: () => false,
    selectFacetsForCount: () => [],
  };
  mocks["@/lib/server/ai/reading"] = {
    FACET_BATCH: 3,
    generateBrief: async () => {
      throw new Error("unused");
    },
    generateQuestionSet: async () => {
      throw new Error("unused");
    },
  };
  mocks["@/lib/server/usage"] = {
    cancelUsage: async () => {},
    isUsageBudgetExceeded: () => false,
  };
  const reading = loadServer<Reading>("src/lib/server/reading.ts", mocks);

  assert.deepEqual(await reading.findReadingCourseForUser(bob), {
    id: olderReadingId,
    title: "Older reading",
  });
});
