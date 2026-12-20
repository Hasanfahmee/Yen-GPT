// Preserved pre-weekly-analytics baseline for isolated performance comparisons.
import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";

export type AdminUsageSnapshot = {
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
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);

  // Raw execute params skip drizzle's driver mapping, so dates must go over
  // as ISO strings — postgres.js rejects Date instances on this path.
  const dayStartIso = dayStart.toISOString();
  const weekAgoIso = weekAgo.toISOString();

  // One statement instead of nine concurrent ones: bursts of parallel queries
  // can wedge Supavisor's transaction pooler (porsager/postgres#970), and this
  // page was the only place in the app producing such a burst.
  const result = await db.execute(sql`
    select
      (select count(*)::int from ${schema.usageEvents} where ${schema.usageEvents.createdAt} >= ${dayStartIso}::timestamptz) as ai_calls_today,
      (select coalesce(sum(${schema.usageEvents.tokensIn} + ${schema.usageEvents.tokensOut}), 0)::bigint from ${schema.usageEvents} where ${schema.usageEvents.createdAt} >= ${dayStartIso}::timestamptz) as tokens_today,
      (select count(distinct ${schema.usageEvents.userId})::int from ${schema.usageEvents} where ${schema.usageEvents.createdAt} >= ${dayStartIso}::timestamptz) as active_users_today,
      (select count(*)::int from ${schema.chatMessages} where ${schema.chatMessages.createdAt} >= ${dayStartIso}::timestamptz) as messages_today,
      (select count(*)::int from ${schema.users}) as total_users,
      (select count(*)::int from ${schema.users} where ${schema.users.createdAt} >= ${weekAgoIso}::timestamptz) as new_users_this_week,
      (select count(*)::int from ${schema.chats}) as total_chats,
      (select count(*)::int from ${schema.chats} where ${schema.chats.courseId} is not null) as course_chats,
      (select count(*)::int from ${schema.sessions}) as total_sessions,
      (select count(*)::int from ${schema.sessions} where ${schema.sessions.status} = 'completed') as completed_sessions,
      (select count(*)::int from ${schema.courses} where ${schema.courses.status} = 'active') as active_courses,
      (select count(*)::int from ${schema.courseMembers}) as course_members,
      (select coalesce(sum(${schema.courseMaterials.sizeBytes}), 0)::bigint from ${schema.courseMaterials}) as course_storage_bytes,
      (select coalesce(sum(${schema.chatAttachments.sizeBytes}), 0)::bigint from ${schema.chatAttachments}) as chat_storage_bytes
  `);
  const row = (result as unknown as Array<Record<string, unknown>>)[0] ?? {};

  return {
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
