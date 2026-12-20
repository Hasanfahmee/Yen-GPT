import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

declare global {
  var __structuraDbClient: ReturnType<typeof postgres> | undefined;
}

const connectionString =
  process.env.DATABASE_URL ??
  (() => {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DATABASE_URL is not set");
    }
    return "";
  })();

const client =
  globalThis.__structuraDbClient ??
  postgres(connectionString, {
    prepare: false,
    // Each serverless instance serves one request at a time and needs at most
    // two concurrent queries (the parallel halves of hybrid retrieval), so a
    // large pool only widens the worst case against Supavisor during a wedge
    // storm, where the watchdog retry deliberately opens fresh connections.
    // Raise this if the app ever moves to a concurrency-per-instance runtime.
    max: 3,
    idle_timeout: 20,
    max_lifetime: 30 * 60,
    connect_timeout: 10,
  });

// Supavisor's transaction pooler can wedge a query indefinitely under
// concurrent load (porsager/postgres#970): the backend sits in ClientRead
// waiting for message bytes that never arrive, postgres.js never times out,
// and the page render hangs for minutes until the socket dies with
// CONNECTION_CLOSED. Selects are idempotent, so guard them with a watchdog
// and give them one retry on a fresh connection before surfacing an error.
const QUERY_WATCHDOG_MS = 15_000;

const RETRYABLE_CODES = new Set([
  "QUERY_WATCHDOG_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "ECONNRESET",
  "EPIPE",
]);

function isRetryableConnectionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && RETRYABLE_CODES.has(code);
}

type Cancelable = { cancel?: () => void };

function guardWithWatchdog<T>(
  pending: PromiseLike<T> & Cancelable,
  query: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        pending.cancel?.();
      } catch {
        // the query may already be settled or unassigned; nothing to do
      }
      reject(
        Object.assign(
          new Error(
            `query exceeded ${QUERY_WATCHDOG_MS}ms watchdog: ${query.slice(0, 120)}`,
          ),
          { code: "QUERY_WATCHDOG_TIMEOUT" },
        ),
      );
    }, QUERY_WATCHDOG_MS);
    pending.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// Guard against double-wrapping when dev HMR re-evaluates this module
// against the client instance cached on globalThis.
const patchedFlag = Symbol.for("structura.dbReadRetryPatched");
const flagged = client as unknown as Record<symbol, unknown>;

if (!flagged[patchedFlag]) {
  flagged[patchedFlag] = true;
  const unsafe = client.unsafe.bind(client);
  client.unsafe = ((...args: Parameters<typeof unsafe>) => {
    const [query] = args;
    if (!/^\s*select\b/i.test(query)) return unsafe(...args);
    const attempt = () => guardWithWatchdog(unsafe(...args), query);
    const attemptValues = () =>
      guardWithWatchdog(unsafe(...args).values(), query);
    // Drizzle only ever awaits the query directly or calls .values() on it,
    // so those are the only two surfaces this wrapper needs to cover.
    return {
      then: (
        onFulfilled?: ((value: unknown) => unknown) | null,
        onRejected?: ((reason: unknown) => unknown) | null,
      ) =>
        attempt()
          .catch((error) => {
            if (!isRetryableConnectionError(error)) throw error;
            return attempt();
          })
          .then(onFulfilled, onRejected),
      values: () =>
        attemptValues().catch((error) => {
          if (!isRetryableConnectionError(error)) throw error;
          return attemptValues();
        }),
    };
  }) as unknown as typeof client.unsafe;
}

if (process.env.NODE_ENV !== "production") {
  globalThis.__structuraDbClient = client;
}

export const db = drizzle(client, { schema });
export { schema };
