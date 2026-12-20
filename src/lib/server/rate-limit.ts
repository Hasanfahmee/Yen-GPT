import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { errorName, logEvent } from "@/lib/server/audit";

export type RateBucket = "auth" | "api" | "page";

const WINDOW_MS = 60_000;

const BUDGETS: Record<RateBucket, number> = {
  auth: 10,
  api: 120,
  page: 300,
};

const AUTH_PAGES = new Set([
  "/auth/sign-in",
  "/auth/sign-up",
  "/auth/forgot-password",
  "/auth/reset-password",
]);

export function bucketForPath(pathname: string, method: string): RateBucket {
  // Rendering a form (including Next.js prefetches) is ordinary browsing.
  // Only known pages use this allowance: callbacks and confirmations perform
  // auth operations even on GET, and POSTs must keep the stricter auth limit.
  if ((method === "GET" || method === "HEAD") && AUTH_PAGES.has(pathname)) {
    return "page";
  }
  if (pathname.startsWith("/auth") || pathname.startsWith("/api/auth")) {
    return "auth";
  }
  if (pathname.startsWith("/api")) {
    return "api";
  }
  return "page";
}

type Verdict = { allowed: boolean; retryAfterSeconds: number };

async function hit(
  key: string,
  limit: number,
  windowMs: number,
  failOpen = false,
): Promise<Verdict> {
  const now = Date.now();
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const windowTimestamp = windowStart.toISOString();
  try {
    const rows = (await db.execute(sql`
      insert into rate_limits (key, window_start, count)
      values (${key}, ${windowTimestamp}, 1)
      on conflict (key) do update set
        count = case
          when rate_limits.window_start = ${windowTimestamp}
          then rate_limits.count + 1
          else 1
        end,
        window_start = ${windowTimestamp}
      returning count
    `)) as unknown as Array<{ count: number }>;

    const count = Number(rows[0]?.count);
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new Error("invalid_rate_limit_count");
    }
    if (count > limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((windowStart.getTime() + windowMs - now) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (err) {
    logEvent("rate_limit_failed", { errorName: errorName(err), failOpen });
    return { allowed: failOpen, retryAfterSeconds: failOpen ? 0 : 60 };
  }
}

export function checkRateLimit(
  key: string,
  bucket: RateBucket,
): Promise<Verdict> {
  // Keep ordinary pages available during an outage; auth, API and custom
  // limits must not silently permit unbounded work.
  return hit(key, BUDGETS[bucket], WINDOW_MS, bucket === "page");
}

export function checkCustomLimit(
  key: string,
  limit: number,
  windowMs = WINDOW_MS,
): Promise<Verdict> {
  return hit(key, limit, windowMs);
}

export async function pruneRateLimits(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const rows = (await db.execute(sql`
    delete from rate_limits where window_start < ${cutoff} returning key
  `)) as unknown as Array<{ key: string }>;
  return rows.length;
}
