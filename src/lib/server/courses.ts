import { randomBytes } from "node:crypto";

import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import { purgeCourseStorage } from "@/lib/server/course-materials";

export type CourseRow = typeof schema.courses.$inferSelect;
export type CourseRole = "instructor" | "student";

export type CourseGuidance = {
  allowReference: boolean;
  allowWorkedExamples: boolean;
  hintDepth: "socratic" | "moderate" | "generous";
  tone: string;
  instructions: string;
};

export const DEFAULT_GUIDANCE: CourseGuidance = {
  allowReference: true,
  allowWorkedExamples: false,
  hintDepth: "socratic",
  tone: "",
  instructions: "",
};

const guidanceSchema = z.object({
  allowReference: z.boolean().default(true),
  allowWorkedExamples: z.boolean().default(false),
  hintDepth: z.enum(["socratic", "moderate", "generous"]).default("socratic"),
  tone: z.string().max(200).default(""),
  instructions: z.string().max(1500).default(""),
});

export function parseGuidance(raw: unknown): CourseGuidance {
  const parsed = guidanceSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_GUIDANCE;
}

export type CourseReading = {
  enabled: boolean;
  // Follow-ups allowed after the student's first answer. Without a cap the
  // tutor nags forever on a question the student cannot answer.
  probeBudget: number;
  // The same count for judgment facets, kept separate because a good
  // disagreement runs longer. 0 accepts the first answer and never presses.
  judgmentTurnBudget: number;
  requireBasicBeforeAdvanced: boolean;
  // Share of basic facets that must be covered before advanced ones unlock.
  targetCoverage: number;
  // How many questions to write per reading. 0 means the full set. Kept
  // modest by default: every question can be followed up on, so twenty of
  // them is a very long sitting.
  questionCount: number;
};

export const DEFAULT_READING: CourseReading = {
  enabled: false,
  probeBudget: 2,
  judgmentTurnBudget: 3,
  requireBasicBeforeAdvanced: true,
  targetCoverage: 0.7,
  questionCount: 10,
};

const readingSchema = z.object({
  enabled: z.boolean().default(false),
  probeBudget: z.number().int().min(0).max(5).default(2),
  judgmentTurnBudget: z.number().int().min(0).max(12).default(3),
  requireBasicBeforeAdvanced: z.boolean().default(true),
  targetCoverage: z.number().min(0).max(1).default(0.7),
  questionCount: z.number().int().min(0).max(30).default(10),
});

export function parseReadingConfig(raw: unknown): CourseReading {
  const parsed = readingSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_READING;
}

export async function updateReadingConfig(
  courseId: string,
  reading: CourseReading,
): Promise<void> {
  await db
    .update(schema.courses)
    .set({ reading, updatedAt: new Date() })
    .where(eq(schema.courses.id, courseId));
}

const uuidSchema = z.string().uuid();

function isUuid(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

const JOIN_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function newJoinCode(): string {
  const bytes = randomBytes(8);
  let code = "";
  for (const b of bytes) {
    code += JOIN_CODE_ALPHABET[b % JOIN_CODE_ALPHABET.length];
  }
  return code;
}

export type CreateCourseResult =
  | { ok: true; id: string }
  | { ok: false; error: "no_grant" | "limit_reached" };

export async function createCourse(
  user: { id: string; email: string },
  input: { title: string; description: string; subjectSlug: string },
): Promise<CreateCourseResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await db.transaction(
        async (tx): Promise<CreateCourseResult> => {
          // The user row is a stable, per-owner mutex. Creation and
          // reactivation both hold it while counting active courses, so two
          // requests cannot each observe the same spare slot.
          const [owner] = await tx
            .select({ id: schema.users.id })
            .from(schema.users)
            .where(eq(schema.users.id, user.id))
            .for("update");
          if (!owner) return { ok: false, error: "no_grant" };

          const [grant] = await tx
            .select({
              courseLimit: schema.instructorGrants.courseLimit,
              revokedAt: schema.instructorGrants.revokedAt,
            })
            .from(schema.instructorGrants)
            .where(
              eq(
                schema.instructorGrants.email,
                user.email.trim().toLowerCase(),
              ),
            )
            .limit(1)
            .for("update");
          if (!grant || grant.revokedAt !== null) {
            return { ok: false, error: "no_grant" };
          }

          const [owned] = await tx
            .select({ value: count() })
            .from(schema.courses)
            .where(
              and(
                eq(schema.courses.ownerId, user.id),
                eq(schema.courses.status, "active"),
              ),
            );
          if ((owned?.value ?? 0) >= grant.courseLimit) {
            return { ok: false, error: "limit_reached" };
          }

          const [row] = await tx
            .insert(schema.courses)
            .values({
              ownerId: user.id,
              title: input.title,
              description: input.description,
              subjectSlug: input.subjectSlug,
              joinCode: newJoinCode(),
              guidance: DEFAULT_GUIDANCE,
            })
            .returning({ id: schema.courses.id });
          await tx.insert(schema.courseMembers).values({
            courseId: row.id,
            userId: user.id,
            role: "instructor",
          });
          return { ok: true, id: row.id };
        },
      );
      return result;
    } catch (err) {
      if (attempt === 2) throw err;
    }
  }
  throw new Error("unreachable");
}

