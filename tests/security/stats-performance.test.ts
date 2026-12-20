import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";
import { alice, bob, id, loadServer } from "./harness";

type Entry = {
  startedAt: string;
  endedAt?: string;
  status?: string;
  userId?: string;
};
const today = new Date("2026-09-26T00:15:00Z");
const dayMs = 86_400_000;

// Original implementation, retained as the behavioral oracle.
function original(entries: Entry[]) {
  const completed = entries.filter(
    (s) =>
      (s.userId ?? alice) === alice &&
      (s.status ?? "completed") === "completed",
  );
  const active = new Set(
    completed.map((s) =>
      new Date(s.endedAt ?? s.startedAt).toISOString().slice(0, 10),
    ),
  );
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  const midnight = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  let cursor = midnight;
  let currentStreak = 0;
  if (!active.has(day(cursor))) cursor -= dayMs;
  while (active.has(day(cursor))) {
    currentStreak++;
    cursor -= dayMs;
  }
  return {
    currentStreak,
    completedSessions: completed.length,
    weekActivity: Array.from({ length: 7 }, (_, i) =>
      active.has(day(midnight - (6 - i) * dayMs)),
    ),
  };
}

test("daily statistics aggregation matches original UTC, streak, ownership and lifetime-count behavior", async (t) => {
  const pg = new PGlite();
  t.after(() => pg.close());
  await pg.exec(`create table sessions (id uuid primary key, user_id uuid not null, status text not null, started_at timestamptz not null, ended_at timestamptz);
    set timezone = 'Australia/Brisbane';`);
  t.mock.timers.enable({ apis: ["Date"], now: today });
  const queries: string[] = [];
  const db = drizzle(pg, {
    schema,
    logger: {
      logQuery(query) {
        queries.push(query);
      },
    },
  });
  const { getUserStats } = loadServer<
    typeof import("../../src/lib/server/stats")
  >("src/lib/server/stats.ts", { "@/lib/db": { db, schema } });
  const scenarios: Record<string, Entry[]> = {
    empty: [],
    today: [{ startedAt: "2026-09-26T00:00:00Z" }],
    yesterday: [
      { startedAt: "2026-09-25T12:00:00Z" },
      { startedAt: "2026-09-24T12:00:00Z" },
    ],
    missingDay: [
      { startedAt: "2026-09-26T00:00:00Z" },
      { startedAt: "2026-09-24T12:00:00Z" },
    ],
    crossUtc: [
      {
        startedAt: "2026-09-24T23:00:00-07:00",
        endedAt: "2026-09-26T00:05:00Z",
      },
      { startedAt: "2026-09-26T00:05:00+10:00" },
      { startedAt: "2026-09-24T23:59:59Z" },
    ],
    futureAndOld: [
      { startedAt: "2026-09-27T00:00:00Z" },
      { startedAt: "2020-01-01T00:00:00Z" },
    ],
    excluded: [
      { startedAt: today.toISOString(), userId: bob },
      { startedAt: today.toISOString(), status: "active" },
    ],
    duplicates: Array.from({ length: 1000 }, () => ({
      startedAt: "2026-09-26T00:00:00Z",
    })),
  };
  for (const [name, entries] of Object.entries(scenarios)) {
    await pg.exec("delete from sessions");
    if (entries.length)
      await pg.query(
        `insert into sessions select (e->>'id')::uuid,(e->>'userId')::uuid,e->>'status',(e->>'startedAt')::timestamptz,(e->>'endedAt')::timestamptz from jsonb_array_elements($1::jsonb) e`,
        [
          JSON.stringify(
            entries.map((entry, index) => ({
              id: id(index + 5000),
              userId: alice,
              status: "completed",
              ...entry,
            })),
          ),
        ],
      );
    queries.length = 0;
    assert.deepEqual(await getUserStats(alice), original(entries), name);
    assert.equal(queries.length, 1, `${name}: one database statement`);
    assert.match(queries[0], /group by/i);
    if (name === "duplicates") {
      const result = await pg.query(queries[0], [alice, "completed"]);
      assert.equal(
        result.rows.length,
        1,
        "1,000 sessions produce one returned day row",
      );
      t.diagnostic(
        "1,000 same-day completed sessions: 1,000 timestamp rows before → 1 aggregate day row; unchanged total and streak.",
      );
    }
  }
});
