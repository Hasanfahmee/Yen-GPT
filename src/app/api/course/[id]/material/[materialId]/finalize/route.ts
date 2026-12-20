import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import { finalizeMaterialUpload } from "@/lib/server/course-materials";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const FINALIZE_CALLS_PER_MINUTE = 20;

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;

  const limit = await checkCustomLimit(
    `course-upload-finalize:${guard.user.id}`,
    FINALIZE_CALLS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const result = await finalizeMaterialUpload(id, materialId);
  if (!result.ok) {
    return apiError(
      result.reason === "not_found"
        ? 404
        : result.reason === "retryable"
          ? 503
          : 409,
      `upload_${result.reason}`,
      result.error,
    );
  }

  logEvent("course_material_upload_finalized", {
    courseId: id,
    materialId,
    sizeBytes: result.sizeBytes,
  });
  return Response.json({ ok: true, sizeBytes: result.sizeBytes });
}
