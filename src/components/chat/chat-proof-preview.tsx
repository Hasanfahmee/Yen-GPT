import Link from "next/link";

import type { ChatProofRevision } from "@/lib/chat-proof";

export function ChatProofPreview({ proof }: { proof: ChatProofRevision }) {
  const created = new Date(proof.createdAt);
  const savedLabel = Number.isNaN(created.valueOf())
    ? proof.createdAt
    : new Intl.DateTimeFormat("en-AU", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(created);
  return (
    <article
      id={`proof-card-${proof.proofId}`}
      aria-label="Saved portfolio proof"
      className="min-w-0 scroll-mt-24 [overflow-wrap:anywhere]"
    >
      <Link
        href={`/proof/chat/${proof.proofId}`}
        className="glass group flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] p-4 transition-colors hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[length:var(--text-2xs)]">
          <span className="font-semibold text-[color:var(--mint-700)]">
            Proof saved
          </span>
          <span className="text-[color:var(--color-ink-subtle)]">
            <time dateTime={proof.createdAt}>{savedLabel}</time> · Version{" "}
            {proof.version}
          </span>
        </div>
        <h3 className="line-clamp-2 text-[length:var(--text-sm)] leading-snug font-semibold text-[color:var(--color-ink)]">
          {proof.content.title}
        </h3>
        <p className="line-clamp-2 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          {proof.content.position?.text ?? proof.content.contributions[0]?.text}
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-xs)]">
          <span className="text-[color:var(--color-ink-subtle)]">
            {proof.content.contributions.length}{" "}
            {proof.content.contributions.length === 1
              ? "contribution"
              : "contributions"}{" "}
            with evidence
          </span>
          <span className="font-semibold text-[color:var(--mint-700)] underline-offset-4 group-hover:underline">
            Open proof <span aria-hidden="true">→</span>
          </span>
        </div>
      </Link>
    </article>
  );
}