export type CourseStatusResult =
  | { ok: true }
  | { ok: false; error: "not_found" | "no_grant" | "limit_reached" };

// Archiving always releases a slot. Restoring an archived course reacquires
// one using the same owner lock as creation. An active-to-active save is a
// no-op for quota purposes, which matters when a form retries its mutation.
export async function setCourseStatus(
  courseId: string,
  status: "active" | "archived",
): Promise<CourseStatusResult> {
  if (!isUuid(courseId)) return { ok: false, error: "not_found" };

  return db.transaction(async (tx) => {
    const [course] = await tx
      .select({
        ownerId: schema.courses.ownerId,
        status: schema.courses.status,
      })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .for("update");
    if (!course) return { ok: false, error: "not_found" } as const;
    if (course.status === status) return { ok: true } as const;

    if (status === "archived") {
      await tx
        .update(schema.courses)
        .set({ status, updatedAt: new Date() })
        .where(eq(schema.courses.id, courseId));
      return { ok: true } as const;
    }

    await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.id, course.ownerId))
      .for("update");
    const [owner] = await tx
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, course.ownerId))
      .limit(1);
    if (!owner) return { ok: false, error: "no_grant" } as const;

    const [grant] = await tx
      .select({
        courseLimit: schema.instructorGrants.courseLimit,
        revokedAt: schema.instructorGrants.revokedAt,
      })
      .from(schema.instructorGrants)
      .where(
        eq(schema.instructorGrants.email, owner.email.trim().toLowerCase()),
      )
      .limit(1)
      .for("update");
    if (!grant || grant.revokedAt !== null) {
      return { ok: false, error: "no_grant" } as const;
    }

    const [active] = await tx
      .select({ value: count() })
      .from(schema.courses)
      .where(
        and(
          eq(schema.courses.ownerId, course.ownerId),
          eq(schema.courses.status, "active"),
        ),
      );
    if ((active?.value ?? 0) >= grant.courseLimit) {
      return { ok: false, error: "limit_reached" } as const;
    }

    await tx
      .update(schema.courses)
      .set({ status, updatedAt: new Date() })
      .where(eq(schema.courses.id, courseId));
    return { ok: true } as const;
  });
}

export type CourseAccess = { course: CourseRow; role: CourseRole };

export async function getCourseAccess(
  courseId: string,
  userId: string,
): Promise<CourseAccess | null> {
  if (!isUuid(courseId)) return null;
  const [course] = await db
    .select()
    .from(schema.courses)
    .where(eq(schema.courses.id, courseId))
    .limit(1);
  if (!course) return null;

  if (course.ownerId === userId) {
    return { course, role: "instructor" };
  }

  const [member] = await db
    .select({ role: schema.courseMembers.role })
    .from(schema.courseMembers)
    .where(
      and(
        eq(schema.courseMembers.courseId, courseId),
        eq(schema.courseMembers.userId, userId),
      ),
    )
    .limit(1);
  if (!member) return null;
  if (course.status !== "active" && member.role !== "instructor") return null;
  return { course, role: member.role };
}

export type CourseListEntry = {
  id: string;
  title: string;
  subjectSlug: string;
  status: string;
  role: CourseRole;
  // Separate from role: a co-instructor teaches a course without owning it,
  // and only owning one counts against the grant limit.
  isOwner: boolean;
  memberCount: number;
  readingEnabled: boolean;
};

