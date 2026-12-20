import { Socket } from "node:net";
import postgres from "postgres";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";

type Rows = Record<string, unknown>[];
type Transaction = {
  unsafe(query: string, parameters?: unknown[]): PromiseLike<Rows>;
};
type Client = {
  begin<T>(
    options: string,
    run: (transaction: Transaction) => Promise<T>,
  ): Promise<T>;
  end(options: { timeout: number }): Promise<void>;
};
type SocketOptions = { host: string[]; port: number[]; path?: string };
type ClientOptions = {
  max: number;
  prepare: false;
  fetch_types: false;
  connect_timeout: number;
  socket(options: SocketOptions): Promise<Socket>;
};

function timeoutError() {
  return Object.assign(
    new Error("Analytics took too long. Please try again."),
    {
      code: "ADMIN_ANALYTICS_TIMEOUT",
    },
  );
}

// Dependency injection is local to this isolated reader; it never patches the
// application client. Production uses the defaults below.
export function createAdminAnalyticsExecutor({
  createClient = (url, options) => {
    const client = postgres(url, options);
    // Match db.execute's date/JSON parameter serializers and result parsers.
    drizzle(client);
    return client as unknown as Client;
  },
  createSocket = () => new Socket(),
  deadlineMs = 8_000,
  statementTimeoutMs = 6_000,
}: {
  createClient?: (url: string, options: ClientOptions) => Client;
  createSocket?: () => Socket;
  deadlineMs?: number;
  statementTimeoutMs?: number;
} = {}) {
  return async function executeAdminAnalytics(query: SQL): Promise<Rows> {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const compiled = new PgDialect().sqlToQuery(query);
    const sockets = new Set<Socket>();
    let closed = false;
    let hostIndex = 0;
    const assertOpen = () => {
      if (closed) throw timeoutError();
    };
    const client = createClient(url, {
      max: 1,
      prepare: false,
      fetch_types: false,
      connect_timeout: 5,
      // postgres.js documents custom connected sockets, and still performs its
      // usual SSL negotiation. Retain the underlying TCP socket so a stuck TLS
      // handshake, connection attempt, or query can actually be destroyed.
      socket: async (options) => {
        assertOpen();
        const attempts = options.path ? 1 : options.host.length;
        for (let attempt = 0; attempt < attempts; attempt++) {
          const socket = createSocket();
          sockets.add(socket);
          try {
            return await new Promise<Socket>((resolve, reject) => {
              const fail = (error: Error) => reject(error);
              socket.once("error", fail);
              socket.once("close", () => {
                sockets.delete(socket);
                reject(timeoutError());
              });
              socket.once("connect", () => {
                socket.removeListener("error", fail);
                if (closed) {
                  socket.destroy();
                  reject(timeoutError());
                } else {
                  resolve(socket);
                }
              });
              if (options.path) {
                socket.connect(options.path);
              } else {
                const index = hostIndex++ % options.host.length;
                const host = options.host[index];
                const port = options.port[index % options.port.length];
                // Used by the driver's TLS SNI / certificate verification setup.
                Object.assign(socket, { host, port });
                socket.connect(port, host);
              }
            });
          } catch (error) {
            socket.destroy();
            if (closed || attempt === attempts - 1) throw error;
            // A custom socket rejects before the driver's normal connection
            // handlers attach, so advance TCP fallback hosts here instead.
          }
        }
        throw new Error("No analytics database host is configured");
      },
    });
    const close = () => {
      if (closed) return;
      closed = true;
      // end(timeout:0) rejects queued driver work. In postgres.js 3.4.9 it
      // only ends open sockets; explicitly destroy ours, including connecting
      // sockets, rather than trusting an unbounded graceful shutdown.
      try {
        void client.end({ timeout: 0 }).catch(() => {});
      } catch {
        // Socket destruction below remains mandatory even if teardown fails.
      } finally {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(timeoutError());
        close();
      }, deadlineMs);
    });
    try {
      return await Promise.race([
        deadline,
        client.begin("read only", async (transaction) => {
          assertOpen();
          await transaction.unsafe(
            `set local statement_timeout = '${Math.floor(statementTimeoutMs)}ms'`,
          );
          assertOpen();
          return await transaction.unsafe(compiled.sql, compiled.params);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      close();
    }
  };
}

/** Fresh, read-only analytics with its own connection and bounded lifetime. */
export const executeAdminAnalytics = createAdminAnalyticsExecutor();
