"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/server/audit";
import {
  addInvites,
  deleteCourse,
  getCourseAccess,
  parseGuidance,
  regenerateJoinCode,
  removeInstructor,
  removeInvite,
  removeStudent,
  setCourseStatus,
  setMemberRole,
  updateCourseSettings,
  updateGuidance,
  updateReadingConfig,
  type CourseGuidance,
  type CourseRole,
  type CourseRow,
} from "@/lib/server/courses";
import { isFacetKey } from "@/lib/reading";
import {
  addInstructorQuestion,
  deleteReadingQuestion,
  updateReadingQuestion,
} from "@/lib/server/reading";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { classifyInjection } from "@/lib/server/validators";

const MANAGE_ACTIONS_PER_MINUTE = 30;

type ActionResult = { ok: true } | { ok: false; error: string };

async function requireInstructor(
  courseId: string,
): Promise<
  | { ok: true; user: { id: string; email: string }; course: CourseRow }
  | { ok: false; error: string }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You need to sign in first." };

  const access = await getCourseAccess(courseId, user.id);
  if (!access || access.role !== "instructor") {
    return { ok: false, error: "You do not manage this course." };
  }

  const limit = await checkCustomLimit(
    `course-manage:${user.id}`,
    MANAGE_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return { ok: false, error: "Slow down a moment, then try again." };
  }

  return { ok: true, user, course: access.course };
}

// Co-instructors manage the course; they do not get to destroy it or unmake
// each other.
async function requireOwner(
  courseId: string,
): Promise<
  | { ok: true; user: { id: string; email: string }; course: CourseRow }
  | { ok: false; error: string }
> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;
  if (guard.course.ownerId !== guard.user.id) {
    return { ok: false, error: "Only the course owner can do that." };
  }
  return guard;
}

export async function deleteCourseAction(
  courseId: string,
): Promise<{ ok: true } | { error: string }> {
  const guard = await requireOwner(courseId);
  if (!guard.ok) return { error: guard.error };

  if (guard.course.status !== "archived") {
    return { error: "Archive the course first, then delete it." };
  }

  const deleted = await deleteCourse(courseId);
  if (!deleted) return { error: "That course is already gone." };

  logEvent("course_deleted", { courseId });
  revalidatePath("/courses");
  return { ok: true };
}

export async function addInvitesAction(
  courseId: string,
  rawList: string,
): Promise<
  | { ok: true; added: number; invalid: number; overflow: boolean }
  | { ok: false; error: string }
> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const raw = String(rawList ?? "").slice(0, 20000);
  const parts = raw.split(/[\s,;]+/).filter((p) => p.length > 0);
  if (parts.length === 0) {
    return { ok: false, error: "Paste at least one email address." };
  }

  const result = await addInvites(courseId, guard.user.id, parts);
  logEvent("course_invites_added", { courseId, added: result.added });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true, ...result };
}

export async function removeStudentAction(
  courseId: string,
  memberId: string,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const removed = await removeStudent(courseId, memberId);
  if (!removed) return { ok: false, error: "That student is already gone." };
  logEvent("course_member_removed", { courseId });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function setMemberRoleAction(
  courseId: string,
  memberId: string,
  role: CourseRole,
): Promise<ActionResult> {
  const guard = await requireOwner(courseId);
  if (!guard.ok) return guard;
  if (role !== "instructor" && role !== "student") {
    return { ok: false, error: "Invalid role." };
  }

  const changed = await setMemberRole(
    courseId,
    memberId,
    role,
    guard.course.ownerId,
  );
  if (!changed) {
    return { ok: false, error: "They are no longer in this course." };
  }
  logEvent("course_member_role_changed", { courseId, role });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function removeInstructorAction(
  courseId: string,
  memberId: string,
): Promise<ActionResult> {
  const guard = await requireOwner(courseId);
  if (!guard.ok) return guard;

  const removed = await removeInstructor(
    courseId,
    memberId,
    guard.course.ownerId,
  );
  if (!removed) {
    return { ok: false, error: "That instructor is already gone." };
  }
  logEvent("course_instructor_removed", { courseId });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function removeInviteAction(
  courseId: string,
  inviteId: string,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const removed = await removeInvite(courseId, inviteId);
  if (!removed) return { ok: false, error: "That invite is already gone." };
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function regenerateJoinCodeAction(
  courseId: string,
): Promise<{ ok: true; joinCode: string } | { ok: false; error: string }> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const joinCode = await regenerateJoinCode(courseId);
  logEvent("course_join_code_rotated", { courseId });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true, joinCode };
}

export async function setRestrictedAction(
  courseId: string,
  restricted: boolean,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  await updateCourseSettings(courseId, { restricted: Boolean(restricted) });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function setCourseStatusAction(
  courseId: string,
  status: "active" | "archived",
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;
  if (status !== "active" && status !== "archived") {
    return { ok: false, error: "Invalid status." };
  }

  const result = await setCourseStatus(courseId, status);
  if (!result.ok) {
    if (result.error === "limit_reached") {
      return {
        ok: false,
        error:
          "You have reached the course limit. Archive another active course first.",
      };
    }
    if (result.error === "no_grant") {
      return {
        ok: false,
        error: "The course owner no longer has professor access.",
      };
    }
    return { ok: false, error: "That course no longer exists." };
  }
  logEvent("course_status_changed", { courseId, status });
  revalidatePath(`/courses/${courseId}`);
  revalidatePath("/courses");
  return { ok: true };
}

const detailsInput = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(2000),
});

export async function updateDetailsAction(
  courseId: string,
  input: { title: string; description: string },
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const parsed = detailsInput.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Give the course a title between 3 and 120 characters.",
    };
  }

  const injection = classifyInjection(
    `${parsed.data.title}\n${parsed.data.description}`,
  );
  if (injection?.action === "block") {
    return {
      ok: false,
      error:
        "The description contains control text aimed at the AI. Please rephrase in plain language.",
    };
  }

  await updateCourseSettings(courseId, parsed.data);
  revalidatePath(`/courses/${courseId}`);
  revalidatePath("/courses");
  return { ok: true };
}

