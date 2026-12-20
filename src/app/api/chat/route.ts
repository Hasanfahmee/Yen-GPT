import type { NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { createChat } from "@/lib/server/chats";
import { getCourseAccess } from "@/lib/server/courses";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const CHATS_PER_MINUTE = 12;

const createChatInput = z.object({
  firstMessage: z.string().max(8000).optional(),
  courseId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "unauthorized");

  const limit = await checkCustomLimit(`chatnew:${user.id}`, CHATS_PER_MINUTE);
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);

  const parsed = createChatInput.safeParse(raw ?? {});
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body.";
    return apiError(400, "bad_request", message);
  }

  let courseId: string | null = null;
  if (parsed.data.courseId) {
    const access = await getCourseAccess(parsed.data.courseId, user.id);
    if (!access || access.course.status !== "active") {
      return apiError(404, "not_found", "That course is not available.");
    }
    courseId = access.course.id;
  }

  const id = await createChat(user.id, undefined, courseId);
  if (courseId) logEvent("course_chat_started", { courseId, chatId: id });
  return Response.json({ id });
}