export async function listCoursesForUser(
  userId: string,
): Promise<CourseListEntry[]> {
  const memberships = await db
    .select({
      role: schema.courseMembers.role,
      course: {
        id: schema.courses.id,
        title: schema.courses.title,
        subjectSlug: schema.courses.subjectSlug,
        status: schema.courses.status,
        ownerId: schema.courses.ownerId,
        reading: schema.courses.reading,
      },
    })
    .from(schema.courseMembers)
    .innerJoin(
      schema.courses,
      eq(schema.courses.id, schema.courseMembers.courseId),
    )
    .where(eq(schema.courseMembers.userId, userId))
    .orderBy(desc(schema.courses.createdAt));

  const visible = memberships.filter(
    (m) => m.role === "instructor" || m.course.status === "active",
  );
  if (visible.length === 0) return [];

  const ids = visible.map((m) => m.course.id);
  const memberRows = await db
    .select({ courseId: schema.courseMembers.courseId, value: count() })
    .from(schema.courseMembers)
    .where(inArray(schema.courseMembers.courseId, ids))
    .groupBy(schema.courseMembers.courseId);
  const membersBy = new Map(memberRows.map((r) => [r.courseId, r.value]));

  return visible.map((m) => ({
    id: m.course.id,
    title: m.course.title,
    subjectSlug: m.course.subjectSlug,
    status: m.course.status,
    role: m.role,
    isOwner: m.course.ownerId === userId,
    memberCount: membersBy.get(m.course.id) ?? 0,
    readingEnabled: parseReadingConfig(m.course.reading).enabled,
  }));
}

export async function claimInvitesForEmail(
  userId: string,
  email: string,
): Promise<number> {
  const cleaned = email.trim().toLowerCase();
  const pending = await db
    .select({ courseId: schema.courseInvites.courseId })
    .from(schema.courseInvites)
    .where(
      and(
        eq(schema.courseInvites.email, cleaned),
        isNull(schema.courseInvites.acceptedAt),
      ),
    )
    .orderBy(schema.courseInvites.courseId);
  let claimed = 0;
  for (const candidate of pending) {
    claimed += await db.transaction(async (tx) => {
      const [course] = await tx
        .select({ status: schema.courses.status })
        .from(schema.courses)
        .where(eq(schema.courses.id, candidate.courseId))
        .for("update");
      if (!course || course.status !== "active") return 0;
      const [invite] = await tx
        .select({ id: schema.courseInvites.id })
        .from(schema.courseInvites)
        .where(
          and(
            eq(schema.courseInvites.courseId, candidate.courseId),
            eq(schema.courseInvites.email, cleaned),
            isNull(schema.courseInvites.acceptedAt),
          ),
        );
      if (!invite) return 0;
      await tx
        .insert(schema.courseMembers)
        .values({ courseId: candidate.courseId, userId, role: "student" })
        .onConflictDoNothing();
      await tx
        .update(schema.courseInvites)
        .set({ acceptedAt: new Date() })
        .where(eq(schema.courseInvites.id, invite.id));
      return 1;
    });
  }
  return claimed;
}

const emailSchema = z.string().trim().toLowerCase().email().max(200);

export const MAX_INVITES_PER_COURSE = 200;

export type AddInvitesResult = {
  added: number;
  invalid: number;
  overflow: boolean;
};

