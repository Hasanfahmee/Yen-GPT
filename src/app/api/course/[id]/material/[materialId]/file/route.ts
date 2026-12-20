import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { guardCourse } from "@/lib/server/course-guard";
import {
  createMaterialSignedUrl,
  getMaterial,
  MATERIAL_URL_TTL_SECONDS,
} from "@/lib/server/course-materials";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const FILE_REQUESTS_PER_MINUTE = 30;

// Any course member, students included: this is what the reading-mode viewer
// loads. The signed URL points at Supabase directly, so the bytes never pass
// through this function.
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id);
  if (!guard.ok) return guard.response;

  const limit = await checkCustomLimit(
    `material-file:${guard.user.id}`,
    FILE_REQUESTS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const material = await getMaterial(id, materialId);
  if (!material) {
    return apiError(404, "not_found", "That file no longer exists.");
  }
  if (material.status !== "ready" && guard.role !== "instructor") {
    return apiError(404, "not_found", "That file is not available.");
  }

  const url = await createMaterialSignedUrl(material.storagePath);
  if (!url) {
    return apiError(502, "sign_failed", "Could not open that file.");
  }

  return Response.json({
    url,
    fileName: material.fileName,
    mediaType: material.mediaType,
    expiresInSeconds: MATERIAL_URL_TTL_SECONDS,
  });
}
