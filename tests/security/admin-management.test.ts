import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";
import { alice, bob, courseId, fixture, id, loadServer } from "./harness";

async function managementFixture() {
  const ctx = await fixture();
  await ctx.pg.exec(`
    create table instructor_grants (id uuid primary key, email text not null, course_limit smallint not null,
      granted_by uuid, note text, revoked_at timestamptz, created_at timestamptz not null);
    create table course_materials (id uuid primary key, course_id uuid not null, size_bytes integer not null);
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
  const admin = loadServer<typeof import("../../src/lib/server/admin")>(
    "src/lib/server/admin.ts",
    {
      ...ctx.mocks,
      "@/lib/db": { db, schema },
      "@/lib/db/admin-analytics": {
        executeAdminAnalytics: () => {
          throw new Error("Management must not load analytics");
        },
      },
    },
  );
  return { ...ctx, queries, admin };
}

test("admin grants use one read with case-insensitive accounts, missing accounts and active-only course counts", async (t) => {
  const ctx = await managementFixture();
  t.after(() => ctx.pg.close());
  assert.deepEqual(await ctx.admin.listGrants(), []);
  assert.equal(ctx.queries.length, 1);
  await ctx.pg.query("update users set email='BOB@Example.Test' where id=$1", [
    bob,
  ]);
  await ctx.pg.query(
    `insert into courses(id,owner_id,title,join_code,status) values
    ($1,$3,'Second','second','active'),($2,$3,'Archived','archived','archived')`,
    [id(101), id(102), bob],
  );
  await ctx.pg.query(
    `insert into instructor_grants(id,email,course_limit,note,revoked_at,created_at) values
    ($1,'bob@example.test',4,'Former grant','2026-01-02T00:00:00Z','2026-01-03T00:00:00Z'),
    ($2,'missing@example.test',2,null,null,'2026-01-02T00:00:00Z'),
    ($3,'ALICE@example.test',1,null,null,'2026-01-01T00:00:00Z')`,
    [id(201), id(202), id(203)],
  );
  ctx.queries.length = 0;
  const rows = await ctx.admin.listGrants();
  assert.equal(
    ctx.queries.length,
    1,
    "populated grant list is one database round trip",
  );
  assert.match(
    ctx.queries[0],
    /^select\b/i,
    "covered by existing SELECT watchdog",
  );
  assert.deepEqual(rows, [
    {
      id: id(201),
      email: "bob@example.test",
      courseLimit: 4,
      note: "Former grant",
      revoked: true,
      hasAccount: true,
      activeCourses: 2,
      createdAt: "2026-01-03T00:00:00.000Z",
    },
    {
      id: id(202),
      email: "missing@example.test",
      courseLimit: 2,
      note: null,
      revoked: false,
      hasAccount: false,
      activeCourses: 0,
      createdAt: "2026-01-02T00:00:00.000Z",
    },
    {
      id: id(203),
      email: "ALICE@example.test",
      courseLimit: 1,
      note: null,
      revoked: false,
      hasAccount: true,
      activeCourses: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
});

test("admin courses use one read, preserve newest 200 and avoid membership/material multiplication", async (t) => {
  const ctx = await managementFixture();
  t.after(() => ctx.pg.close());
  await ctx.pg.query(
    "update courses set created_at='2030-01-01T00:00:00Z', status='archived' where id=$1",
    [courseId],
  );
  await ctx.pg.query(
    `insert into courses(id,owner_id,title,join_code,created_at)
    select (e->>'id')::uuid,$1,e->>'title',e->>'id', '2029-01-01T00:00:00Z'::timestamptz + (e->>'offset')::int * interval '1 day'
    from jsonb_array_elements($2::jsonb) e`,
    [
      bob,
      JSON.stringify(
        Array.from({ length: 201 }, (_, i) => ({
          id: id(5000 + i),
          title: `Course ${i}`,
          offset: i,
        })),
      ),
    ],
  );
  await ctx.pg.query(
    "insert into course_members(course_id,user_id,role) values($1,$2,'student'),($1,$3,'instructor')",
    [courseId, alice, bob],
  );
  await ctx.pg.query(
    "insert into course_materials values($1,$4,100),($2,$4,200),($3,$4,300)",
    [id(301), id(302), id(303), courseId],
  );
  ctx.queries.length = 0;
  const rows = await ctx.admin.listAllCoursesForAdmin();
  assert.equal(
    ctx.queries.length,
    1,
    "populated course list is one database round trip",
  );
  assert.match(ctx.queries[0], /^select\b/i);
  assert.equal(rows.length, 200);
  assert.deepEqual(rows[0], {
    id: courseId,
    title: "Course",
    status: "archived",
    ownerEmail: "bob@example.test",
    memberCount: 2,
    materialCount: 3,
    materialBytes: 600,
    createdAt: "2030-01-01T00:00:00.000Z",
  });
  assert.equal(rows[1].id, id(5200));
  assert.equal(rows.at(-1)?.id, id(5002));
  assert(
    rows
      .slice(1)
      .every(
        (row) =>
          row.memberCount === 0 &&
          row.materialCount === 0 &&
          row.materialBytes === 0,
      ),
  );
  assert(!rows.some((row) => row.id === id(5000) || row.id === id(5001)));
  await ctx.pg.exec("truncate courses cascade");
  ctx.queries.length = 0;
  assert.deepEqual(await ctx.admin.listAllCoursesForAdmin(), []);
  assert.equal(ctx.queries.length, 1);
});