export async function addInvites(
  courseId: string,
  invitedBy: string,
  rawEmails: string[],
): Promise<AddInvitesResult> {
  const cleaned = new Set<string>();
  let invalid = 0;
  for (const raw of rawEmails) {
    const parsed = emailSchema.safeParse(raw);
    if (parsed.success) cleaned.add(parsed.data);
    else if (raw.trim().length > 0) invalid += 1;
  }
  if (cleaned.size === 0) return { added: 0, invalid, overflow: false };

  return db.transaction(async (tx) => {
    const [course] = await tx
      .select({ id: schema.courses.id })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .for("update");
    if (!course) return { added: 0, invalid, overflow: false };
    const existing = await tx
      .select({ email: schema.courseInvites.email })
      .from(schema.courseInvites)
      .where(eq(schema.courseInvites.courseId, courseId));
    const existingEmails = new Set(existing.map((i) => i.email));
    let room = Math.max(0, MAX_INVITES_PER_COURSE - existing.length);
    const toAdd = [...cleaned].filter((email) => {
      if (existingEmails.has(email)) return true;
      if (room <= 0) return false;
      room -= 1;
      return true;
    });
    if (toAdd.length === 0) return { added: 0, invalid, overflow: true };
    const invited = await tx
      .insert(schema.courseInvites)
      .values(toAdd.map((email) => ({ courseId, email, invitedBy })))
      .onConflictDoUpdate({
        target: [schema.courseInvites.courseId, schema.courseInvites.email],
        set: { acceptedAt: null, invitedBy, createdAt: new Date() },
      })
      .returning({ id: schema.courseInvites.id });
    return {
      added: invited.length,
      invalid,
      overflow: toAdd.length < cleaned.size,
    };
  });
}

export type RosterEntry = {
  id: string;
  // Membership row id. userId is separate because the owner is identified by
  // courses.ownerId and must stay recognisable in the roster.
  userId: string;
  email: string;
  displayName: string | null;
  role: CourseRole;
  joinedAt: string;
};

export type PendingInvite = { id: string; email: string; createdAt: string };

export async function listRoster(courseId: string): Promise<{
  members: RosterEntry[];
  invites: PendingInvite[];
}> {
  const members = await db
    .select({
      id: schema.courseMembers.id,
      userId: schema.courseMembers.userId,
      role: schema.courseMembers.role,
      createdAt: schema.courseMembers.createdAt,
      email: schema.users.email,
      displayName: schema.users.displayName,
    })
    .from(schema.courseMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.courseMembers.userId))
    .where(eq(schema.courseMembers.courseId, courseId))
    .orderBy(desc(schema.courseMembers.createdAt));

  const invites = await db
    .select()
    .from(schema.courseInvites)
    .where(
      and(
        eq(schema.courseInvites.courseId, courseId),
        isNull(schema.courseInvites.acceptedAt),
      ),
    )
    .orderBy(desc(schema.courseInvites.createdAt));

  return {
    members: members.map((m) => ({
      id: m.id,
      userId: m.userId,
      email: m.email,
      displayName: m.displayName,
      role: m.role,
      joinedAt: m.createdAt.toISOString(),
    })),
    invites: invites.map((i) => ({
      id: i.id,
      email: i.email,
      createdAt: i.createdAt.toISOString(),
    })),
  };
}

export async function removeStudent(
  courseId: string,
  memberId: string,
): Promise<boolean> {
  if (!isUuid(memberId)) return false;
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.courses.id })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .for("update");
    const deleted = await tx
      .delete(schema.courseMembers)
      .where(
        and(
          eq(schema.courseMembers.id, memberId),
          eq(schema.courseMembers.courseId, courseId),
          eq(schema.courseMembers.role, "student"),
        ),
      )
      .returning({ userId: schema.courseMembers.userId });
    if (deleted.length === 0) return false;
    await tx
      .delete(schema.courseInvites)
      .where(
        and(
          eq(schema.courseInvites.courseId, courseId),
          sql`${schema.courseInvites.email} in (select lower(email) from public.users where id = ${deleted[0].userId}::uuid)`,
        ),
      );
    return true;
  });
}

// The owner is excluded in SQL, not in the caller: demoting them would leave a
// course whose ownerId still points at them, which getCourseAccess honours
// anyway. Easier to trust when the query cannot express the bad case.
export async function setMemberRole(
  courseId: string,
  memberId: string,
  role: CourseRole,
  ownerId: string,
): Promise<boolean> {
  if (!isUuid(memberId)) return false;
  const updated = await db
    .update(schema.courseMembers)
    .set({ role })
    .where(
      and(
        eq(schema.courseMembers.id, memberId),
        eq(schema.courseMembers.courseId, courseId),
        ne(schema.courseMembers.userId, ownerId),
      ),
    )
    .returning({ id: schema.courseMembers.id });
  return updated.length > 0;
}

export type CourseInstructor = {
  memberId: string;
  email: string;
  displayName: string | null;
};

