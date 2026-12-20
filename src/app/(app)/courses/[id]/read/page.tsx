import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ShellContent } from "@/components/shell/app-shell";
import { getCurrentUser } from "@/lib/auth";
import { listMaterialSummaries } from "@/lib/server/course-materials";
import { getCourseAccess, parseReadingConfig } from "@/lib/server/courses";
import { getLearningAvailability } from "@/lib/server/learning-availability";
import {
  countQuestionsForMaterials,
  listProgressForUser,
} from "@/lib/server/reading";
import { ReadingUnavailable } from "./reading-unavailable";

export const metadata = { title: "Reading" };

export default async function ReadingPickerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/auth/sign-in?next=/courses/${id}/read`);

  const access = await getCourseAccess(id, user.id);
  if (!access) notFound();
  if (!parseReadingConfig(access.course.reading).enabled) {
    return (
      <ReadingUnavailable
        courseId={id}
        title="Reading is not enabled here"
        description="Your instructor has not turned on Reading for this course. You can still use its materials in a course conversation."
        canChat={access.course.status === "active"}
      />
    );
  }

  const materials = await listMaterialSummaries(id, "reading");
  const ready = materials.filter((m) => m.status === "ready");
  const [countBy, progress, availability] = await Promise.all([
    countQuestionsForMaterials(
      ready.map((m) => m.id),
      { enabledOnly: true },
    ),
    listProgressForUser(id, user.id),
    getLearningAvailability(user.id),
  ]);
  const progressBy = new Map(progress.map((p) => [p.materialId, p]));

  const readable = ready.filter((m) => (countBy.get(m.id) ?? 0) > 0);
  const otherCourses = availability.readingCourses.filter(
    (course) => course.id !== id,
  );
  const processing = materials.some((m) => m.status === "processing");
  const emptyTitle =
    ready.length > 0
      ? "Questions are being prepared"
      : processing
        ? "A text is being prepared"
        : "No readings assigned yet";
  const emptyDescription =
    ready.length > 0
      ? "The texts are uploaded, but their questions are not available yet. Please check back after your instructor publishes them."
      : processing
        ? "Your instructor's text is still processing. It will appear here when it is ready."
        : "Your instructor has not assigned a reading. You can return to the course to start a conversation.";

  return (
    <ShellContent>
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-7">
        <header className="flex flex-col gap-3">
          <Link
            href={`/courses/${id}`}
            className="self-start text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-subtle)] underline-offset-4 hover:text-[color:var(--color-ink)] hover:underline"
          >
            &larr; Back to course
          </Link>
          <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
            {access.course.title}
          </div>
          <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em] text-[color:var(--color-ink)]">
            Choose a reading
          </h1>
          <p className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            Pick a text. You will read it alongside questions written for that
            document, and work through what it argues and what you make of it.
          </p>
        </header>

        {readable.length === 0 ? (
          <div className="glass flex flex-col gap-2 rounded-[var(--radius-lg)] p-[var(--space-6)]">
            <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]">
              {emptyTitle}
            </h2>
            <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
              {emptyDescription}
            </p>
            <Link
              href={`/courses/${id}`}
              className="self-start pt-1 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] underline-offset-4 hover:underline"
            >
              Back to course &rarr;
            </Link>
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {readable.map((m, index) => {
              const total = countBy.get(m.id) ?? 0;
              const p = progressBy.get(m.id);
              return (
                <li key={m.id}>
                  <Link
                    href={`/courses/${id}/read/${m.id}`}
                    className="glass group flex h-full min-h-[172px] flex-col gap-4 rounded-[var(--radius-lg)] p-5 transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]"
                  >
                    <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
                      Reading {index + 1}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-2">
                      <span className="line-clamp-2 text-[length:var(--text-base)] font-semibold break-words text-[color:var(--color-ink)]">
                        {m.fileName}
                      </span>
                      <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                        {p === undefined
                          ? `${total} questions`
                          : p.status === "completed"
                            ? "Finished"
                            : `${p.answered} of ${total} covered`}
                      </span>
                    </span>
                    <span className="flex items-center justify-between border-t border-[color:var(--border-soft)] pt-3 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)]">
                      {p === undefined
                        ? "Start"
                        : p.status === "completed"
                          ? "Review"
                          : "Continue"}
                      <span aria-hidden="true">&rarr;</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {otherCourses.length > 0 && (
          <section
            className="flex flex-col gap-3 border-t border-[color:var(--border-soft)] pt-6"
            aria-labelledby="other-reading-courses"
          >
            <h2
              id="other-reading-courses"
              className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
            >
              Reading in your other courses
            </h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {otherCourses.map((course) => (
                <li key={course.id}>
                  <Link
                    href={
                      course.ready
                        ? `/courses/${course.id}/read`
                        : `/courses/${course.id}`
                    }
                    className="glass flex items-center justify-between gap-3 rounded-[var(--radius-md)] p-4 text-[length:var(--text-xs)] transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]"
                  >
                    <span className="min-w-0 truncate font-semibold text-[color:var(--color-ink)]">
                      {course.title}
                    </span>
                    <span className="shrink-0 text-[color:var(--color-ink-subtle)]">
                      {course.ready ? "Open readings" : "Preparing"} &rarr;
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </ShellContent>
  );
}
