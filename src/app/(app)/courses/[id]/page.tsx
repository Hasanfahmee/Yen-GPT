import { notFound, redirect } from "next/navigation";
import Link from "next/link";

import { ShellContent } from "@/components/shell/app-shell";
import { ReadingDemo } from "@/components/reading/reading-demo";
import { ReadingAnimationDemo } from "@/components/reading/reading-animation-demo";
import { LinkButton } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import {
  getCourseAccess,
  getCourseStats,
  listRoster,
  parseGuidance,
  parseReadingConfig,
} from "@/lib/server/courses";
import {
  countQuestionsForMaterials,
  listCourseCoverage,
  listQuestionsForCourse,
  parseBriefRow,
} from "@/lib/server/reading";
import { listMaterialSummaries } from "@/lib/server/course-materials";
import { subjectLabel } from "@/lib/subjects";

import { CourseManage, type ManagedCourse } from "./course-manage";
import { StartChatButton } from "./start-chat-button";

export const metadata = { title: "Course" };

export default async function CoursePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/auth/sign-in?next=/courses/${id}`);

  const access = await getCourseAccess(id, user.id);
  if (!access) notFound();
  const { course, role } = access;

  if (role === "instructor") {
    const [roster, materials, stats] = await Promise.all([
      listRoster(id),
      listMaterialSummaries(id),
      getCourseStats(id),
    ]);

    const managed: ManagedCourse = {
      id: course.id,
      ownerId: course.ownerId,
      title: course.title,
      description: course.description,
      subjectSlug: course.subjectSlug,
      joinCode: course.joinCode,
      restricted: course.restricted,
      status: course.status,
      guidance: parseGuidance(course.guidance),
      reading: parseReadingConfig(course.reading),
    };

    // Two queries for the whole Reading tab, not two per file. See
    // listQuestionsForCourse for why the fan-out mattered.
    const coverage = await listCourseCoverage(id);
    const questionsByMaterial = await listQuestionsForCourse(id);

    // Archived files keep their questions so existing sessions stay readable,
    // so the Reading tab lists them alongside the active ones.
    const readingMaterials = materials
      .filter(
        (m) =>
          m.kind === "reading" &&
          (m.status === "ready" || m.status === "archived"),
      )
      .map((m) => {
        const brief = parseBriefRow(m.brief);
        return {
          id: m.id,
          fileName: m.fileName,
          status: m.status,
          genre: brief?.genre ?? null,
          tradition: brief?.tradition || null,
          questions: (questionsByMaterial.get(m.id) ?? []).map((q) => ({
            id: q.id,
            facet: q.facet,
            mode: q.mode,
            tier: q.tier,
            ordinal: q.ordinal,
            prompt: q.prompt,
            origin: q.origin,
            enabled: q.enabled,
            hasAnchors: q.hasAnchors,
          })),
          students: coverage
            .filter((c) => c.materialId === m.id)
            .map((c) => ({
              sessionId: c.sessionId,
              userId: c.userId,
              studentName: c.studentName,
              status: c.status,
              pasted: c.pasted,
              startedAt: c.startedAt,
              entries: c.entries,
            })),
        };
      });

    return (
      <ShellContent>
        <CourseManage
          course={managed}
          viewerId={user.id}
          roster={roster}
          stats={stats}
          readingMaterials={readingMaterials}
          materials={materials.map((m) => ({
            id: m.id,
            fileName: m.fileName,
            mediaType: m.mediaType,
            sizeBytes: m.sizeBytes,
            kind: m.kind,
            status: m.status,
            error: m.error,
            chunkCount: m.chunkCount,
          }))}
        />
      </ShellContent>
    );
  }

  const materials = await listMaterialSummaries(id);
  const ready = materials.filter((m) => m.status === "ready");
  const readingOn = parseReadingConfig(course.reading).enabled;
  const readyReadings = ready.filter((m) => m.kind === "reading");
  const readableCount = readingOn
    ? (
        await countQuestionsForMaterials(
          readyReadings.map((m) => m.id),
          { enabledOnly: true },
        )
      ).size
    : 0;
  const readingsProcessing = materials.some(
    (m) => m.kind === "reading" && m.status === "processing",
  );

  return (
    <ShellContent>
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-7">
        <header className="flex flex-col gap-3">
          <Link
            href="/courses"
            className="self-start text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-subtle)] underline-offset-4 hover:text-[color:var(--color-ink)] hover:underline"
          >
            &larr; All courses
          </Link>
          <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
            {subjectLabel(course.subjectSlug)}
          </div>
          <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em] text-[color:var(--color-ink)]">
            {course.title}
          </h1>
          {course.description.length > 0 && (
            <p className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
              {course.description}
            </p>
          )}
        </header>

        <div className="grid gap-4 md:grid-cols-2">
          {readingOn && (
            <section className="glass flex h-full flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]">
              <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
                {readableCount} {readableCount === 1 ? "text" : "texts"} ready
              </div>
              <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]">
                Read with Yen GPT
              </h2>
              <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                {readableCount > 0
                  ? "Open a text beside questions about its claims, evidence, and your own view."
                  : readingsProcessing
                    ? "Your instructor is preparing a reading. It will appear here when its questions are ready."
                    : readyReadings.length > 0
                      ? "Your instructor is preparing questions for this course's texts."
                      : "No texts have been assigned yet. Your instructor will add them here."}
              </p>
              <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                {readableCount > 0 && (
                  <LinkButton
                    href={`/courses/${course.id}/read`}
                    size="sm"
                    className="w-full sm:w-auto"
                  >
                    Choose a reading
                  </LinkButton>
                )}
                {readableCount > 0 && (
                  <>
                    <ReadingDemo
                      courseId={course.id}
                      courseTitle={course.title}
                    />
                    <ReadingAnimationDemo courseTitle={course.title} />
                  </>
                )}
              </div>
            </section>
          )}

          <section className="glass flex h-full flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]">
            <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--mint-700)] uppercase">
              Course conversation
            </div>
            <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]">
              Think through a question
            </h2>
            <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              Ask about coursework with your instructor&apos;s materials and
              guidance in view.
            </p>
            <div className="mt-auto pt-2">
              <StartChatButton courseId={course.id}>
                Start a course chat
              </StartChatButton>
            </div>
          </section>
        </div>

        {!readingOn && (
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            Reading mode is not enabled for this course. You can still work with
            its materials in a course chat.
          </p>
        )}

        <section className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-[var(--space-6)]">
          <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]">
            Materials available to Yen GPT
          </h2>
          {ready.length === 0 ? (
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
              Your instructor has not added materials yet. You can still start a
              course conversation.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {ready.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center gap-2 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]"
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--mint-500)]"
                  />
                  <span className="truncate">{m.fileName}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </ShellContent>
  );
}
