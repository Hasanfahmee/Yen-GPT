import { count, desc, eq, inArray, sql, sum } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { executeAdminAnalytics } from "@/lib/db/admin-analytics";

export function isAdminEmail(email: string): boolean {
  const raw = process.env.ADMIN_EMAILS ?? "";
  const admins = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);
  return admins.includes(email.trim().toLowerCase());
}

export type GrantEntry = {
  id: string;
  email: string;
  courseLimit: number;
  note: string | null;
  revoked: boolean;
  hasAccount: boolean;
  activeCourses: number;
  createdAt: string;
};

export async function listGrants(): Promise<GrantEntry[]> {
  const normalizedEmail = sql<string>`lower(${schema.users.email})`;
  const accounts = db
    .selectDistinctOn([normalizedEmail], {
      id: schema.users.id,
      email: normalizedEmail.as("normalized_email"),
    })
    .from(schema.users)
    .where(
      inArray(
        normalizedEmail,
        db
          .select({
            email: sql<string>`lower(${schema.instructorGrants.email})`,
          })
          .from(schema.instructorGrants),
      ),
    )
    .orderBy(normalizedEmail, schema.users.id)
    .as("grant_accounts");
  // Count courses independently so account joins cannot multiply grant rows.
  const activeCourses = db
    .select({
      ownerId: schema.courses.ownerId,
      value: count().as("active_count"),
    })
    .from(schema.courses)
    .innerJoin(accounts, eq(accounts.id, schema.courses.ownerId))
    .where(eq(schema.courses.status, "active"))
    .groupBy(schema.courses.ownerId)
    .as("grant_course_counts");
  const rows = await db
    .select({
      grant: schema.instructorGrants,
      accountId: accounts.id,
      activeCourses: activeCourses.value,
    })
    .from(schema.instructorGrants)
    .leftJoin(
      accounts,
      eq(accounts.email, sql`lower(${schema.instructorGrants.email})`),
    )
    .leftJoin(activeCourses, eq(activeCourses.ownerId, accounts.id))
    .orderBy(desc(schema.instructorGrants.createdAt));
  return rows.map(({ grant, accountId, activeCourses: courses }) => ({
    id: grant.id,
    email: grant.email,
    courseLimit: grant.courseLimit,
    note: grant.note,
    revoked: grant.revokedAt !== null,
    hasAccount: accountId !== null,
    activeCourses: courses ?? 0,
    createdAt: grant.createdAt.toISOString(),
  }));
}

export async function addGrant(args: {
  email: string;
  courseLimit: number;
  grantedBy: string;
  note?: string | null;
}): Promise<void> {
  const email = args.email.trim().toLowerCase();
  await db
    .insert(schema.instructorGrants)
    .values({
      email,
      courseLimit: args.courseLimit,
      grantedBy: args.grantedBy,
      note: args.note ?? null,
    })
    .onConflictDoUpdate({
      target: schema.instructorGrants.email,
      set: {
        courseLimit: args.courseLimit,
        grantedBy: args.grantedBy,
        note: args.note ?? null,
        revokedAt: null,
      },
    });
}

export async function revokeGrant(id: string): Promise<boolean> {
  const updated = await db
    .update(schema.instructorGrants)
    .set({ revokedAt: new Date() })
    .where(eq(schema.instructorGrants.id, id))
    .returning({ id: schema.instructorGrants.id });
  return updated.length > 0;
}

export async function getActiveGrantForEmail(
  email: string,
): Promise<{ id: string; courseLimit: number } | null> {
  const [row] = await db
    .select({
      id: schema.instructorGrants.id,
      courseLimit: schema.instructorGrants.courseLimit,
      revokedAt: schema.instructorGrants.revokedAt,
    })
    .from(schema.instructorGrants)
    .where(eq(schema.instructorGrants.email, email.trim().toLowerCase()))
    .limit(1);
  if (!row || row.revokedAt !== null) return null;
  return { id: row.id, courseLimit: row.courseLimit };
}

