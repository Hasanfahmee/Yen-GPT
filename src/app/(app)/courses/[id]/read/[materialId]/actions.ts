"use server";

import { redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { getMaterial } from "@/lib/server/course-materials";
import { getCourseAccess, parseReadingConfig } from "@/lib/server/courses";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { startReadingSession } from "@/lib/server/reading";

// Reviewing a finished reading must not disturb it. Starting again is a
// separate, deliberate act that opens a fresh session and leaves the old
// record intact in the portfolio.
export async function startAgainAction(
  courseId: string,
  materialId: string,
): Promise<{ error: string } | never> {
  const user = await getCurrentUser();
  if (!user) return { error: "You need to sign in first." };

  const access = await getCourseAccess(courseId, user.id);
  if (!access) return { error: "You are not in this course." };
  if (!parseReadingConfig(access.course.reading).enabled) {
    return { error: "Reading mode is off for this course." };
  }

  const material = await getMaterial(courseId, materialId);
  if (!material || material.kind !== "reading" || material.status !== "ready") {
    return { error: "That reading is not available." };
  }

  const limit = await checkCustomLimit(`reading-restart:${user.id}`, 10);
  if (!limit.allowed) {
    return { error: "Slow down a moment, then try again." };
  }

  await startReadingSession(courseId, materialId, user.id);
  redirect(`/courses/${courseId}/read/${materialId}`);
}
