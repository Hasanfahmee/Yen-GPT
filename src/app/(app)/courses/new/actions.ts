"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth";
import { isSubjectSlug } from "@/lib/subjects";
import { logEvent } from "@/lib/server/audit";
import { createCourse } from "@/lib/server/courses";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { ensureUserRow } from "@/lib/server/sessions";
import { classifyInjection } from "@/lib/server/validators";

const courseInput = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(2000),
});

export async function createCourseAction(
  _prev: { error: string } | null,
  formData: FormData,
): Promise<{ error: string } | null> {
  const user = await getCurrentUser();
  if (!user) return { error: "You need to sign in first." };

  const limit = await checkCustomLimit(`course-create:${user.id}`, 5);
  if (!limit.allowed) {
    return { error: "Slow down a moment, then try again." };
  }

  const parsed = courseInput.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
  });
  if (!parsed.success) {
    return { error: "Give the course a title between 3 and 120 characters." };
  }

  const rawSubject = formData.get("subject");
  const subjectSlug = isSubjectSlug(rawSubject) ? rawSubject : "other";

  const injection = classifyInjection(
    `${parsed.data.title}\n${parsed.data.description}`,
  );
  if (injection?.action === "block") {
    return {
      error:
        "The description contains control text aimed at the AI. Please rephrase in plain language.",
    };
  }

  await ensureUserRow(user);
  const result = await createCourse(user, {
    title: parsed.data.title,
    description: parsed.data.description,
    subjectSlug,
  });

  if (!result.ok) {
    if (result.error === "no_grant") {
      return {
        error:
          "Your email does not have professor access yet. Ask the site admin to grant it.",
      };
    }
    return {
      error:
        "You have reached your course limit. Archive an existing course first.",
    };
  }

  logEvent("course_created", { courseId: result.id });
  redirect(`/courses/${result.id}`);
}
