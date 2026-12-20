import { MOVE_LABEL, type MoveKind } from "@/lib/guided";

export type RecordStep = {
  stepNum: number;
  kind: string | null;
  question: string;
  answer: string | null;
  revisionCount: number;
  hints: string[];
};

function labelFor(kind: string | null): string {
  return kind && kind in MOVE_LABEL ? MOVE_LABEL[kind as MoveKind] : "Step";
}

// The journey, not just the destination: every question, the student's own
// words, the hints they asked for, and how often they revised an answer.
export function ReasoningRecord({
  steps,
  hintsUsed,
  elapsedSeconds,
}: {
  steps: RecordStep[];
  hintsUsed: number;
  elapsedSeconds: number;
}) {
  const answered = steps.filter((s) => (s.answer ?? "").trim().length > 0);
  const revisions = steps.reduce((n, s) => n + s.revisionCount, 0);
  const minutes = Math.max(1, Math.round(elapsedSeconds / 60));

  return (
    <section
      aria-label="How the problem was approached"
      className="glass flex w-full flex-col gap-5 rounded-[var(--radius-lg)] p-6 md:p-8"
    >
      <header className="flex flex-col gap-2">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
          The reasoning journey
        </span>
        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
          {answered.length} of {steps.length} steps answered &middot;{" "}
          {hintsUsed} {hintsUsed === 1 ? "hint" : "hints"} requested &middot;{" "}
          {revisions} {revisions === 1 ? "revision" : "revisions"} &middot;{" "}
          about {minutes} {minutes === 1 ? "minute" : "minutes"}
        </p>
      </header>

      <ol className="flex flex-col gap-5">
        {steps.map((s) => (
          <li
            key={s.stepNum}
            className="flex flex-col gap-2 border-l-2 border-[color:var(--mint-300)] pl-4"
          >
            <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--mint-700)] uppercase">
              Step {s.stepNum + 1} &middot; {labelFor(s.kind)}
            </span>
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              {s.question}
            </p>
            {s.hints.length > 0 && (
              <ul className="flex flex-col gap-1">
                {s.hints.map((h, i) => (
                  <li
                    key={i}
                    className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]"
                  >
                    Hint {i + 1}: {h}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[length:var(--text-sm)] whitespace-pre-wrap text-[color:var(--color-ink)]">
              {s.answer && s.answer.trim().length > 0 ? (
                s.answer
              ) : (
                <span className="text-[color:var(--color-ink-subtle)]">
                  Not answered.
                </span>
              )}
            </p>
            {s.revisionCount > 0 && (
              <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                Revised {s.revisionCount}{" "}
                {s.revisionCount === 1 ? "time" : "times"}.
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
