import Link from "next/link";
import { redirect } from "next/navigation";

import { HeroItem, HeroReveal } from "@/components/onboarding/hero-reveal";
import { ShellContent } from "@/components/shell/app-shell";
import { LinkButton } from "@/components/ui/button";
import { SpotIllustration } from "@/components/ui/spot-illustration";
import { getCurrentUser } from "@/lib/auth";
import { getActiveGrantForEmail } from "@/lib/server/admin";
import { claimInvitesForEmail, listCoursesForUser } from "@/lib/server/courses";
import { ensureUserRow } from "@/lib/server/sessions";
import { subjectLabel } from "@/lib/subjects";

import { JoinCourseForm } from "./join-course-form";

export const metadata = { title: "Courses" };

export default async function CoursesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/courses");

  await ensureUserRow(user);
  await claimInvitesForEmail(user.id, user.email);

  const [courses, grant] = await Promise.all([
    listCoursesForUser(user.id),
    getActiveGrantForEmail(user.email),
  ]);

  const activeOwned = courses.filter(
    (c) => c.isOwner && c.status === "active",
  ).length;
  const canCreate = grant !== null && activeOwned < grant.courseLimit;
  const activeCourses = courses.filter((course) => course.status === "active");
  const archivedCourses = courses.filter(
    (course) => course.status === "archived",
  );

  return (
    <ShellContent>
      <HeroReveal className="mx-auto flex w-full max-w-[1040px] flex-col gap-8">
        <HeroItem variant="fadeUp">
          <header className="flex flex-col gap-3">
            <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
              Courses
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.025em] text-[color:var(--mint-900)]">
                Your courses
              </h1>
              {canCreate && (
                <LinkButton href="/courses/new" size="md">
                  Create a course
                </LinkButton>
              )}
            </div>
            <p
              className="text-[length:var(--text-base)] leading-relaxed text-[color:var(--color-ink-muted)]"
              style={{ maxWidth: "var(--reading-max)" }}
            >
              Open a course for its materials and conversations, with Reading
              activities where your instructor enables them. You can use Guided
              without joining a course.
            </p>
          </header>
        </HeroItem>

        {courses.length === 0 ? (
          <HeroItem variant="fadeUp">
            <div className="glass flex flex-col items-center gap-5 rounded-[var(--radius-lg)] px-5 py-9 text-center sm:px-10">
              <SpotIllustration kind="compass" />
              <div className="flex max-w-[48ch] flex-col gap-2">
                <h2 className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
                  Start with an invitation
                </h2>
                <p className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
                  Ask your instructor for a course link or code. If they invited
                  your email, the course will appear here when you sign in.
                </p>
              </div>
              <div className="w-full max-w-[560px] rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4 sm:p-5">
                <JoinCourseForm />
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {canCreate && (
                  <LinkButton href="/courses/new">Create a course</LinkButton>
                )}
                <LinkButton href="/session/new" variant="ghost">
                  Try Guided on your own
                </LinkButton>
              </div>
              <p className="max-w-[48ch] text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                Reading opens after you join a course that has reading mode on.
              </p>
            </div>
          </HeroItem>
        ) : (
          <HeroItem variant="fadeUp">
            <div className="flex flex-col gap-7">
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <h2 className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
                    Active{" "}
                    <span className="text-[color:var(--color-ink-subtle)]">
                      {activeCourses.length}
                    </span>
                  </h2>
                  <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                    Have another invite? Enter its code below.
                  </span>
                </div>
                <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {activeCourses.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={`/courses/${c.id}`}
                        className="glass group flex h-full min-h-[152px] flex-col gap-4 rounded-[var(--radius-lg)] p-5 transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
                            {subjectLabel(c.subjectSlug)}
                          </span>
                          <span className="rounded-full bg-[color:var(--mint-100)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]">
                            {c.role === "instructor" ? "Instructor" : "Student"}
                          </span>
                        </div>
                        <h3 className="line-clamp-2 text-[length:var(--text-lg)] leading-snug font-semibold text-[color:var(--color-ink)]">
                          {c.title}
                        </h3>
                        <div className="mt-auto flex items-center gap-2 pt-1 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                          <span>
                            {c.memberCount}{" "}
                            {c.memberCount === 1 ? "member" : "members"}
                          </span>
                          {c.readingEnabled && (
                            <span className="rounded-full bg-[color:var(--lavender-100)] px-2 py-0.5 font-semibold text-[color:var(--lavender-800)]">
                              Reading on
                            </span>
                          )}
                          <span className="ml-auto font-semibold text-[color:var(--mint-700)] group-hover:underline">
                            Open course &rarr;
                          </span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                {activeCourses.length === 0 && (
                  <p className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
                    You have no active courses. Open an archived course to
                    reactivate it, or use a new join link below.
                  </p>
                )}
              </div>
              {archivedCourses.length > 0 && (
                <div className="flex flex-col gap-3">
                  <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink-muted)]">
                    Archived {archivedCourses.length}
                  </h2>
                  <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {archivedCourses.map((c) => (
                      <li key={c.id}>
                        <Link
                          href={`/courses/${c.id}`}
                          className="glass flex items-center justify-between gap-3 rounded-[var(--radius-md)] p-4 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)] hover:text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]"
                        >
                          <span className="min-w-0 truncate">{c.title}</span>
                          <span className="shrink-0 text-[length:var(--text-xs)]">
                            View &rarr;
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="max-w-[560px] rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4">
                <JoinCourseForm />
              </div>
            </div>
          </HeroItem>
        )}
      </HeroReveal>
    </ShellContent>
  );
}
