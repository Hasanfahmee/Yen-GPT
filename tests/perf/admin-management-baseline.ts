// Preserved prior three-query management lists for isolated comparison.
import { and, count, desc, eq, inArray, sql, sum } from "drizzle-orm";
import { db, schema } from "@/lib/db";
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
  const grants = await db
    .select()
    .from(schema.instructorGrants)
    .orderBy(desc(schema.instructorGrants.createdAt));
  if (grants.length === 0) return [];

  const emails = grants.map((g) => g.email);
  const accountRows = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.users)
    .where(inArray(sql`lower(${schema.users.email})`, emails));
  const accountByEmail = new Map(
    accountRows.map((u) => [u.email.toLowerCase(), u.id]),
  );

  const ownerIds = [...accountByEmail.values()];
  const courseRows =
    ownerIds.length > 0
      ? await db
          .select({ ownerId: schema.courses.ownerId, value: count() })
          .from(schema.courses)
          .where(
            and(
              inArray(schema.courses.ownerId, ownerIds),
              eq(schema.courses.status, "active"),
            ),
          )
          .groupBy(schema.courses.ownerId)
      : [];
  const coursesByOwner = new Map(courseRows.map((r) => [r.ownerId, r.value]));

  return grants.map((g) => {
    const ownerId = accountByEmail.get(g.email);
    return {
      id: g.id,
      email: g.email,
      courseLimit: g.courseLimit,
      note: g.note,
      revoked: g.revokedAt !== null,
      hasAccount: ownerId !== undefined,
      activeCourses: ownerId ? (coursesByOwner.get(ownerId) ?? 0) : 0,
      createdAt: g.createdAt.toISOString(),
    };
  });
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
  const rows = await db
    .select({
      id: schema.courses.id,
      title: schema.courses.title,
      status: schema.courses.status,
      createdAt: schema.courses.createdAt,
      ownerEmail: schema.users.email,
    })
    .from(schema.courses)
    .innerJoin(schema.users, eq(schema.users.id, schema.courses.ownerId))
    .orderBy(desc(schema.courses.createdAt))
    .limit(200);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r.id);
  const memberRows = await db
    .select({ courseId: schema.courseMembers.courseId, value: count() })
    .from(schema.courseMembers)
    .where(inArray(schema.courseMembers.courseId, ids))
    .groupBy(schema.courseMembers.courseId);
  const membersBy = new Map(memberRows.map((r) => [r.courseId, r.value]));

  const materialRows = await db
    .select({
      courseId: schema.courseMaterials.courseId,
      files: count(),
      bytes: sum(schema.courseMaterials.sizeBytes),
    })
    .from(schema.courseMaterials)
    .where(inArray(schema.courseMaterials.courseId, ids))
    .groupBy(schema.courseMaterials.courseId);
  const materialsBy = new Map(
    materialRows.map((r) => [
      r.courseId,
      { files: r.files, bytes: Number(r.bytes ?? 0) },
    ]),
  );

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    ownerEmail: r.ownerEmail,
    memberCount: membersBy.get(r.id) ?? 0,
    materialCount: materialsBy.get(r.id)?.files ?? 0,
    materialBytes: materialsBy.get(r.id)?.bytes ?? 0,
    createdAt: r.createdAt.toISOString(),
  }));
}
