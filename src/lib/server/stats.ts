import { and, count, eq, sql } from "drizzle-orm";

import type { StatsData } from "@/components/shell/stats-panel";
import { db, schema } from "@/lib/db";

const DAY_MS = 86_400_000;

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function getUserStats(userId: string): Promise<StatsData> {
  // Explicit UTC conversion keeps day boundaries independent of the database
  // timezone. Aggregate repeated activity days before returning rows to Node.
  const activityDay = sql<string>`to_char(coalesce(${schema.sessions.endedAt}, ${schema.sessions.startedAt}) at time zone 'UTC', 'YYYY-MM-DD')`;
  const completed = await db
    .select({
      day: activityDay,
      sessions: count(),
    })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.userId, userId),
        eq(schema.sessions.status, "completed"),
      ),
    )
    .groupBy(activityDay);

  const activeDays = new Set(completed.map((s) => s.day));

  const now = new Date();
  const todayUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  let currentStreak = 0;
  let cursor = todayUtc;
  if (!activeDays.has(utcDayKey(new Date(cursor)))) cursor -= DAY_MS;
  while (activeDays.has(utcDayKey(new Date(cursor)))) {
    currentStreak += 1;
    cursor -= DAY_MS;
  }

  const weekActivity: boolean[] = [];
  for (let i = 6; i >= 0; i--) {
    weekActivity.push(
      activeDays.has(utcDayKey(new Date(todayUtc - i * DAY_MS))),
    );
  }

  return {
    currentStreak,
    completedSessions: completed.reduce(
      (total, day) => total + day.sessions,
      0,
    ),
    weekActivity,
  };
}
