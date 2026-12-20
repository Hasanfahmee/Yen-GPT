"use server";

import { revalidatePath } from "next/cache";

import { getCurrentUser } from "@/lib/auth";
import { logEvent } from "@/lib/server/audit";
import { getCourseByJoinCode, joinCourse } from "@/lib/server/courses";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { ensureUserRow } from "@/lib/server/sessions";

export async function joinCourseAction(
  code: string,
): Promise<{ courseId: string } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "You need to sign in first." };

  const limit = await checkCustomLimit(`course-join:${user.id}`, 10);
  if (!limit.allowed) {
    return { error: "Slow down a moment, then try again." };
  }

  const course = await getCourseByJoinCode(String(code ?? ""));
  if (!course || course.status !== "active") {
    return { error: "That join link is no longer valid." };
  }

  await ensureUserRow(user);
  const result = await joinCourse(course, user);
  if (result === "not_invited") {
    return {
      error:
        "This course is invite only. Ask your instructor to add your email, then try again.",
    };
  }

  logEvent("course_joined", { courseId: course.id, result });
  revalidatePath("/courses");
  return { courseId: course.id };
}
