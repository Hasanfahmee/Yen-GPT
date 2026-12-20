import type { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import { EMBEDDING_MODEL, retrieveCourseChunks } from "@/lib/server/rag";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { beginUsage, deleteUsage, finishUsage } from "@/lib/server/usage";

const TESTS_PER_MINUTE = 10;

const testInput = z.object({
  query: z.string().trim().min(3).max(500),
  materialId: z.string().uuid().optional(),
});

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `course-test:${user.id}`,
    TESTS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = testInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(
      400,
      "bad_request",
      "Type a question of at least 3 characters.",
    );
  }

  // Reject a material id from another course before recording usage or asking
  // the embedding provider to process the question. retrieveCourseChunks
  // repeats this check so non-HTTP callers receive the same isolation.
  if (parsed.data.materialId) {
    const [material] = await db
      .select({ id: schema.courseMaterials.id })
      .from(schema.courseMaterials)
      .where(
        and(
          eq(schema.courseMaterials.id, parsed.data.materialId),
          eq(schema.courseMaterials.courseId, id),
        ),
      )
      .limit(1);
    if (!material) {
      return apiError(404, "not_found", "That material is not in this course.");
    }
  }

  const usageId = await beginUsage({
    userId: user.id,
    kind: "embed",
    model: EMBEDDING_MODEL,
  });
  try {
    const chunks = await retrieveCourseChunks(
      { courseId: id, materialId: parsed.data.materialId },
      parsed.data.query,
      parsed.data.query,
    );
    await finishUsage(usageId, 0, 0);
    return Response.json({
      results: chunks.map((c) => ({
        file: c.fileName,
        page: c.page,
        snippet:
          c.content.length > 320 ? `${c.content.slice(0, 320)}...` : c.content,
      })),
    });
  } catch (err) {
    await deleteUsage(usageId);
    logEvent("course_retrieval_test_failed", {
      courseId: id,
      errorName: errorName(err),
    });
    return apiError(
      502,
      "retrieval_failed",
      "Retrieval hit a snag. Try again.",
    );
  }
}
