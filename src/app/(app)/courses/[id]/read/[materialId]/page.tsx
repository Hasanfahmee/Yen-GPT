import { notFound, redirect } from "next/navigation";

import { getCurrentUser } from "@/lib/auth";
import { FACETS, isFacetKey } from "@/lib/reading";
import { getMaterial } from "@/lib/server/course-materials";
import { getCourseAccess, parseReadingConfig } from "@/lib/server/courses";
import {
  appendTurn,
  getLatestReadingSession,
  getOrCreateReadingSession,
  getReadingReviewSession,
  listQuestions,
  listTurns,
  parseCoverage,
  pendingTurn,
  selectNextQuestion,
} from "@/lib/server/reading";

import { ReadingView, type ReadingInitial } from "./reading-view";
import { ReadingUnavailable } from "../reading-unavailable";

export const metadata = { title: "Reading" };

export default async function ReadingSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; materialId: string }>;
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const { id, materialId } = await params;
  const query = await searchParams;
  if (query.session !== undefined && typeof query.session !== "string")
    notFound();
  const user = await getCurrentUser();
  if (!user) {
    const next = `/courses/${id}/read/${materialId}${query.session ? `?session=${encodeURIComponent(query.session)}` : ""}`;
    redirect(`/auth/sign-in?next=${encodeURIComponent(next)}`);
  }

  const access = await getCourseAccess(id, user.id);
  if (!access) notFound();
  const review =
    query.session !== undefined
      ? await getReadingReviewSession({
          sessionId: query.session,
          courseId: id,
          materialId,
          userId: user.id,
        })
      : null;
  if (query.session !== undefined && !review) notFound();
  const config = parseReadingConfig(access.course.reading);
  if (!config.enabled && !review) {
    return (
      <ReadingUnavailable
        courseId={id}
        title="Reading is not enabled here"
        description="Your instructor has not turned on Reading for this course. You can still use its materials in a course conversation."
        canChat={access.course.status === "active"}
      />
    );
  }

  const material = await getMaterial(id, materialId);
  if (!material) notFound();
  if (material.kind !== "reading") notFound();
  if (material.status !== "ready" && !review) {
    return (
      <ReadingUnavailable
        courseId={id}
        title={
          material.status === "processing"
            ? "This reading is being prepared"
            : "This reading is unavailable"
        }
        description={
          material.status === "processing"
            ? "The text and its questions are still processing. Return to the course and check back when they are ready."
            : "Your instructor has not made this text available. Any completed records remain in your portfolio."
        }
        canChat={access.course.status === "active"}
      />
    );
  }

  const questions = await listQuestions(materialId, { enabledOnly: !review });
  if (questions.length === 0 && !review) {
    return (
      <ReadingUnavailable
        courseId={id}
        title="Questions are being prepared"
        description="This text is uploaded, but its questions are not available yet. Your instructor will make them available when they are ready."
        canChat={access.course.status === "active"}
      />
    );
  }

  // Take the latest session whatever its state, so opening a finished reading
  // shows the record instead of quietly starting a new attempt over it.
  const existing =
    review ?? (await getLatestReadingSession(materialId, user.id));
  const session =
    existing ?? (await getOrCreateReadingSession(id, materialId, user.id));
  let turns = await listTurns(session.id);
  const coverage = parseCoverage(session.coverage);

  // Open the first question on arrival so the student never lands on an empty
  // panel waiting for a round trip.
  if (session.status === "active" && pendingTurn(turns) === null) {
    const next = selectNextQuestion(questions, coverage, config);
    if (next) {
      await appendTurn({
        sessionId: session.id,
        turnNum: turns.length,
        questionId: next.id,
        move: "open",
        prompt: next.prompt,
      });
      turns = await listTurns(session.id);
    }
  }

  const facetOf = (questionId: string | null): string => {
    const q = questions.find((x) => x.id === questionId);
    return q?.facet ?? "";
  };

  const initial: ReadingInitial = {
    courseId: id,
    materialId,
    sessionId: session.id,
    fileName: material.fileName,
    status: session.status === "completed" ? "completed" : "active",
    reviewMode: review !== null,
    documentAvailable: config.enabled && material.status === "ready",
    report: (session.report as ReadingInitial["report"]) ?? null,
    elapsedSeconds: session.elapsedSeconds,
    totalQuestions: questions.length,
    answered: Object.values(coverage).filter((c) => c.done).length,
    started: new Set(
      turns.map((t) => t.questionId).filter((id): id is string => id !== null),
    ).size,
    turns: turns.map((t) => ({
      turnNum: t.turnNum,
      move: t.move,
      prompt: t.prompt,
      answer: t.answer,
      interpretation: t.interpretation,
      citedPages: Array.isArray(t.citedPages) ? (t.citedPages as number[]) : [],
      facetLabel:
        isFacetKey(facetOf(t.questionId)) &&
        FACETS[facetOf(t.questionId) as keyof typeof FACETS]
          ? FACETS[facetOf(t.questionId) as keyof typeof FACETS].label
          : "Question",
      mode:
        questions.find((x) => x.id === t.questionId)?.mode ?? "comprehension",
    })),
  };

  const revision = `${session.id}:${review ? "review" : "latest"}:${session.status}:${turns.length}:${turns.filter((t) => t.answer !== null).length}`;
  return <ReadingView key={revision} initial={initial} />;
}
