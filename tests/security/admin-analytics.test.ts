import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { sql } from "drizzle-orm";
import { createAdminAnalyticsExecutor } from "../../src/lib/db/admin-analytics";

class FakeSocket extends EventEmitter {
  destroyed = false;
  connectArguments: unknown[] = [];
  connect(...args: unknown[]) {
    this.connectArguments = args;
    return this;
  }
  destroy() {
    this.destroyed = true;
    this.emit("close");
    return this;
  }
}

function fixtureUrl(t: TestContext) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "postgres://fixture-only/no-network";
  t.after(() => {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  });
}

test("analytics uses an isolated read-only transaction and preserves bound parameters", async (t) => {
  fixtureUrl(t);
  const calls: unknown[] = [];
  const rows = [{ requests: "12", payload: { day: "2026-09-27" } }];
  const execute = createAdminAnalyticsExecutor({
    createClient: (_url, options) => {
      assert.equal(options.max, 1);
      assert.equal(options.prepare, false);
      assert.equal(options.fetch_types, false);
      return {
        begin: async (mode, run) => {
          calls.push(mode);
          return run({
            unsafe: async (query, parameters) => {
              calls.push([query, parameters]);
              return rows;
            },
          });
        },
        end: async (options) => {
          calls.push(options);
        },
      };
    },
  });
  assert.deepEqual(await execute(sql`select ${"bound-value"} as value`), rows);
  assert.deepEqual(calls, [
    "read only",
    ["set local statement_timeout = '6000ms'", undefined],
    ["select $1 as value", ["bound-value"]],
    { timeout: 0 },
  ]);
});

test("analytics never retries failures and closes even when driver teardown rejects", async (t) => {
  fixtureUrl(t);
  const failure = new Error("query failed");
  let queries = 0;
  let closes = 0;
  const execute = createAdminAnalyticsExecutor({
    createClient: () => ({
      begin: async (_mode, run) =>
        run({
          unsafe: async (query) => {
            if (query.startsWith("set local")) return [];
            queries++;
            throw failure;
          },
        }),
      end: async () => {
        closes++;
        throw new Error("cleanup failed");
      },
    }),
  });
  await assert.rejects(execute(sql`select 1`), (error) => error === failure);
  assert.equal(queries, 1);
  assert.equal(closes, 1);
});

test("analytics deadline destroys a still-connecting socket and closes queued driver work", async (t) => {
  fixtureUrl(t);
  const socket = new FakeSocket();
  let closes = 0;
  let socketFailure: unknown;
  const execute = createAdminAnalyticsExecutor({
    deadlineMs: 15,
    createSocket: () => socket as unknown as Socket,
    createClient: (_url, options) => ({
      begin: async () => {
        void options
          .socket({ host: ["fixture-host"], port: [6543] })
          .catch((error) => {
            socketFailure = error;
          });
        return new Promise(() => {});
      },
      // Even a broken driver's graceful cleanup cannot keep the read pending.
      end: () => {
        closes++;
        return new Promise(() => {});
      },
    }),
  });
  await assert.rejects(execute(sql`select 1`), {
    code: "ADMIN_ANALYTICS_TIMEOUT",
  });
  assert.deepEqual(socket.connectArguments, [6543, "fixture-host"]);
  assert.equal((socket as unknown as { host: string }).host, "fixture-host");
  assert.equal(socket.destroyed, true);
  assert.equal(closes, 1);
  assert.equal(
    (socketFailure as { code: string }).code,
    "ADMIN_ANALYTICS_TIMEOUT",
  );
});

test("analytics deadline covers stalled setup and prevents a late query from starting", async (t) => {
  fixtureUrl(t);
  let release!: () => void;
  let queries = 0;
  let closes = 0;
  const execute = createAdminAnalyticsExecutor({
    deadlineMs: 15,
    createClient: () => ({
      begin: async (_mode, run) =>
        run({
          unsafe: async (query) => {
            if (query.startsWith("set local"))
              await new Promise<void>((resolve) => {
                release = resolve;
              });
            else queries++;
            return [];
          },
        }),
      end: async () => {
        closes++;
      },
    }),
  });
  await assert.rejects(execute(sql`select 1`), {
    code: "ADMIN_ANALYTICS_TIMEOUT",
  });
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queries, 0);
  assert.equal(closes, 1);
});

