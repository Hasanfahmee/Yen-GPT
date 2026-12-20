import type { NextRequest } from "next/server";
import { z } from "zod";

import {
  listAllCoursesForAdmin,
  setCourseStatusAdmin,
} from "@/lib/server/admin";
import { deleteArchivedCourse } from "@/lib/server/courses";
import { guardAdmin } from "@/lib/server/admin-guard";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const ADMIN_ACTIONS_PER_MINUTE = 30;

const patchInput = z.object({
  id: z.string().uuid(),
  status: z.enum(["active", "archived"]),
});

const deleteInput = z.object({ id: z.string().uuid() });

export async function GET() {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;
  try {
    return Response.json(
      { courses: await listAllCoursesForAdmin() },
      {
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  } catch (error) {
    logEvent("admin_courses_load_failed", { errorName: errorName(error) });
    return apiError(
      503,
      "admin_unavailable",
      "Courses couldn’t be loaded. Please try again.",
    );
  }
}

export async function PATCH(req: NextRequest) {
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
  const parsed = patchInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const updated = await setCourseStatusAdmin(
    parsed.data.id,
    parsed.data.status,
  );
  if (!updated) {
    return apiError(404, "not_found", "That course no longer exists.");
  }
  logEvent("admin_course_status", {
    courseId: parsed.data.id,
    status: parsed.data.status,
  });
  return Response.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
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
  const parsed = deleteInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const result = await deleteArchivedCourse(parsed.data.id);
  if (!result.ok) {
    if (result.reason === "not_archived") {
      return apiError(
        409,
        "not_archived",
        "Archive the course first, then delete it.",
      );
    }
    return apiError(404, "not_found", "That course no longer exists.");
  }

  logEvent("admin_course_deleted", { courseId: parsed.data.id });
  return Response.json({ ok: true });
}
