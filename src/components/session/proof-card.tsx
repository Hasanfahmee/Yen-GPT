import type { ProofSummary } from "@/lib/server/ai/guided";
import { cn } from "@/lib/utils";

export function ProofCard({
  topic,
  summary,
  pasted,
  className,
}: {
  topic: string;
  summary: ProofSummary;
  pasted?: boolean;
  className?: string;
}) {
  return (
    <article
      className={cn(
        "glass mx-auto flex w-full max-w-[560px] flex-col gap-5 rounded-[var(--radius-lg)] p-6 md:p-8",
        className,
      )}
    >
      <header className="flex flex-col gap-1">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
          Reasoning record
        </span>
        <h3 className="text-[length:var(--text-lg)] font-semibold tracking-[-0.01em] text-[color:var(--color-ink)]">
          {topic}
        </h3>
      </header>

      {summary.position && (
        <div className="flex flex-col gap-1 border-l-2 border-[color:var(--lavender-400)] pl-4">
          <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--lavender-800)] uppercase">
            What you concluded
          </span>
          <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink)]">
            {summary.position}
          </p>
        </div>
      )}

      {summary.contributions.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
            What you contributed
          </span>
          <ul className="flex flex-col gap-1.5">
            {summary.contributions.map((c, i) => (
              <li
                key={i}
                className="flex items-start gap-2 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]"
              >
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gradient-to-br from-[color:var(--mint-300)] to-[color:var(--lavender-400)]" />
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Ring label="Persist" earned={summary.persist} />
          <Ring label="Articulate" earned={summary.articulate} />
          {pasted && (
            <span className="rounded-full bg-[color:var(--lavender-100)]/80 px-3 py-1 text-[length:var(--text-2xs)] font-medium text-[color:var(--lavender-800)]">
              Dimmed (pasted)
            </span>
          )}
        </div>
        <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          Persist is earned by working through three or more steps with genuine
          answers. Articulate is earned by stating the principle or conclusion
          in your own words.
        </p>
      </div>

      <p className="border-t border-[color:var(--border-soft)] pt-4 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        Yen GPT: {summary.qualiaDid}
      </p>
    </article>
  );
}

function Ring({ label, earned }: { label: string; earned: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[length:var(--text-2xs)] font-semibold",
        earned
          ? "bg-gradient-to-r from-[color:var(--mint-300)]/40 to-[color:var(--lavender-300)]/40 text-[color:var(--mint-700)]"
          : "bg-[color:var(--surface-2)] text-[color:var(--color-ink-subtle)]",
      )}
    >
      <span
        className={cn(
          "h-2.5 w-2.5 rounded-full border-2",
          earned
            ? "border-[color:var(--mint-500)] bg-[color:var(--mint-500)]/30"
            : "border-[color:var(--lavender-300)]",
        )}
      />
      {label}
    </span>
  );
}
