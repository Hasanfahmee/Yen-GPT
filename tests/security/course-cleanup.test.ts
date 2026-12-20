import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, courseId, fixture, id, loadServer, migration } from "./harness";

type Cleanup = typeof import("../../src/lib/server/course-upload-cleanup");

const materialA = id(30);
const materialB = id(31);

async function setup() {
  const base = await fixture();
  await base.pg.exec(`
    create table course_materials (
      id uuid primary key,
      course_id uuid not null references courses(id) on delete cascade,
      storage_path text not null,
      upload_expires_at timestamptz
    );

  `);

  await base.pg.exec(migration("0019_course_upload_cleanup"));

  const removed: string[][] = [];
  let failRemoval = false;
  base.mocks["@/lib/supabase/admin"] = {
    getAdminClient: () => ({
      storage: {
        from: (bucket: string) => {
          assert.equal(bucket, "course-materials");
          return {
            remove: async (paths: string[]) => {
              removed.push(paths);
              return failRemoval
                ? { data: null, error: { name: "StorageUnavailable" } }
                : { data: [], error: null };
            },
          };
        },
      },
    }),
  };
  const cleanup = loadServer<Cleanup>(
    "src/lib/server/course-upload-cleanup.ts",
    base.mocks,
  );
  return {
    ...base,
    cleanup,
    removed,
    setFailRemoval: (value: boolean) => {
      failRemoval = value;
    },
  };
}

test("course cascade preserves cleanup rows and waits for signed upload expiry", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const now = new Date(Date.now() + 1_000);
  const future = new Date(now.getTime() + 60_000);
  await ctx.pg.query(
    `insert into course_materials
      (id, course_id, storage_path, upload_expires_at)
     values ($1,$3,$4,null), ($2,$3,$5,$6)`,
    [
      materialA,
      materialB,
      courseId,
      `${courseId}/${materialA}.pdf`,
      `${courseId}/${materialB}.txt`,
      future,
    ],
  );

  await ctx.pg.query("delete from courses where id=$1", [courseId]);
  assert.equal(
    (await ctx.pg.query("select id from course_upload_cleanup")).rows.length,
    2,
  );
  assert.equal(
    await ctx.cleanup.drainCourseUploadCleanup({ now, limit: 10 }),
    1,
  );
  assert.deepEqual(ctx.removed, [[`${courseId}/${materialA}.pdf`]]);

  assert.equal(
    await ctx.cleanup.drainCourseUploadCleanup({
      now: new Date(future.getTime() + 1),
      limit: 10,
    }),
    1,
  );
  assert.deepEqual(ctx.removed[1], [`${courseId}/${materialB}.txt`]);
});

test("user cascade cannot erase the durable course cleanup queue", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  await ctx.pg.exec(`
    alter table courses drop constraint courses_owner_id_fkey;
    alter table courses add constraint courses_owner_id_fkey
      foreign key (owner_id) references users(id) on delete cascade;
  `);
  await ctx.pg.query(
    `insert into course_materials
      (id, course_id, storage_path, upload_expires_at)
     values ($1,$2,$3,null)`,
    [materialA, courseId, `${courseId}/${materialA}.md`],
  );

  await ctx.pg.query("delete from users where id=$1", [bob]);
  const rows = await ctx.pg.query<{
    course_id: string;
    material_id: string;
    storage_path: string;
  }>("select course_id,material_id,storage_path from course_upload_cleanup");
  assert.deepEqual(rows.rows, [
    {
      course_id: courseId,
      material_id: materialA,
      storage_path: `${courseId}/${materialA}.md`,
    },
  ]);
});

test("drain validates exact paths, claims concurrently, and retries storage failure safely", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const now = new Date("2026-09-05T00:00:00Z");
  const path = `${courseId}/${materialA}.pdf`;
  await ctx.pg.query(
    `insert into course_upload_cleanup
      (course_id,material_id,storage_path,cleanup_after)
     values ($1,$2,$3,$4), ($1,$2,'danger/other.pdf',$4)`,
    [courseId, materialA, path, now],
  );

  ctx.setFailRemoval(true);
  await assert.rejects(
    () => ctx.cleanup.drainCourseUploadCleanup({ now, limit: 10 }),
    /course_storage_cleanup_failed/,
  );
  assert.deepEqual(ctx.removed, [[path]]);
  const pending = await ctx.pg.query<{ deleted_at: Date | null }>(
    "select deleted_at from course_upload_cleanup where storage_path=$1",
    [path],
  );
  assert.equal(pending.rows[0].deleted_at, null);

  ctx.setFailRemoval(false);
  const retryAt = new Date(now.getTime() + 6 * 60_000);
  const drained = await Promise.all([
    ctx.cleanup.drainCourseUploadCleanup({ now: retryAt, limit: 10 }),
    ctx.cleanup.drainCourseUploadCleanup({ now: retryAt, limit: 10 }),
  ]);
  assert.equal(
    drained.reduce((sum, value) => sum + value, 0),
    1,
  );
  assert.deepEqual(ctx.removed.slice(1), [[path]]);
  const invalid = await ctx.pg.query<{ deleted_at: Date | null }>(
    "select deleted_at from course_upload_cleanup where storage_path='danger/other.pdf'",
  );
  assert(invalid.rows[0].deleted_at);
});