export async function listCourseInstructors(
  courseId: string,
): Promise<CourseInstructor[]> {
  if (!isUuid(courseId)) return [];

  const [course] = await db
    .select({ ownerId: schema.courses.ownerId })
    .from(schema.courses)
    .where(eq(schema.courses.id, courseId))
    .limit(1);
  if (!course) return [];

  const rows = await db
    .select({
      memberId: schema.courseMembers.id,
      email: schema.users.email,
      displayName: schema.users.displayName,
    })
    .from(schema.courseMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.courseMembers.userId))
    .where(
      and(
        eq(schema.courseMembers.courseId, courseId),
        eq(schema.courseMembers.role, "instructor"),
        ne(schema.courseMembers.userId, course.ownerId),
      ),
    )
    .orderBy(desc(schema.courseMembers.createdAt));

  return rows;
}

export type TransferResult =
  | {
      ok: true;
      newOwnerEmail: string;
      // What happened to the incoming owner's create-a-course allowance, so
      // the admin sees the side effect they just caused.
      grantCreated: boolean;
      grantRevoked: boolean;
    }
  | { ok: false; error: string };

// The create-a-course slot follows the course: the outgoing owner loses one,
// the incoming owner gains one. Without that an owner could hand a course off,
// find themselves back under their limit, and create another indefinitely.
export async function transferOwnership(
  courseId: string,
  memberId: string,
  grantedBy: string,
): Promise<TransferResult> {
  if (!isUuid(courseId) || !isUuid(memberId)) {
    return { ok: false, error: "That course no longer exists." };
  }

  return db.transaction(async (tx) => {
    const [course] = await tx
      .select({
        ownerId: schema.courses.ownerId,
        status: schema.courses.status,
      })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .limit(1)
      .for("update");
    if (!course) return { ok: false, error: "That course no longer exists." };

    const [member] = await tx
      .select({
        userId: schema.courseMembers.userId,
        role: schema.courseMembers.role,
      })
      .from(schema.courseMembers)
      .where(
        and(
          eq(schema.courseMembers.id, memberId),
          eq(schema.courseMembers.courseId, courseId),
        ),
      )
      .limit(1);

    if (!member) {
      return { ok: false, error: "They are no longer in this course." };
    }
    if (member.role !== "instructor") {
      return {
        ok: false,
        error: "Only an instructor can take over this course.",
      };
    }
    if (member.userId === course.ownerId) {
      return { ok: false, error: "They already own this course." };
    }

    // Lock owners in a stable order. This is the same mutex used by course
    // creation/reactivation, so ownership changes cannot race quota checks.
    for (const ownerId of [course.ownerId, member.userId].sort()) {
      await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.id, ownerId))
        .for("update");
    }

    const people = await tx
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(inArray(schema.users.id, [course.ownerId, member.userId]));
    const emailById = new Map(
      people.map((p) => [p.id, p.email.trim().toLowerCase()]),
    );
    const outgoingEmail = emailById.get(course.ownerId);
    const incomingEmail = emailById.get(member.userId);
    if (!incomingEmail) {
      return { ok: false, error: "They are no longer in this course." };
    }

    // Matching on ownerId as well as id makes this a compare-and-swap: if
    // ownership moved while this ran, nothing changes.
    const updated = await tx
      .update(schema.courses)
      .set({ ownerId: member.userId, updatedAt: new Date() })
      .where(
        and(
          eq(schema.courses.id, courseId),
          eq(schema.courses.ownerId, course.ownerId),
        ),
      )
      .returning({ id: schema.courses.id });

    if (updated.length === 0) {
      return { ok: false, error: "Someone else just moved this course." };
    }

    await tx
      .insert(schema.courseMembers)
      .values({
        courseId,
        userId: course.ownerId,
        role: "instructor",
      })
      .onConflictDoUpdate({
        target: [schema.courseMembers.courseId, schema.courseMembers.userId],
        set: { role: "instructor" },
      });

    // An archived course occupies no active-course slot. Keep grant movement
    // tied to active ownership so archive/restore is the only lifecycle that
    // changes a user's active allowance outside an explicit admin transfer.
    if (course.status === "active" && outgoingEmail) {
      await tx
        .update(schema.instructorGrants)
        .set({
          courseLimit: sql`greatest(${schema.instructorGrants.courseLimit} - 1, 0)`,
        })
        .where(eq(schema.instructorGrants.email, outgoingEmail));
    }

    const [incomingGrant] =
      course.status === "active"
        ? await tx
            .select({
              id: schema.instructorGrants.id,
              revokedAt: schema.instructorGrants.revokedAt,
            })
            .from(schema.instructorGrants)
            .where(eq(schema.instructorGrants.email, incomingEmail))
            .limit(1)
            .for("update")
        : [undefined];

    if (course.status === "active" && incomingGrant) {
      // revokedAt is left alone on purpose. Taking on a course must not
      // quietly restore access an admin deliberately took away.
      await tx
        .update(schema.instructorGrants)
        .set({
          courseLimit: sql`least(${schema.instructorGrants.courseLimit} + 1, 32767)`,
        })
        .where(eq(schema.instructorGrants.id, incomingGrant.id));
    } else if (course.status === "active") {
      await tx.insert(schema.instructorGrants).values({
        email: incomingEmail,
        courseLimit: 1,
        grantedBy,
      });
    }

    return {
      ok: true,
      newOwnerEmail: incomingEmail,
      grantCreated: course.status === "active" && !incomingGrant,
      grantRevoked:
        course.status === "active" && incomingGrant?.revokedAt != null,
    };
  });
}

