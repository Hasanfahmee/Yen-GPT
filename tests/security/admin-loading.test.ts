import assert from "node:assert/strict";
import { test } from "node:test";
import { loadServer } from "./harness";
import type { AdminUsageSnapshot } from "../../src/lib/server/admin";

const routePaths = ["management", "courses", "usage"] as const;
type RouteName = (typeof routePaths)[number];

function routeFixture(name: RouteName, deniedStatus?: number, fail = false) {
  const calls: string[] = [];
  const read = async (kind: string) => {
    calls.push(kind);
    if (fail) throw new Error("private database SQL details");
    return [{ id: kind }];
  };
  const route = loadServer<{ GET(): Promise<Response> }>(
    `src/app/api/admin/${name}/route.ts`,
    {
      "@/lib/server/admin-guard": {
        guardAdmin: async () =>
          deniedStatus
            ? {
                ok: false,
                response: new Response(null, { status: deniedStatus }),
              }
            : { ok: true, user: { id: "admin" } },
      },
      "@/lib/server/admin": {
        listGrants: () => read("grants"),
        listAllCoursesForAdmin: () => read("courses"),
        adminUsageSnapshot: () => {
          throw new Error("Routes must use the coalesced analytics reader");
        },
      },
      "@/lib/server/admin-analytics": {
        loadAdminAnalytics: () => read("usage"),
      },
      "@/lib/server/courses": {},
      "@/lib/server/rate-limit": {},
      "@/lib/server/audit": {
        logEvent: () => {},
        errorName: () => "Error",
      },
      "@/lib/server/api-error": {
        apiError: (status: number, code: string, message: string) =>
          Response.json({ error: { code, message } }, { status }),
      },
    },
  );
  return { route, calls };
}

test("every admin read authorizes before loading management or analytics", async () => {
  for (const path of routePaths) {
    for (const status of [401, 404]) {
      const { route, calls } = routeFixture(path, status);
      assert.equal((await route.GET()).status, status);
      assert.deepEqual(calls, []);
    }
  }
});

test("management refresh loads both lists once without analytics; course refresh loads courses only", async () => {
  for (const [path, expected] of [
    ["management", ["grants", "courses"]],
    ["courses", ["courses"]],
    ["usage", ["usage"]],
  ] as const) {
    const { route, calls } = routeFixture(path);
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(calls, expected);
    assert.deepEqual(Object.keys(await response.json()), expected);
  }
});

test("failed admin reads return a retryable response without private query details", async () => {
  for (const path of routePaths) {
    const { route } = routeFixture(path, undefined, true);
    const response = await route.GET();
    assert.equal(response.status, 503);
    const body = await response.text();
    assert.doesNotMatch(body, /private database|SQL/);
    assert.match(body, /try again/);
  }
});

function analyticsFixture() {
  let calls = 0;
  let resolve!: (value: AdminUsageSnapshot) => void;
  let reject!: (error: Error) => void;
  const service = loadServer<
    typeof import("../../src/lib/server/admin-analytics")
  >("src/lib/server/admin-analytics.ts", {
    "@/lib/server/admin": {
      adminUsageSnapshot: () => {
        calls++;
        return new Promise<AdminUsageSnapshot>((done, fail) => {
          resolve = done;
          reject = fail;
        });
      },
    },
  });
  return {
    service,
    calls: () => calls,
    resolve: (value: AdminUsageSnapshot) => resolve(value),
    reject: (error: Error) => reject(error),
  };
}

test("overlapping analytics requests share work but later refreshes fetch fresh data", async () => {
  const ctx = analyticsFixture();
  const first = ctx.service.loadAdminAnalytics();
  const second = ctx.service.loadAdminAnalytics();
  assert.equal(first, second);
  assert.equal(ctx.calls(), 1);
  const result = { generatedAt: "first" } as AdminUsageSnapshot;
  ctx.resolve(result);
  assert.equal(await first, result);
  assert.equal(await second, result);
  const next = ctx.service.loadAdminAnalytics();
  assert.equal(ctx.calls(), 2);
  ctx.resolve({ generatedAt: "second" } as AdminUsageSnapshot);
  assert.equal((await next).generatedAt, "second");
});

test("failed analytics work is cleared so a later request can retry", async () => {
  const ctx = analyticsFixture();
  const first = ctx.service.loadAdminAnalytics();
  const second = ctx.service.loadAdminAnalytics();
  const rejected = assert.rejects(first, /timed out/);
  ctx.reject(new Error("timed out"));
  await rejected;
  assert.equal(first, second);
  const retry = ctx.service.loadAdminAnalytics();
  assert.equal(ctx.calls(), 2);
  ctx.resolve({ generatedAt: "retry" } as AdminUsageSnapshot);
  assert.equal((await retry).generatedAt, "retry");
});
