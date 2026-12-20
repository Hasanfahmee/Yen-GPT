import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";

import {
  DEFAULT_INTENTION,
  DEFAULT_PROBLEM_SUBJECT,
  isIntentionKey,
  isProblemSubject,
} from "@/lib/guided";
import { getCurrentUser } from "@/lib/auth";
import type { ProofSummary } from "@/lib/server/ai/guided";
import { getGuidedState } from "@/lib/server/sessions";
import { SessionView, type SessionInitial } from "./session-view";

export const metadata: Metadata = { title: "Guided session" };

export default async function SessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/auth/sign-in?next=/session/${id}`);

  const state = await getGuidedState(id, user.id);
  if (!state) notFound();

  const intention = isIntentionKey(state.session.intention)
    ? state.session.intention
    : DEFAULT_INTENTION;

  const initial: SessionInitial = {
    session: {
      id: state.session.id,
      topic: state.session.problemText,
      intention,
      subject: isProblemSubject(state.session.subjectSlug)
        ? state.session.subjectSlug
        : DEFAULT_PROBLEM_SUBJECT,
      status: state.session.status,
      totalSteps: state.session.totalSteps,
      pasted: state.session.pasted,
      summary: (state.session.summary as ProofSummary | null) ?? null,
      startedAt: state.session.startedAt.toISOString(),
      elapsedSeconds: state.session.elapsedSeconds,
    },
    moves: state.steps.map((s) => ({
      stepNum: s.stepNum,
      kind: s.kind,
      question: s.question,
      answer: s.userResponse,
      hints: state.hints
        .filter((h) => h.stepNum === s.stepNum)
        .map((h) => h.text),
    })),
  };

  return <SessionView key={initial.session.id} initial={initial} />;
}