// Separate from removeStudent: any instructor may remove a student, only the
// owner may remove an instructor.
export async function removeInstructor(
  courseId: string,
  memberId: string,
  ownerId: string,
): Promise<boolean> {
  if (!isUuid(memberId)) return false;
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.courses.id })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .for("update");
    const deleted = await tx
      .delete(schema.courseMembers)
      .where(
        and(
          eq(schema.courseMembers.id, memberId),
          eq(schema.courseMembers.courseId, courseId),
          eq(schema.courseMembers.role, "instructor"),
          ne(schema.courseMembers.userId, ownerId),
        ),
      )
      .returning({ userId: schema.courseMembers.userId });
    if (deleted.length === 0) return false;
    await tx
      .delete(schema.courseInvites)
      .where(
        and(
          eq(schema.courseInvites.courseId, courseId),
          sql`${schema.courseInvites.email} in (select lower(email) from public.users where id = ${deleted[0].userId}::uuid)`,
        ),
      );
    return true;
  });
}

export async function removeInvite(
  courseId: string,
  inviteId: string,
): Promise<boolean> {
  if (!isUuid(inviteId)) return false;
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.courses.id })
      .from(schema.courses)
      .where(eq(schema.courses.id, courseId))
      .for("update");
    const deleted = await tx
      .delete(schema.courseInvites)
      .where(
        and(
          eq(schema.courseInvites.id, inviteId),
          eq(schema.courseInvites.courseId, courseId),
        ),
      )
      .returning({ id: schema.courseInvites.id });
    return deleted.length > 0;
  });
}

export async function regenerateJoinCode(courseId: string): Promise<string> {
  const code = newJoinCode();
  await db
    .update(schema.courses)
    .set({ joinCode: code, updatedAt: new Date() })
    .where(eq(schema.courses.id, courseId));
  return code;
}

export async function updateCourseSettings(
  courseId: string,
  patch: {
    title?: string;
    description?: string;
    restricted?: boolean;
  },
): Promise<void> {
  await db
    .update(schema.courses)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.courses.id, courseId));
}

export async function updateGuidance(
  courseId: string,
  guidance: CourseGuidance,
): Promise<void> {
  await db
    .update(schema.courses)
    .set({ guidance, updatedAt: new Date() })
    .where(eq(schema.courses.id, courseId));
}

// The archive-first rule an owner already goes through, applied to admins.
export async function deleteArchivedCourse(
  courseId: string,
): Promise<{ ok: true } | { ok: false; reason: "not_found" | "not_archived" }> {
  if (!isUuid(courseId)) return { ok: false, reason: "not_found" };

  const [course] = await db
    .select({ status: schema.courses.status })
    .from(schema.courses)
    .where(eq(schema.courses.id, courseId))
    .limit(1);

  if (!course) return { ok: false, reason: "not_found" };
  if (course.status !== "archived")
    return { ok: false, reason: "not_archived" };

  const deleted = await deleteCourse(courseId);
  return deleted ? { ok: true } : { ok: false, reason: "not_found" };
}

