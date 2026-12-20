import { notFound, redirect } from "next/navigation";

import { ContinueChatButton } from "@/components/session/continue-chat-button";
import { ProofCard } from "@/components/session/proof-card";
import { ReasoningRecord } from "@/components/session/reasoning-record";
import { getCurrentUser } from "@/lib/auth";
import type { ProofSummary } from "@/lib/server/ai/guided";
import { getGuidedState } from "@/lib/server/sessions";

import { PrintControls } from "./print-controls";

export const metadata = { title: "Reasoning record" };

export default async function ProofPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/auth/sign-in?next=/proof/${id}`);

  const state = await getGuidedState(id, user.id);
  if (!state || state.session.status !== "completed") notFound();

  const summary = (state.session.summary as ProofSummary | null) ?? null;
  if (!summary) notFound();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[680px] flex-col gap-5 px-4 py-6 sm:px-5 sm:py-10">
      <h1 className="sr-only">Reasoning record: {state.session.problemText}</h1>
      <PrintControls />
      <ProofCard
        topic={state.session.problemText}
        summary={summary}
        pasted={state.session.pasted}
      />
      <ReasoningRecord
        hintsUsed={state.session.hintsUsed}
        elapsedSeconds={state.session.elapsedSeconds}
        steps={state.steps.map((st) => ({
          stepNum: st.stepNum,
          kind: st.kind,
          question: st.question,
          answer: st.userResponse,
          revisionCount: st.revisionCount,
          hints: state.hints
            .filter((h) => h.stepNum === st.stepNum)
            .map((h) => h.text),
        }))}
      />
      <p
        data-no-print
        className="text-center text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
      >
        Tip: in the print dialog, choose &ldquo;Save as PDF&rdquo; as the
        destination.
      </p>
      <div data-no-print className="flex justify-center">
        <ContinueChatButton sessionId={id} variant="subtle" size="sm">
          Keep exploring this topic in chat
        </ContinueChatButton>
      </div>
    </main>
  );
}