const guidanceInput = z.object({
  allowReference: z.boolean(),
  allowWorkedExamples: z.boolean(),
  hintDepth: z.enum(["socratic", "moderate", "generous"]),
  tone: z.string().max(200),
  instructions: z.string().max(1500),
});

const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f]", "g");

export async function updateGuidanceAction(
  courseId: string,
  input: CourseGuidance,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return guard;

  const parsed = guidanceInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "Check the guidance fields and try again." };
  }

  const tone = parsed.data.tone.replace(CONTROL_CHARS, " ").trim();
  const instructions = parsed.data.instructions
    .replace(CONTROL_CHARS, " ")
    .trim();

  const injection = classifyInjection(`${tone}\n${instructions}`);
  if (injection?.action === "block") {
    return {
      ok: false,
      error:
        "The instructions contain control text aimed at the AI. Please rephrase in plain language.",
    };
  }

  await updateGuidance(
    courseId,
    parseGuidance({ ...parsed.data, tone, instructions }),
  );
  logEvent("course_guidance_updated", { courseId });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

const readingConfigInput = z.object({
  enabled: z.boolean(),
  probeBudget: z.number().int().min(0).max(5),
  judgmentTurnBudget: z.number().int().min(0).max(12),
  requireBasicBeforeAdvanced: z.boolean(),
  targetCoverage: z.number().min(0).max(1),
  questionCount: z.number().int().min(0).max(30),
});

export async function updateReadingAction(
  courseId: string,
  raw: unknown,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = readingConfigInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "Those reading settings are not valid." };
  }

  await updateReadingConfig(courseId, parsed.data);
  logEvent("course_reading_updated", {
    courseId,
    enabled: parsed.data.enabled,
  });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

const questionEditInput = z.object({
  questionId: z.string().uuid(),
  prompt: z.string().trim().min(10).max(600).optional(),
  enabled: z.boolean().optional(),
});

export async function updateReadingQuestionAction(
  courseId: string,
  raw: unknown,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = questionEditInput.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: "A question needs to be between 10 and 600 characters.",
    };
  }

  if (parsed.data.prompt !== undefined) {
    const injection = classifyInjection(parsed.data.prompt);
    if (injection?.action === "block") {
      return {
        ok: false,
        error: "That wording contains control text aimed at the AI.",
      };
    }
  }

  const updated = await updateReadingQuestion(
    courseId,
    parsed.data.questionId,
    {
      prompt: parsed.data.prompt,
      enabled: parsed.data.enabled,
    },
  );
  if (!updated) return { ok: false, error: "That question no longer exists." };

  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

const questionAddInput = z.object({
  materialId: z.string().uuid(),
  facet: z.string().min(1).max(60),
  prompt: z.string().trim().min(10).max(600),
});

export async function addReadingQuestionAction(
  courseId: string,
  raw: unknown,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return { ok: false, error: guard.error };

  const parsed = questionAddInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "That question is not valid." };
  }
  if (!isFacetKey(parsed.data.facet)) {
    return { ok: false, error: "Pick which kind of question this is." };
  }

  const injection = classifyInjection(parsed.data.prompt);
  if (injection?.action === "block") {
    return {
      ok: false,
      error: "That wording contains control text aimed at the AI.",
    };
  }

  const added = await addInstructorQuestion(
    courseId,
    parsed.data.materialId,
    parsed.data.facet,
    parsed.data.prompt,
  );
  if (!added) {
    return { ok: false, error: "Could not add that question." };
  }
  logEvent("course_reading_question_added", {
    courseId,
    materialId: parsed.data.materialId,
    facet: parsed.data.facet,
  });
  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function deleteReadingQuestionAction(
  courseId: string,
  questionId: string,
): Promise<ActionResult> {
  const guard = await requireInstructor(courseId);
  if (!guard.ok) return { ok: false, error: guard.error };

  const deleted = await deleteReadingQuestion(courseId, questionId);
  if (!deleted) return { ok: false, error: "That question is already gone." };

  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}
