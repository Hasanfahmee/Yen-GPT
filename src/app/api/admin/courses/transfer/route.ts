import type { NextRequest } from "next/server";
import { z } from "zod";

import { guardAdmin } from "@/lib/server/admin-guard";
import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { listCourseInstructors, transferOwnership } from "@/lib/server/courses";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const ADMIN_ACTIONS_PER_MINUTE = 30;

const postInput = z.object({
  courseId: z.string().uuid(),
  memberId: z.string().uuid(),
});

export async function GET(req: NextRequest) {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;

  const courseId = req.nextUrl.searchParams.get("courseId") ?? "";
  if (!z.string().uuid().safeParse(courseId).success) {
    return apiError(400, "bad_request", "Invalid course id.");
  }

  const instructors = await listCourseInstructors(courseId);
  return Response.json({ instructors });
}

export async function POST(req: NextRequest) {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `admin:${user.id}`,
    ADMIN_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = postInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const result = await transferOwnership(
    parsed.data.courseId,
    parsed.data.memberId,
    user.id,
  );
  if (!result.ok) {
    return apiError(409, "transfer_failed", result.error);
  }

  logEvent("admin_course_transferred", {
    courseId: parsed.data.courseId,
    grantCreated: result.grantCreated,
  });
  return Response.json(result);
}
