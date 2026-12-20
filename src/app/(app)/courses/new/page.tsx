import { redirect } from "next/navigation";

import { HeroItem, HeroReveal } from "@/components/onboarding/hero-reveal";
import { ShellContent } from "@/components/shell/app-shell";
import { getCurrentUser } from "@/lib/auth";
import { getActiveGrantForEmail } from "@/lib/server/admin";

import { NewCourseForm } from "./new-course-form";

export const metadata = { title: "Create a course" };

export default async function NewCoursePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/courses/new");

  const grant = await getActiveGrantForEmail(user.email);
  if (!grant) redirect("/courses");

  return (
    <ShellContent>
      <div className="mx-auto w-full max-w-[720px]">
        <HeroReveal>
          <HeroItem variant="fadeUp">
            <div className="glass flex flex-col gap-6 rounded-[var(--radius-lg)] p-[var(--space-6)] sm:p-[var(--space-8)]">
              <header className="flex flex-col gap-3">
                <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
                  New course
                </div>
                <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
                  Set up your course.
                </h1>
                <p className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
                  Name it, describe it for your students, then upload materials
                  and invite them from the course page. Yen GPT will guide their
                  thinking with your materials, and still never hand out
                  answers.
                </p>
              </header>

              <NewCourseForm />
            </div>
          </HeroItem>
        </HeroReveal>
      </div>
    </ShellContent>
  );
}
