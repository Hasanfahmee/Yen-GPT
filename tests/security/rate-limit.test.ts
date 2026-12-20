import assert from "node:assert/strict";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { fixture, loadServer } from "./harness";

type Limiter = typeof import("../../src/lib/server/rate-limit");

test("actual limiter atomically enforces limits, resets windows and prunes with encodable timestamps", async (t) => {
  const { pg, mocks } = await fixture();
  t.after(() => pg.close());
  let now = Date.parse("2026-09-05T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  const dialect = new PgDialect();
  mocks["@/lib/db"] = {
    db: {
      execute: async (statement: SQL) => {
        const query = dialect.sqlToQuery(statement);
        // Drizzle's Postgres.js adapter disables Date serializers for raw SQL.
        // PGlite accepts Dates, so explicitly reject them to cover the production bug.
        assert(
          query.params.every((p) => !(p instanceof Date)),
          "raw Date reaches driver",
        );
        return (await pg.query(query.sql, query.params)).rows;
      },
    },
  };
  const limiter = loadServer<Limiter>("src/lib/server/rate-limit.ts", mocks);
  const first = await Promise.all(
    Array.from({ length: 5 }, () =>
      limiter.checkCustomLimit("same-key", 2, 1000),
    ),
  );
  assert.equal(first.filter((r) => r.allowed).length, 2);
  assert(
    first.filter((r) => !r.allowed).every((r) => r.retryAfterSeconds === 1),
  );
  assert.equal(
    (await limiter.checkCustomLimit("different-key", 2, 1000)).allowed,
    true,
  );
  now += 1000;
  assert.equal(
    (await limiter.checkCustomLimit("same-key", 2, 1000)).allowed,
    true,
  );
  now += 25 * 60 * 60 * 1000;
  assert.equal(await limiter.pruneRateLimits(), 2);
  assert.equal((await pg.query("select * from rate_limits")).rows.length, 0);
});

test("limiter failures block custom, API and auth operations and log without exposing keys", async (t) => {
  const { pg, mocks, events } = await fixture();
  t.after(() => pg.close());
  for (const execute of [
    async () => {
      throw new TypeError("database failed");
    },
    async () => [],
  ]) {
    mocks["@/lib/db"] = { db: { execute } };
    const limiter = loadServer<Limiter>("src/lib/server/rate-limit.ts", mocks);
    assert.deepEqual(await limiter.checkCustomLimit("private-key", 2), {
      allowed: false,
      retryAfterSeconds: 60,
    });
    for (const bucket of ["api", "auth"] as const)
      assert.equal(
        (await limiter.checkRateLimit("private-key", bucket)).allowed,
        false,
      );
    assert.equal(
      (await limiter.checkRateLimit("private-key", "page")).allowed,
      true,
    );
  }
  assert.equal(events.length, 8);
  assert(events.every((e) => e.event === "rate_limit_failed"));
  assert(!JSON.stringify(events).includes("private-key"));
});
