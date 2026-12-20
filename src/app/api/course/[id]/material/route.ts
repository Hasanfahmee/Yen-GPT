import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import {
  createMaterialForUpload,
  listMaterials,
} from "@/lib/server/course-materials";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const UPLOADS_PER_MINUTE = 10;

const signInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  mediaType: z.string().trim().max(100),
  sizeBytes: z.coerce.number().int().min(1),
  contentHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  kind: z.enum(["reference", "reading"]).default("reference"),
});

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;

  const materials = await listMaterials(id);
  return Response.json({
    materials: materials.map((m) => ({
      id: m.id,
      fileName: m.fileName,
      mediaType: m.mediaType,
      sizeBytes: m.sizeBytes,
      kind: m.kind,
      status: m.status,
      error: m.error,
      chunkCount: m.chunkCount,
      createdAt: m.createdAt.toISOString(),
    })),
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `course-upload:${user.id}`,
    UPLOADS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "upload_rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = signInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid upload request.");
  }

  const result = await createMaterialForUpload({
    courseId: id,
    userId: user.id,
    fileName: parsed.data.fileName,
    mediaType: parsed.data.mediaType,
    sizeBytes: parsed.data.sizeBytes,
    contentHash: parsed.data.contentHash ?? null,
    kind: parsed.data.kind,
  });
  if (!result.ok) {
    return apiError(400, "upload_rejected", result.error);
  }

  logEvent("course_material_upload_signed", {
    courseId: id,
    materialId: result.materialId,
  });
  return Response.json({
    materialId: result.materialId,
    path: result.path,
    token: result.token,
  });
}
