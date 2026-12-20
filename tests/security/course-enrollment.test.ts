import assert from "node:assert/strict";
import { test } from "node:test";
import { alice, bob, courseId, fixture, loadServer } from "./harness";
import * as schema from "../../src/lib/db/schema";

type Courses = typeof import("../../src/lib/server/courses");

test("removed students cannot reuse consumed or pending invitations; explicit re-invitation works", async (t) => {
  const { pg, db, mocks } = await fixture();
  t.after(() => pg.close());
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const [course] = await db.select().from(schema.courses);
  const user = { id: alice, email: "alice@example.test" };
  assert.equal(await courses.joinCourse(course, user), "not_invited");
  assert.equal(
    (await courses.addInvites(courseId, bob, [user.email])).added,
    1,
  );
  assert.equal(await courses.joinCourse(course, user), "joined");
  assert.equal(await courses.joinCourse(course, user), "already_member");
  const [member] = await db.select().from(schema.courseMembers);
  // Even without the removal helper, an already-consumed invitation cannot be replayed.
  await pg.query("delete from course_members where id=$1", [member.id]);
  assert.equal(await courses.joinCourse(course, user), "not_invited");
  assert.equal(await courses.claimInvitesForEmail(alice, user.email), 0);
  await courses.addInvites(courseId, bob, [user.email]);
  assert.equal(await courses.claimInvitesForEmail(alice, user.email), 1);
  const [restored] = await db.select().from(schema.courseMembers);
  // An outstanding re-invite must also be revoked when the student is removed.
  await courses.addInvites(courseId, bob, [user.email]);
  assert.equal(await courses.removeStudent(courseId, restored.id), true);
  assert.equal(await courses.joinCourse(course, user), "not_invited");
  assert.equal(await courses.claimInvitesForEmail(alice, user.email), 0);
  assert.equal((await db.select().from(schema.courseInvites)).length, 0);
  await courses.addInvites(courseId, bob, [user.email]);
  assert.equal(await courses.joinCourse(course, user), "joined");
});

test("instructor removal revokes invitations and membership guards remain intact", async (t) => {
  const { pg, db, mocks } = await fixture();
  t.after(() => pg.close());
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const [course] = await db.select().from(schema.courses);
  const [instructor, owner] = await db
    .insert(schema.courseMembers)
    .values([
      { courseId, userId: alice, role: "instructor" },
      { courseId, userId: bob, role: "instructor" },
    ])
    .returning();
  await courses.addInvites(courseId, bob, ["alice@example.test"]);
  assert.equal(await courses.removeStudent(courseId, instructor.id), false);
  assert.equal(await courses.removeInstructor(courseId, owner.id, bob), false);
  assert.equal(
    await courses.removeInstructor(courseId, instructor.id, bob),
    true,
  );
  assert.equal(
    await courses.joinCourse(course, {
      id: alice,
      email: "alice@example.test",
    }),
    "not_invited",
  );
});

test("joining rechecks current course status under lock instead of trusting a stale course object", async (t) => {
  const { pg, db, mocks } = await fixture();
  t.after(() => pg.close());
  const courses = loadServer<Courses>("src/lib/server/courses.ts", mocks);
  const [course] = await db.select().from(schema.courses);
  await courses.addInvites(courseId, bob, ["alice@example.test"]);
  await pg.query("update courses set status='archived' where id=$1", [
    courseId,
  ]);
  assert.equal(
    await courses.joinCourse(course, {
      id: alice,
      email: "alice@example.test",
    }),
    "not_invited",
  );
  assert.equal(
    await courses.claimInvitesForEmail(alice, "alice@example.test"),
    0,
  );
});