test("analytics deadline destroys an established socket during a stuck query", async (t) => {
  fixtureUrl(t);
  const socket = new FakeSocket();
  let rejectQuery!: (error: Error) => void;
  let closes = 0;
  const execute = createAdminAnalyticsExecutor({
    deadlineMs: 15,
    createSocket: () => socket as unknown as Socket,
    createClient: (_url, options) => ({
      begin: async (_mode, run) => {
        const connected = options.socket({ host: ["fixture"], port: [5432] });
        socket.emit("connect");
        await connected;
        return run({
          unsafe: async (query) => {
            if (query.startsWith("set local")) return [];
            return new Promise((_resolve, reject) => {
              rejectQuery = reject;
            });
          },
        });
      },
      end: async () => {
        closes++;
      },
    }),
  });
  await assert.rejects(execute(sql`select 1`), {
    code: "ADMIN_ANALYTICS_TIMEOUT",
  });
  assert.equal(socket.destroyed, true);
  assert.equal(closes, 1);
  // A late driver failure is consumed, not an unhandled rejection or retry.
  rejectQuery(new Error("connection destroyed"));
  await new Promise((resolve) => setImmediate(resolve));
});

test("analytics destroys established successful sockets and routes TCP fallback hosts with TLS identity intact", async (t) => {
  fixtureUrl(t);
  const sockets: FakeSocket[] = [];
  let closes = 0;
  const execute = createAdminAnalyticsExecutor({
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      queueMicrotask(() => {
        if (sockets.length === 1)
          socket.emit("error", new Error("connect refused"));
        else socket.emit("connect");
      });
      return socket as unknown as Socket;
    },
    createClient: (_url, options) => ({
      begin: async (_mode, run) => {
        await options.socket({
          host: ["first-host", "second-host"],
          port: [5432, 6543],
        });
        return run({ unsafe: async () => [{ value: 1 }] });
      },
      end: async () => {
        closes++;
      },
    }),
  });
  assert.deepEqual(await execute(sql`select 1`), [{ value: 1 }]);
  assert.deepEqual(
    sockets.map((socket) => socket.connectArguments),
    [
      [5432, "first-host"],
      [6543, "second-host"],
    ],
  );
  assert.equal((sockets[1] as unknown as { host: string }).host, "second-host");
  assert(sockets.every((socket) => socket.destroyed));
  assert.equal(closes, 1);
});

test("analytics closes its socket and client after a synchronous socket connect exception", async (t) => {
  fixtureUrl(t);
  const failure = new Error("invalid connection target");
  const socket = new FakeSocket();
  socket.connect = () => {
    throw failure;
  };
  let closes = 0;
  const execute = createAdminAnalyticsExecutor({
    createSocket: () => socket as unknown as Socket,
    createClient: (_url, options) => ({
      begin: async () => {
        await options.socket({ host: ["fixture"], port: [5432] });
        return new Promise(() => {});
      },
      end: async () => {
        closes++;
      },
    }),
  });
  await assert.rejects(execute(sql`select 1`), (error) => error === failure);
  assert.equal(socket.destroyed, true);
  assert.equal(closes, 1);
});

test("analytics handles constructor and synchronous begin failures without starting background work", async (t) => {
  fixtureUrl(t);
  const failure = new Error("driver initialization failed");
  let sockets = 0;
  const execute = createAdminAnalyticsExecutor({
    createSocket: () => {
      sockets++;
      return new FakeSocket() as unknown as Socket;
    },
    createClient: () => {
      throw failure;
    },
  });
  await assert.rejects(execute(sql`select 1`), (error) => error === failure);
  assert.equal(sockets, 0);
  let closes = 0;
  const beginFailure = createAdminAnalyticsExecutor({
    createClient: () => ({
      begin: () => {
        throw failure;
      },
      end: () => {
        closes++;
        throw new Error("synchronous cleanup failure");
      },
    }),
  });
  await assert.rejects(
    beginFailure(sql`select 1`),
    (error) => error === failure,
  );
  assert.equal(closes, 1);
});

test("analytics preserves a parsed Unix socket path", async (t) => {
  fixtureUrl(t);
  const socket = new FakeSocket();
  const execute = createAdminAnalyticsExecutor({
    createSocket: () => socket as unknown as Socket,
    createClient: (_url, options) => ({
      begin: async (_mode, run) => {
        const connected = options.socket({
          host: ["/tmp"],
          port: [5432],
          path: "/tmp/.s.PGSQL.5432",
        });
        socket.emit("connect");
        await connected;
        return run({ unsafe: async () => [] });
      },
      end: async () => {},
    }),
  });
  await execute(sql`select 1`);
  assert.deepEqual(socket.connectArguments, ["/tmp/.s.PGSQL.5432"]);
  assert.equal(socket.destroyed, true);
});
