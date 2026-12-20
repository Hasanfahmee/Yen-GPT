import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";

import * as schema from "../../src/lib/db/schema";
import { alice, bob, fixture, id, loadServer } from "./harness";

type Courses = typeof import("../../src/lib/server/courses");

async function quotaFixture() {
  const setup = await fixture();
  await setup.pg.exec(`
    alter table courses alter column id set default gen_random_uuid();
    create table instructor_grants (
      id uuid primary key default gen_random_uuid(),
      email text not null unique,
      course_limit smallint not null default 1,
      granted_by uuid references users(id),
      note text,
      revoked_at timestamptz,
      created_at timestamptz not null default now()
    );
  `);
  return setup;
}

async function grant(
  pg: Awaited<ReturnType<typeof fixture>>["pg"],
  email: string,
  limit: number,
) {
  await pg.query(
    "insert into instructor_grants(email, course_limit) values ($1, $2)",
    [email, limit],
  );
}

test("creation is serialized per owner and cannot oversubscribe a grant", async (t) => {
  const { pg, db, mocks } = await quotaFixture();
  t.after(() => pg.close());
  await grant(pg, "alice@example.test", 1);
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);

  const results = await Promise.all(
    ["First course", "Second course"].map((title) =>
      courses.createCourse(
        { id: alice, email: "alice@example.test" },
        { title, description: "", subjectSlug: "other" },
      ),
    ),
  );

  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.equal(
    results.filter((result) => !result.ok && result.error === "limit_reached")
      .length,
    1,
  );
  const active = await db
    .select()
    .from(schema.courses)
    .where(eq(schema.courses.ownerId, alice));
  assert.equal(active.filter((course) => course.status === "active").length, 1);
});

test("archiving frees a slot and reactivation reacquires it without counting active saves twice", async (t) => {
  const { pg, mocks } = await quotaFixture();
  t.after(() => pg.close());
  await grant(pg, "alice@example.test", 1);
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const user = { id: alice, email: "alice@example.test" };

  const first = await courses.createCourse(user, {
    title: "First course",
    description: "",
    subjectSlug: "other",
  });
  assert(first.ok);
  assert.deepEqual(await courses.setCourseStatus(first.id, "archived"), {
    ok: true,
  });
  const second = await courses.createCourse(user, {
    title: "Second course",
    description: "",
    subjectSlug: "other",
  });
  assert(second.ok);

  assert.deepEqual(await courses.setCourseStatus(first.id, "active"), {
    ok: false,
    error: "limit_reached",
  });
  assert.deepEqual(await courses.setCourseStatus(second.id, "active"), {
    ok: true,
  });
  assert.deepEqual(await courses.setCourseStatus(second.id, "archived"), {
    ok: true,
  });
  assert.deepEqual(await courses.setCourseStatus(first.id, "active"), {
    ok: true,
  });
});

test("archived ownership transfers do not move active-course allowance", async (t) => {
  const { pg, db, mocks } = await quotaFixture();
  t.after(() => pg.close());
  await grant(pg, "alice@example.test", 1);
  await grant(pg, "bob@example.test", 2);
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const courseId = id(110);
  await db.insert(schema.courses).values({
    id: courseId,
    ownerId: bob,
    title: "Archived course",
    joinCode: "archived-code",
    status: "archived",
  });
  const [member] = await db
    .insert(schema.courseMembers)
    .values({ courseId, userId: alice, role: "instructor" })
    .returning();

  const result = await courses.transferOwnership(courseId, member.id, bob);
  assert.equal(result.ok, true);
  const grants = await db
    .select({
      email: schema.instructorGrants.email,
      limit: schema.instructorGrants.courseLimit,
    })
    .from(schema.instructorGrants)
    .orderBy(schema.instructorGrants.email);
  assert.deepEqual(
    grants.map((row) => [row.email, row.limit]),
    [
      ["alice@example.test", 1],
      ["bob@example.test", 2],
    ],
  );
});

test("active ownership transfers move one active-course allowance", async (t) => {
  const { pg, db, mocks } = await quotaFixture();
  t.after(() => pg.close());
  await grant(pg, "alice@example.test", 1);
  await grant(pg, "bob@example.test", 2);
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const courseId = id(111);
  await db.insert(schema.courses).values({
    id: courseId,
    ownerId: bob,
    title: "Active course",
    joinCode: "active-code",
  });
  const [member] = await db
    .insert(schema.courseMembers)
    .values({ courseId, userId: alice, role: "instructor" })
    .returning();

  const result = await courses.transferOwnership(courseId, member.id, bob);
  assert.equal(result.ok, true);
  const grants = await db
    .select({
      email: schema.instructorGrants.email,
      limit: schema.instructorGrants.courseLimit,
    })
    .from(schema.instructorGrants)
    .orderBy(schema.instructorGrants.email);
  assert.deepEqual(
    grants.map((row) => [row.email, row.limit]),
    [
      ["alice@example.test", 2],
      ["bob@example.test", 1],
    ],
  );
});
