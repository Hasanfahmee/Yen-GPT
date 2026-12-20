import type { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/server/api-error";
import {
  getCourseAccess,
  type CourseRole,
  type CourseRow,
} from "@/lib/server/courses";

export type CourseGuardOk = {
  ok: true;
  user: { id: string; email: string; name: string | null };
  course: CourseRow;
  role: CourseRole;
};

export type CourseGuardFail = { ok: false; response: NextResponse };

export async function guardCourse(
  courseId: string,
  opts?: { instructor?: boolean },
): Promise<CourseGuardOk | CourseGuardFail> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, response: apiError(401, "unauthorized") };
  }

  const access = await getCourseAccess(courseId, user.id);
  if (!access) {
    return { ok: false, response: apiError(404, "not_found") };
  }
  if (opts?.instructor && access.role !== "instructor") {
    return { ok: false, response: apiError(404, "not_found") };
  }

  return { ok: true, user, course: access.course, role: access.role };
}
