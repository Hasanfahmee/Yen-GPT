import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { fixture, loadServer } from "./harness";

type Proxy = typeof import("../../src/lib/supabase/proxy");

const authPages = [
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/forgot-password",
  "/auth/reset-password",
];

async function proxyFixture() {
  const { pg, mocks } = await fixture();
  const dialect = new PgDialect();
  mocks["@/lib/db"] = {
    db: {
      execute: async (statement: SQL) => {
        const query = dialect.sqlToQuery(statement);
        return (await pg.query(query.sql, query.params)).rows;
      },
    },
  };
  mocks["@supabase/ssr"] = {
    createServerClient: () => ({
      auth: { getClaims: async () => ({ data: null }) },
    }),
  };
  mocks["@/lib/server/rate-limit"] = loadServer(
    "src/lib/server/rate-limit.ts",
    mocks,
  );
  mocks["@/lib/server/api-error"] = loadServer(
    "src/lib/server/api-error.ts",
    mocks,
  );
  const { updateSession } = loadServer<Proxy>(
    "src/lib/supabase/proxy.ts",
    mocks,
  );
  const request = (path: string, method = "GET", prefetch = false) =>
    updateSession(
      new NextRequest(`https://example.test${path}`, {
        method,
        headers: {
          "x-real-ip": "192.0.2.1",
          ...(prefetch ? { "next-router-prefetch": "1", rsc: "1" } : {}),
        },
      }),
    );
  return { pg, request };
}

test("auth page loads, prefetches and sign-in redirects do not consume auth attempts", async (t) => {
  const { pg, request } = await proxyFixture();
  t.after(() => pg.close());
  t.mock.method(Date, "now", () => Date.parse("2026-09-05T12:00:00Z"));

  for (let visit = 0; visit < 3; visit++) {
    for (const path of authPages) {
      for (const method of ["GET", "HEAD"]) {
        const response = await request(`${path}?_rsc=prefetch`, method, true);
        assert.equal(response.status, 200, `${method} ${path}`);
      }
    }
    const redirect = await request("/session/new");
    assert.equal(redirect.status, 307);
    const location = new URL(redirect.headers.get("location")!);
    assert.equal(location.pathname, "/auth/sign-in");
    assert.equal(
      (await request(location.pathname + location.search)).status,
      200,
    );
  }

  assert.deepEqual(
    (await pg.query("select key, count from rate_limits")).rows,
    [{ key: "page:ip:192.0.2.1", count: 30 }],
  );
});

test("auth operations stay limited even with prefetch headers, while auth pages retain the page limit", async (t) => {
  const { pg, request } = await proxyFixture();
  t.after(() => pg.close());
  const now = "2026-09-05T12:00:00Z";
  t.mock.method(Date, "now", () => Date.parse(now));
  await pg.query("insert into rate_limits values ($1, $2, 10)", [
    "auth:ip:192.0.2.1",
    now,
  ]);

  for (const path of authPages) {
    for (const method of ["GET", "HEAD"]) {
      assert.equal((await request(path, method)).status, 200);
    }
    assert.equal((await request(path, "POST", true)).status, 429);
  }
  for (const path of [
    "/auth/callback?code=example",
    "/auth/confirm?token_hash=example&type=email",
    "/auth/sign-out",
    "/api/auth/sign-in",
    "/auth/sign-in/unknown",
  ]) {
    for (const method of ["GET", "HEAD", "POST"]) {
      const response = await request(path, method, true);
      assert.equal(response.status, 429, `${method} ${path}`);
      assert.equal(response.headers.get("Retry-After"), "60");
      assert.equal((await response.json()).error.code, "rate_limited");
    }
  }

  await pg.query("update rate_limits set count = 300 where key = $1", [
    "page:ip:192.0.2.1",
  ]);
  assert.equal((await request("/auth/sign-in")).status, 429);
});
