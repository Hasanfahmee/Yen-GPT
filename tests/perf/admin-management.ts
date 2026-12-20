/** Isolated local database measurement; no network or application credentials. */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";
import { loadServer } from "../security/harness";

async function main() {
  const pg = new PGlite();
  try {
    await pg.exec(`
      create table users(id uuid primary key,email text not null);
      create table instructor_grants(id uuid primary key,email text not null,course_limit smallint,note text,revoked_at timestamptz,created_at timestamptz,granted_by uuid);
      create unique index instructor_grants_email_idx on instructor_grants(email);
      create table courses(id uuid primary key,owner_id uuid,title text,status text,created_at timestamptz);
      create index courses_owner_idx on courses(owner_id);
      create table course_members(id uuid primary key,course_id uuid,user_id uuid);
      create unique index course_members_unique_idx on course_members(course_id,user_id);
      create index course_members_user_idx on course_members(user_id);
      create table course_materials(id uuid primary key,course_id uuid,size_bytes integer);
      create index course_materials_course_idx on course_materials(course_id);
      insert into users select md5(g::text)::uuid, 'person'||g||'@example.test' from generate_series(1,5000) g;
      insert into instructor_grants select md5(g::text)::uuid, 'person'||(g*19)||'@example.test', 5, null,
        case when g%5=0 then '2026-01-01'::timestamptz else null end, '2026-01-01'::timestamptz + g * interval '1 minute', null from generate_series(1,200) g;
      insert into courses select md5(g::text)::uuid,md5((1+g%5000)::text)::uuid,'Course '||g,
        case when g%5=0 then 'archived' else 'active' end,'2026-01-01'::timestamptz+g*interval '1 minute' from generate_series(1,2000) g;
      insert into course_members select md5(g::text)::uuid,md5((1+g%2000)::text)::uuid,md5((1+(g%2000+(g/2000)*37)%5000)::text)::uuid from generate_series(1,20000) g;
      insert into course_materials select md5(g::text)::uuid,md5((1+g%2000)::text)::uuid,100000+g from generate_series(1,10000) g;
      analyze;
    `);
    let statements = 0;
    const db = drizzle(pg, {
      schema,
      logger: {
        logQuery() {
          statements++;
        },
      },
    });
    const mocks = {
      "@/lib/db": { db, schema },
      "@/lib/db/admin-analytics": {
        executeAdminAnalytics: () => {
          throw new Error("Analytics must not run");
        },
      },
    };
    const before = loadServer<typeof import("../../src/lib/server/admin")>(
      "tests/perf/admin-management-baseline.ts",
      mocks,
    );
    const after = loadServer<typeof before>("src/lib/server/admin.ts", mocks);
    for (const method of ["listGrants", "listAllCoursesForAdmin"] as const) {
      assert.deepEqual(
        await after[method](),
        await before[method](),
        `${method}: identical results`,
      );
      for (let i = 0; i < 2; i++) {
        await before[method]();
        await after[method]();
      }
      const timings = { before: [] as number[], after: [] as number[] };
      const queryCounts = { before: 0, after: 0 };
      for (let i = 0; i < 7; i++)
        for (const key of (i % 2
          ? ["after", "before"]
          : ["before", "after"]) as Array<"before" | "after">) {
          statements = 0;
          const start = performance.now();
          await (key === "before" ? before : after)[method]();
          timings[key].push(performance.now() - start);
          queryCounts[key] = statements;
        }
      console.log(
        JSON.stringify({
          method,
          fixture: {
            users: 5000,
            grants: 200,
            courses: 2000,
            memberships: 20000,
            materials: 10000,
          },
          runs: 7,
          queryCounts,
          milliseconds: Object.fromEntries(
            Object.entries(timings).map(([key, values]) => [
              key,
              {
                median: [...values].sort((a, b) => a - b)[3],
                min: Math.min(...values),
                max: Math.max(...values),
              },
            ]),
          ),
        }),
      );
    }
  } finally {
    await pg.close();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