export type AdminCourseEntry = {
  id: string;
  title: string;
  status: string;
  ownerEmail: string;
  memberCount: number;
  materialCount: number;
  materialBytes: number;
  createdAt: string;
};

export async function listAllCoursesForAdmin(): Promise<AdminCourseEntry[]> {
  const selectedCourses = db
    .select({
      id: schema.courses.id,
      title: schema.courses.title,
      status: schema.courses.status,
      createdAt: schema.courses.createdAt,
      ownerEmail: schema.users.email,
    })
    .from(schema.courses)
    .innerJoin(schema.users, eq(schema.users.id, schema.courses.ownerId))
    .orderBy(desc(schema.courses.createdAt), desc(schema.courses.id))
    .limit(200)
    .as("admin_courses");
  // Aggregate each relation separately and only for the selected courses.
  // Joining raw memberships to raw files would multiply both counts/bytes.
  const members = db
    .select({
      courseId: schema.courseMembers.courseId,
      value: count().as("member_count"),
    })
    .from(schema.courseMembers)
    .innerJoin(
      selectedCourses,
      eq(selectedCourses.id, schema.courseMembers.courseId),
    )
    .groupBy(schema.courseMembers.courseId)
    .as("admin_member_counts");
  const materials = db
    .select({
      courseId: schema.courseMaterials.courseId,
      files: count().as("file_count"),
      bytes: sum(schema.courseMaterials.sizeBytes).as("file_bytes"),
    })
    .from(schema.courseMaterials)
    .innerJoin(
      selectedCourses,
      eq(selectedCourses.id, schema.courseMaterials.courseId),
    )
    .groupBy(schema.courseMaterials.courseId)
    .as("admin_material_counts");
  const rows = await db
    .select({
      course: {
        id: selectedCourses.id,
        title: selectedCourses.title,
        status: selectedCourses.status,
        createdAt: selectedCourses.createdAt,
        ownerEmail: selectedCourses.ownerEmail,
      },
      memberCount: members.value,
      materialCount: materials.files,
      materialBytes: materials.bytes,
    })
    .from(selectedCourses)
    .leftJoin(members, eq(members.courseId, selectedCourses.id))
    .leftJoin(materials, eq(materials.courseId, selectedCourses.id))
    .orderBy(desc(selectedCourses.createdAt), desc(selectedCourses.id));
  return rows.map(({ course, memberCount, materialCount, materialBytes }) => ({
    ...course,
    memberCount: memberCount ?? 0,
    materialCount: materialCount ?? 0,
    materialBytes: Number(materialBytes ?? 0),
    createdAt: course.createdAt.toISOString(),
  }));
}

export async function setCourseStatusAdmin(
  courseId: string,
  status: "active" | "archived",
): Promise<boolean> {
  const updated = await db
    .update(schema.courses)
    .set({ status, updatedAt: new Date() })
    .where(eq(schema.courses.id, courseId))
    .returning({ id: schema.courses.id });
  return updated.length > 0;
}

export type AdminWeekMetrics = {
  aiRequests: number;
  tokens: number;
  activeUsers: number;
  messages: number;
};

export type AdminUsageSnapshot = {
  generatedAt: string;
  week: {
    start: string;
    end: string;
    comparisonEnd: string;
    days: Array<AdminWeekMetrics & { date: string; isFuture: boolean }>;
    current: AdminWeekMetrics;
    previous: AdminWeekMetrics;
  };
  aiCallsToday: number;
  tokensToday: number;
  activeUsersToday: number;
  messagesToday: number;
  totalUsers: number;
  newUsersThisWeek: number;
  totalChats: number;
  courseChats: number;
  totalSessions: number;
  completedSessions: number;
  activeCourses: number;
  courseMembers: number;
  courseStorageBytes: number;
  chatStorageBytes: number;
};