export async function deleteCourse(courseId: string): Promise<boolean> {
  await purgeCourseStorage(courseId);
  const deleted = await db
    .delete(schema.courses)
    .where(eq(schema.courses.id, courseId))
    .returning({ id: schema.courses.id });
  return deleted.length > 0;
}

export type CourseStats = {
  students: number;
  chats: number;
  activeStudentsThisWeek: number;
  messagesThisWeek: number;
  // Every other number here is about chat.
  readingsFinished: number;
  readingStudents: number;
};

export async function getCourseStats(courseId: string): Promise<CourseStats> {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);

  const [studentRows, chatRows, weekRows] = await Promise.all([
    db
      .select({ value: count() })
      .from(schema.courseMembers)
      .where(
        and(
          eq(schema.courseMembers.courseId, courseId),
          eq(schema.courseMembers.role, "student"),
        ),
      ),
    db
      .select({ value: count() })
      .from(schema.chats)
      .where(eq(schema.chats.courseId, courseId)),
    db
      .select({
        messages: count(),
        users: countDistinct(schema.chats.userId),
      })
      .from(schema.chatMessages)
      .innerJoin(schema.chats, eq(schema.chats.id, schema.chatMessages.chatId))
      .where(
        and(
          eq(schema.chats.courseId, courseId),
          gte(schema.chatMessages.createdAt, weekAgo),
        ),
      ),
  ]);

  // After the Promise.all, not inside it: the pool is three wide and that
  // fan-out already fills it. A fourth parallel query is how the wedge starts.
  const readingRows = await db
    .select({
      sessions: count(),
      users: countDistinct(schema.readingSessions.userId),
    })
    .from(schema.readingSessions)
    .where(
      and(
        eq(schema.readingSessions.courseId, courseId),
        eq(schema.readingSessions.status, "completed"),
      ),
    );

  return {
    students: studentRows[0]?.value ?? 0,
    chats: chatRows[0]?.value ?? 0,
    activeStudentsThisWeek: weekRows[0]?.users ?? 0,
    messagesThisWeek: weekRows[0]?.messages ?? 0,
    readingsFinished: readingRows[0]?.sessions ?? 0,
    readingStudents: readingRows[0]?.users ?? 0,
  };
}

export async function getCourseByJoinCode(
  code: string,
): Promise<CourseRow | null> {
  const cleaned = code.trim().toLowerCase();
  if (cleaned.length === 0 || cleaned.length > 32) return null;
  const [course] = await db
    .select()
    .from(schema.courses)
    .where(eq(schema.courses.joinCode, cleaned))
    .limit(1);
  return course ?? null;
}

export type JoinResult = "joined" | "already_member" | "not_invited";

export async function joinCourse(
  course: CourseRow,
  user: { id: string; email: string },
): Promise<JoinResult> {
  const email = user.email.trim().toLowerCase();

  return db.transaction(async (tx) => {
    const [currentCourse] = await tx
      .select()
      .from(schema.courses)
      .where(eq(schema.courses.id, course.id))
      .for("update");
    if (!currentCourse || currentCourse.status !== "active")
      return "not_invited";
    const [existing] = await tx
      .select({ id: schema.courseMembers.id })
      .from(schema.courseMembers)
      .where(
        and(
          eq(schema.courseMembers.courseId, course.id),
          eq(schema.courseMembers.userId, user.id),
        ),
      )
      .limit(1);
    if (existing) return "already_member";
    const [invite] = await tx
      .select({ id: schema.courseInvites.id })
      .from(schema.courseInvites)
      .where(
        and(
          eq(schema.courseInvites.courseId, course.id),
          eq(schema.courseInvites.email, email),
          isNull(schema.courseInvites.acceptedAt),
        ),
      )
      .limit(1);
    if (currentCourse.restricted && !invite) return "not_invited";
    await tx
      .insert(schema.courseMembers)
      .values({ courseId: course.id, userId: user.id, role: "student" })
      .onConflictDoNothing();
    if (invite) {
      await tx
        .update(schema.courseInvites)
        .set({ acceptedAt: new Date() })
        .where(eq(schema.courseInvites.id, invite.id));
    }
    return "joined";
  });
}
