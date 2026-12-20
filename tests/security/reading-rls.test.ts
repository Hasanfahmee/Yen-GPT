import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

import {
  expectedTables,
  serverOnlyReadingTables,
  tableSecurityFailures,
} from "../../scripts/db-security";

const migration = (name: string) =>
  readFileSync(new URL(`../../drizzle/${name}.sql`, import.meta.url), "utf8");
const hardening = migration("0016_reading_rls");
const studentA = "00000000-0000-4000-8000-000000000001";
const studentB = "00000000-0000-4000-8000-000000000002";
const courseId = "00000000-0000-4000-8000-000000000003";
const materialId = "00000000-0000-4000-8000-000000000004";
const sessionId = "00000000-0000-4000-8000-000000000005";

test("reading hardening blocks Data API roles and preserves server operations", async (t) => {
  // Isolated PostgreSQL engine. Never reads .env or connects to Supabase.
  const db = new PGlite();
  t.after(() => db.close());

  // Only the prerequisites of the real reading migration are stubbed.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create type session_status as enum ('active', 'completed', 'abandoned');
    create type material_status as enum ('processing', 'ready', 'failed');
    create table public.users (id uuid primary key);
    create table public.courses (id uuid primary key);
    create table public.course_materials (id uuid primary key);
    insert into public.users values ('${studentA}'), ('${studentB}');
    insert into public.courses values ('${courseId}');
    insert into public.course_materials values ('${materialId}');
  `);
  await db.exec(migration("0013_cooing_captain_universe"));
  await db.exec(`
    insert into public.reading_questions
      (material_id, course_id, facet, mode, tier, ordinal, prompt, anchors)
    values ('${materialId}', '${courseId}', 'claim', 'comprehension',
      'basic', 0, 'Question', '{"private":"assessor anchor"}');
    insert into public.reading_sessions (id, user_id, course_id, material_id)
    values ('${sessionId}', '${studentA}', '${courseId}', '${materialId}');
    insert into public.reading_turns (session_id, turn_num, move, prompt, answer)
    values ('${sessionId}', 0, 'elicit', 'Question', 'Private student answer');
    grant usage on schema public to anon, authenticated, service_role;
    grant all on all tables in schema public to public, anon, authenticated, service_role;
  `);

  async function asRole(
    role: "anon" | "authenticated" | "service_role",
    run: () => Promise<void>,
  ) {
    await db.exec(`set role ${role}`);
    try {
      await run();
    } finally {
      await db.exec("reset role");
    }
  }

  await t.test(
    "unhardened schema permits anonymous reads in isolation",
    async () => {
      await asRole("anon", async () => {
        const result = await db.query<{ answer: string }>(
          "select answer from public.reading_turns",
        );
        assert.equal(result.rows[0]?.answer, "Private student answer");
      });
    },
  );

  await db.exec(hardening);
  // The migration is also safe to reapply without changing records.
  await db.exec(hardening);

  for (const role of ["anon", "authenticated"] as const) {
    await t.test(
      `${role} cannot read, insert, update, delete, or truncate any reading table`,
      async () => {
        await asRole(role, async () => {
          // Even the owner of a reading session must go through the server API.
          for (const userId of [studentA, studentB]) {
            await db.query(
              "select set_config('request.jwt.claim.sub', $1, false)",
              [userId],
            );
            for (const table of serverOnlyReadingTables) {
              for (const statement of [
                `select * from public.${table}`,
                `insert into public.${table} default values`,
                `update public.${table} set id = id`,
                `delete from public.${table}`,
                `truncate public.${table} cascade`,
              ]) {
                await assert.rejects(db.exec(statement), { code: "42501" });
              }
            }
          }
        });
      },
    );
  }

  await t.test(
    "trusted server role retains CRUD access and existing records",
    async () => {
      await asRole("service_role", async () => {
        for (const table of serverOnlyReadingTables) {
          const result = await db.query(`select * from public.${table}`);
          assert.equal(result.rows.length, 1);
        }
        const question = await db.query<{ anchors: { private: string } }>(
          "select anchors from public.reading_questions",
        );
        assert.equal(question.rows[0].anchors.private, "assessor anchor");
        await db.exec(`
        insert into public.reading_turns (session_id, turn_num, move, prompt)
        values ('${sessionId}', 1, 'elicit', 'Follow up');
        update public.reading_turns set answer = 'Next answer' where turn_num = 1;
        delete from public.reading_turns where turn_num = 1;
      `);
      });
    },
  );

  await t.test(
    "RLS still denies rows if browser DML grants are accidentally restored",
    async () => {
      for (const table of serverOnlyReadingTables) {
        await db.exec(
          `grant select, insert, update, delete on public.${table} to anon, authenticated`,
        );
      }
      for (const role of ["anon", "authenticated"] as const) {
        await asRole(role, async () => {
          for (const table of serverOnlyReadingTables) {
            assert.equal(
              (await db.query(`select * from public.${table}`)).rows.length,
              0,
            );
            assert.equal(
              (
                await db.query(
                  `update public.${table} set id = id returning id`,
                )
              ).rows.length,
              0,
            );
            assert.equal(
              (await db.query(`delete from public.${table} returning id`)).rows
                .length,
              0,
            );
          }
          await assert.rejects(
            db.exec(`insert into public.reading_turns (session_id, turn_num, move, prompt)
            values ('${sessionId}', 2, 'elicit', 'Forged turn')`),
            { code: "42501" },
          );
        });
      }
      await db.exec(hardening);
    },
  );
});

test("database inventory catches omitted and unmodeled insecure tables", () => {
  const tables = expectedTables.map((table_name) => ({
    table_name,
    rls: true,
  }));
  assert.deepEqual(tableSecurityFailures(tables), []);
  assert.deepEqual(
    tableSecurityFailures(
      tables.filter((table) => table.table_name !== "reading_turns"),
    ),
    ["table missing: reading_turns"],
  );
  assert.deepEqual(
    tableSecurityFailures([
      ...tables,
      { table_name: "future_private_data", rls: false },
    ]),
    ["table future_private_data: RLS NOT enabled"],
  );
});