export async function adminUsageSnapshot(): Promise<AdminUsageSnapshot> {
  const now = new Date();
  const dayStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const DAY = 86_400_000;
  const weekStart = new Date(
    dayStart.getTime() - ((now.getUTCDay() + 6) % 7) * DAY,
  );
  const previousStart = new Date(weekStart.getTime() - 7 * DAY);
  const comparisonEnd = new Date(now.getTime() - 7 * DAY);
  const nowIso = now.toISOString();
  const dayStartIso = dayStart.toISOString();
  const weekStartIso = weekStart.toISOString();
  const previousStartIso = previousStart.toISOString();
  const comparisonEndIso = comparisonEnd.toISOString();

  // One statement preserves the transaction-pooler's small connection budget.
  // Read recent events once, aggregating each user/day before reusing them for
  // distinct weekly users and the daily chart. The prior period stops at the
  // same elapsed point in its week, rather than including seven full days.
  // Explicit UTC dates do not depend on the database connection timezone.
  const result = await executeAdminAnalytics(sql`
    with recent_usage as materialized (
      select (${schema.usageEvents.createdAt} at time zone 'UTC')::date as day,
        ${schema.usageEvents.userId} as user_id, count(*) as requests,
        sum(${schema.usageEvents.tokensIn} + ${schema.usageEvents.tokensOut}) as tokens
      from ${schema.usageEvents}
      where ${schema.usageEvents.createdAt} >= ${previousStartIso}::timestamptz
        and ${schema.usageEvents.createdAt} < ${nowIso}::timestamptz
        and (${schema.usageEvents.createdAt} < ${comparisonEndIso}::timestamptz
          or ${schema.usageEvents.createdAt} >= ${weekStartIso}::timestamptz)
      group by 1, 2
    ), recent_messages as materialized (
      select (${schema.chatMessages.createdAt} at time zone 'UTC')::date as day, count(*) as messages
      from ${schema.chatMessages}
      where ${schema.chatMessages.createdAt} >= ${previousStartIso}::timestamptz
        and ${schema.chatMessages.createdAt} < ${nowIso}::timestamptz
        and (${schema.chatMessages.createdAt} < ${comparisonEndIso}::timestamptz
          or ${schema.chatMessages.createdAt} >= ${weekStartIso}::timestamptz)
      group by 1
    ), usage_totals as (
      select
        coalesce(sum(requests) filter (where day = ${dayStartIso}::timestamptz at time zone 'UTC'), 0) as ai_calls_today,
        coalesce(sum(tokens) filter (where day = ${dayStartIso}::timestamptz at time zone 'UTC'), 0) as tokens_today,
        count(distinct user_id) filter (where day = ${dayStartIso}::timestamptz at time zone 'UTC') as active_users_today,
        coalesce(sum(requests) filter (where day >= (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as current_requests,
        coalesce(sum(tokens) filter (where day >= (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as current_tokens,
        count(distinct user_id) filter (where day >= (${weekStartIso}::timestamptz at time zone 'UTC')::date) as current_users,
        coalesce(sum(requests) filter (where day < (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as previous_requests,
        coalesce(sum(tokens) filter (where day < (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as previous_tokens,
        count(distinct user_id) filter (where day < (${weekStartIso}::timestamptz at time zone 'UTC')::date) as previous_users
      from recent_usage
    ), message_totals as (
      select
        coalesce(sum(messages) filter (where day = (${dayStartIso}::timestamptz at time zone 'UTC')::date), 0) as messages_today,
        coalesce(sum(messages) filter (where day >= (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as current_messages,
        coalesce(sum(messages) filter (where day < (${weekStartIso}::timestamptz at time zone 'UTC')::date), 0) as previous_messages
      from recent_messages
    ), daily_usage as (
      select day, sum(requests) as requests, sum(tokens) as tokens, count(*) as users
      from recent_usage where day >= (${weekStartIso}::timestamptz at time zone 'UTC')::date group by day
    ), days as (
      select coalesce(u.day, m.day) as day, coalesce(u.requests, 0) as requests,
        coalesce(u.tokens, 0) as tokens, coalesce(u.users, 0) as users, coalesce(m.messages, 0) as messages
      from daily_usage u full join recent_messages m on m.day = u.day
      where coalesce(u.day, m.day) >= (${weekStartIso}::timestamptz at time zone 'UTC')::date
    )
    select usage_totals.*, message_totals.*,
      (select jsonb_agg(jsonb_build_object('date', to_char(day, 'YYYY-MM-DD'), 'aiRequests', requests, 'tokens', tokens, 'activeUsers', users, 'messages', messages) order by day) from days) as days,
      (select count(*) from ${schema.users}) as total_users,
      (select count(*) from ${schema.users} where ${schema.users.createdAt} >= ${weekStartIso}::timestamptz and ${schema.users.createdAt} < ${nowIso}::timestamptz) as new_users_this_week,
      (select count(*) from ${schema.chats}) as total_chats,
      (select count(*) from ${schema.chats} where ${schema.chats.courseId} is not null) as course_chats,
      (select count(*) from ${schema.sessions}) as total_sessions,
      (select count(*) from ${schema.sessions} where ${schema.sessions.status} = 'completed') as completed_sessions,
      (select count(*) from ${schema.courses} where ${schema.courses.status} = 'active') as active_courses,
      (select count(*) from ${schema.courseMembers}) as course_members,
      (select coalesce(sum(${schema.courseMaterials.sizeBytes}), 0)::bigint from ${schema.courseMaterials}) as course_storage_bytes,
      (select coalesce(sum(${schema.chatAttachments.sizeBytes}), 0)::bigint from ${schema.chatAttachments}) as chat_storage_bytes
    from usage_totals cross join message_totals
  `);
  const row = (result as unknown as Array<Record<string, unknown>>)[0] ?? {};

  const observedDays = new Map(
    ((row.days ?? []) as Array<AdminWeekMetrics & { date: string }>).map(
      (day) => [day.date, day],
    ),
  );
  const metrics = (period: "current" | "previous"): AdminWeekMetrics => ({
    aiRequests: Number(row[`${period}_requests`] ?? 0),
    tokens: Number(row[`${period}_tokens`] ?? 0),
    activeUsers: Number(row[`${period}_users`] ?? 0),
    messages: Number(row[`${period}_messages`] ?? 0),
  });
  return {
    generatedAt: nowIso,
    week: {
      start: weekStartIso,
      end: new Date(weekStart.getTime() + 7 * DAY).toISOString(),
      comparisonEnd: comparisonEndIso,
      current: metrics("current"),
      previous: metrics("previous"),
      days: Array.from({ length: 7 }, (_, index) => {
        const time = weekStart.getTime() + index * DAY;
        const date = new Date(time).toISOString().slice(0, 10);
        return {
          date,
          aiRequests: 0,
          tokens: 0,
          activeUsers: 0,
          messages: 0,
          ...observedDays.get(date),
          isFuture: time > now.getTime(),
        };
      }),
    },
    aiCallsToday: Number(row.ai_calls_today ?? 0),
    tokensToday: Number(row.tokens_today ?? 0),
    activeUsersToday: Number(row.active_users_today ?? 0),
    messagesToday: Number(row.messages_today ?? 0),
    totalUsers: Number(row.total_users ?? 0),
    newUsersThisWeek: Number(row.new_users_this_week ?? 0),
    totalChats: Number(row.total_chats ?? 0),
    courseChats: Number(row.course_chats ?? 0),
    totalSessions: Number(row.total_sessions ?? 0),
    completedSessions: Number(row.completed_sessions ?? 0),
    activeCourses: Number(row.active_courses ?? 0),
    courseMembers: Number(row.course_members ?? 0),
    courseStorageBytes: Number(row.course_storage_bytes ?? 0),
    chatStorageBytes: Number(row.chat_storage_bytes ?? 0),
  };
}
