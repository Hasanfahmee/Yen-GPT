import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import {
  deleteMaterial,
  setMaterialArchived,
} from "@/lib/server/course-materials";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const MANAGE_ACTIONS_PER_MINUTE = 30;

const patchInput = z.object({ archived: z.boolean() });

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `course-manage:${user.id}`,
    MANAGE_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const result = await deleteMaterial(id, materialId);
  if (!result.ok && result.reason === "not_found") {
    return apiError(404, "not_found", "That file is already gone.");
  }
  if (!result.ok && result.reason === "processing") {
    return apiError(
      409,
      "material_processing",
      "That file is being processed. Try deleting it again in a moment.",
    );
  }
  if (!result.ok) {
    return apiError(
      409,
      "material_in_use",
      `${result.sessions} reading ${
        result.sessions === 1 ? "session" : "sessions"
      } use this file, and deleting it would destroy that work. Archive it instead to hide it from students.`,
    );
  }
  logEvent("course_material_deleted", { courseId: id, materialId });
  return Response.json({ ok: true });
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `course-manage:${user.id}`,
    MANAGE_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = patchInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const updated = await setMaterialArchived(
    id,
    materialId,
    parsed.data.archived,
  );
  if (!updated) {
    return apiError(
      404,
      "not_found",
      "That file is not in a state that can be archived.",
    );
  }
  logEvent("course_material_archived", {
    courseId: id,
    materialId,
    archived: parsed.data.archived,
  });
  return Response.json({ ok: true });
}
