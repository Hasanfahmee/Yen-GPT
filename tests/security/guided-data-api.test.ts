import assert from "node:assert/strict";
import { test } from "node:test";

import { alice, fixture, id, loadServer, migration } from "./harness";

type Sessions = typeof import("../../src/lib/server/sessions");

const hardening = migration("0022_guided_data_api_hardening");

const guidedTables = [
  "sessions",
  "steps",
  "hints",
  "confidence_ratings",
  "retrospectives",
  "portfolio_pins",
] as const;

test("guided records cannot be forged through the Data API", async (t) => {
  const { pg, mocks } = await fixture();
  t.after(() => pg.close());

  await pg.exec(`
    create type scaffold_mode as enum ('guided', 'questions_only', 'with_examples');
    create type session_status as enum ('active', 'completed', 'abandoned');
    create type confidence_point as enum ('start', 'mid', 'end');
    create table sessions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users(id) on delete cascade,
      problem_text text not null,
      subject_slug text not null,
      scaffold_mode scaffold_mode not null default 'guided',
      intention text not null default 'dive-deep',
      pasted boolean not null default false,
      summary jsonb,
      status session_status not null default 'active',
      total_steps smallint not null default 5,
      current_step smallint not null default 0,
      hints_used smallint not null default 0,
      rewrites smallint not null default 0,
      started_at timestamptz not null default now(),
      ended_at timestamptz,
      elapsed_seconds integer not null default 0
    );
    create table steps (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references sessions(id) on delete cascade,
      step_num smallint not null,
      kind text,
      question text not null,
      user_response text,
      ai_feedback text,
      revision_count smallint not null default 0,
      created_at timestamptz not null default now(),
      completed_at timestamptz,
      unique(session_id, step_num)
    );
    create table hints (
      id uuid primary key default gen_random_uuid(),
      step_id uuid not null references steps(id) on delete cascade,
      text text not null,
      created_at timestamptz not null default now()
    );
    create table confidence_ratings (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references sessions(id) on delete cascade,
      point confidence_point not null,
      rating smallint not null,
      created_at timestamptz not null default now(),
      unique(session_id, point)
    );
    create table retrospectives (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references sessions(id) on delete cascade,
      body text not null,
      written_after_days smallint not null,
      created_at timestamptz not null default now()
    );
    create table portfolio_pins (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null unique references sessions(id) on delete cascade,
      public_slug text unique,
      is_public boolean not null default false,
      pinned_at timestamptz not null default now()
    );
    create table subjects (
      id uuid primary key default gen_random_uuid(),
      slug text not null unique,
      label text not null,
      sort_order smallint not null default 0
    );
    insert into subjects(slug, label) values ('other', 'Other');
    alter table sessions enable row level security;
    alter table steps enable row level security;
    alter table hints enable row level security;
    alter table confidence_ratings enable row level security;
    alter table retrospectives enable row level security;
    alter table portfolio_pins enable row level security;
    alter table subjects enable row level security;
    grant all on sessions, steps, hints, confidence_ratings, retrospectives,
      portfolio_pins to anon, authenticated, service_role;
    grant select on subjects to anon, authenticated, service_role;
  `);

  for (const name of [
    "sessions_own_all",
    "steps_via_session",
    "hints_via_step",
    "confidence_via_session",
    "retrospectives_via_session",
    "portfolio_owner_all",
    "portfolio_public_read",
    "subjects_public_read",
  ]) {
    const policy = migration("0001_auth_trigger_and_rls").match(
      new RegExp(`CREATE POLICY "${name}"[\\s\\S]*?;`),
    );
    assert(policy, `missing fixture policy ${name}`);
    await pg.exec(policy[0]);
  }

  // Independent column grants survive a table-level REVOKE unless the
  // migration removes them explicitly.
  await pg.exec(`
    grant select(id), insert(problem_text), update(summary), references(id)
      on sessions to authenticated;
    grant select(id), insert(question), update(user_response), references(id)
      on steps to authenticated;
    grant select(id), update(text) on hints to authenticated;
    grant select(id), update(rating) on confidence_ratings to authenticated;
    grant select(id), update(body) on retrospectives to authenticated;
    grant select(id), update(is_public) on portfolio_pins to authenticated;
  `);

  // This is the exact forgery the legacy ownership policy allowed: the user
  // writes a completed proof without going through generation or validation.
  await pg.exec("set role authenticated");
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
    alice,
  ]);
  const forged = id(70);
  await pg.query(
    `insert into sessions(id, user_id, problem_text, subject_slug, status, summary)
     values ($1, $2, 'Forged topic', 'other', 'completed',
       '{"position":"I fabricated this proof","contributions":[],"qualiaDid":"Asked questions. Gave no answers."}')`,
    [forged, alice],
  );
  await pg.exec("reset role");

  await pg.exec(hardening);
  await pg.exec(hardening);

  for (const role of ["anon", "authenticated"] as const) {
    await t.test(`${role} has no guided Data API access`, async () => {
      await pg.exec(`set role ${role}`);
      try {
        if (role === "authenticated") {
          await pg.query(
            "select set_config('request.jwt.claim.sub', $1, false)",
            [alice],
          );
        }
        for (const table of guidedTables) {
          await assert.rejects(pg.exec(`select * from ${table}`), {
            code: "42501",
          });
          await assert.rejects(pg.exec(`delete from ${table}`), {
            code: "42501",
          });
          await assert.rejects(pg.exec(`truncate ${table} cascade`), {
            code: "42501",
          });
        }
      } finally {
        await pg.exec("reset role");
      }
    });
  }

  const browserPrivileges = await pg.query<{
    table_name: string;
    table_access: boolean;
    column_access: boolean;
  }>(
    `
    select c.relname as table_name,
      has_table_privilege('authenticated', c.oid,
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as table_access,
      has_any_column_privilege('authenticated', c.oid,
        'SELECT,INSERT,UPDATE,REFERENCES') as column_access
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any($1)
    order by c.relname
  `,
    [guidedTables],
  );
  assert.equal(browserPrivileges.rows.length, guidedTables.length);
  assert(
    browserPrivileges.rows.every(
      (row) => !row.table_access && !row.column_access,
    ),
  );

  // Public subject metadata is unrelated and remains readable.
  await pg.exec("set role anon");
  assert.deepEqual((await pg.query("select slug from subjects")).rows, [
    { slug: "other" },
  ]);
  await pg.exec("reset role");

  // The trusted database role still performs the application's normal CRUD.
  mocks["@/lib/guided"] = {
    DEFAULT_PROBLEM_SUBJECT: "any",
    TOTAL_STEPS: 5,
  };
  const sessions = loadServer<Sessions>("src/lib/server/sessions.ts", mocks);
  const sessionId = await sessions.createGuidedSession(alice, {
    topic: "Server-created topic",
    intention: "dive-deep",
  });
  await sessions.appendMove({
    sessionId,
    stepNum: 0,
    kind: "offer-context",
    question: "What matters here?",
  });
  await sessions.saveMoveAnswer({
    sessionId,
    stepNum: 0,
    answer: "The trusted path still works.",
  });
  assert.equal(
    (await sessions.getGuidedState(sessionId, alice))?.steps.length,
    1,
  );
  assert.equal(await sessions.deleteSessionForUser(sessionId, alice), true);
});
