import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { guardCourse } from "@/lib/server/course-guard";
import { getSessionDetail } from "@/lib/server/reading";
import { checkCustomLimit } from "@/lib/server/rate-limit";

// Instructors read any session in their course; a student may read their own.
// Loaded on demand so the course page stays at two queries no matter how many
// students have worked through a text.
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await ctx.params;

  const detail = await getSessionDetail(sessionId);
  if (!detail) return apiError(404, "not_found", "That session is gone.");

  const guard = await guardCourse(detail.session.courseId);
  if (!guard.ok) return guard.response;

  if (guard.role !== "instructor" && detail.session.userId !== guard.user.id) {
    return apiError(404, "not_found", "That session is gone.");
  }

  const limit = await checkCustomLimit(`reading-detail:${guard.user.id}`, 60);
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  return Response.json({
    questions: detail.questions,
    pasted: detail.session.pasted,
    status: detail.session.status,
  });
}
