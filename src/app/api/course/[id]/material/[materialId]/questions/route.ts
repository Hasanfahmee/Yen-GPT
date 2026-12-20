import type { NextRequest } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { guardCourse } from "@/lib/server/course-guard";
import { getMaterial } from "@/lib/server/course-materials";
import { parseReadingConfig } from "@/lib/server/courses";
import {
  advanceReadingGeneration,
  claimReadingGeneration,
  clearGeneratedReadingContentForRegeneration,
  countQuestions,
  parsePageText,
  releaseReadingGeneration,
} from "@/lib/server/reading";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import {
  beginUsage,
  cancelUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { CHAT_MODEL } from "@/lib/server/ai/provider";

export const maxDuration = 60;

const GENERATE_CALLS_PER_MINUTE = 30;

const input = z.object({
  // Clears generated rows first. Instructor-authored questions survive.
  regenerate: z.boolean().optional(),
  // Also drops the brief, so genre and tradition are detected afresh. Use when
  // the detected genre was wrong.
  resetBrief: z.boolean().optional(),
});

// One generation step per call, same polling shape as the material process
// route: the client re-invokes until `done` comes back true.
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `reading-generate:${user.id}`,
    GENERATE_CALLS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  if (!parseReadingConfig(guard.course.reading).enabled) {
    return apiError(
      400,
      "reading_disabled",
      "Turn reading mode on for this course first.",
    );
  }

  const raw: unknown = await req.json().catch(() => ({}));
  const parsed = input.safeParse(raw ?? {});
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const material = await getMaterial(id, materialId);
  if (!material) {
    return apiError(404, "not_found", "That file no longer exists.");
  }
  if (parsePageText(material.pageText).length === 0) {
    return apiError(
      409,
      "no_text",
      "This file was processed before reading mode existed. Delete and re-upload it to generate questions.",
    );
  }

  const destructiveRegeneration = Boolean(
    parsed.data.regenerate || parsed.data.resetBrief,
  );
  let reservedUsageId: string | undefined;
  let claimedAt: Date | undefined;
  if (destructiveRegeneration) {
    claimedAt = (await claimReadingGeneration(materialId)) ?? undefined;
    if (!claimedAt) {
      return apiError(
        409,
        "generation_in_progress",
        "Questions are already being generated for this file.",
      );
    }
    try {
      // Reserve before clearing derived content. Losing the final daily slot
      // must leave the existing brief and questions intact.
      reservedUsageId = await beginUsage({
        userId: user.id,
        kind: "chat",
        model: CHAT_MODEL,
      });
    } catch (err) {
      await releaseReadingGeneration(materialId, claimedAt);
      if (isUsageBudgetExceeded(err)) {
        return apiError(
          429,
          "budget_exceeded",
          "You have used today's AI budget. It resets at midnight UTC.",
        );
      }
      throw err;
    }

    try {
      const cleared = await clearGeneratedReadingContentForRegeneration(
        materialId,
        { resetBrief: Boolean(parsed.data.resetBrief) },
      );
      if (cleared !== "cleared") {
        await cancelUsage(reservedUsageId);
        await releaseReadingGeneration(materialId, claimedAt);
        return cleared === "in_use"
          ? apiError(
              409,
              "material_in_use",
              "This reading already has student work, so its generated questions cannot be replaced.",
            )
          : apiError(404, "not_found", "That file no longer exists.");
      }
      logEvent("reading_questions_cleared", { courseId: id, materialId });
    } catch (err) {
      await cancelUsage(reservedUsageId);
      await releaseReadingGeneration(materialId, claimedAt);
      throw err;
    }
  }

  let phase;
  try {
    phase = await advanceReadingGeneration({
      course: guard.course,
      materialId,
      userId: user.id,
      reservedUsageId,
      claimedAt,
      throwOnFailure: destructiveRegeneration,
    });
  } catch (err) {
    if (isUsageBudgetExceeded(err)) {
      return apiError(
        429,
        "budget_exceeded",
        "You have used today's AI budget. It resets at midnight UTC.",
      );
    }
    throw err;
  }

  return Response.json({
    done: phase === null,
    phase,
    questions: await countQuestions(materialId),
    retryAfterMs: phase === "busy" ? 2500 : undefined,
  });
}
