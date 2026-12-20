import Link from "next/link";

import type { ChatProofRevision, ProofClaim } from "@/lib/chat-proof";

type ChatProofCardProps = {
  proof: ChatProofRevision;
  showLinks?: boolean;
  showEvidenceLinks?: boolean;
  evidenceOpen?: boolean;
  headingLevel?: 1 | 2;
};

export function ChatProofCard({
  proof,
  showLinks = true,
  showEvidenceLinks = true,
  evidenceOpen = false,
  headingLevel = 2,
}: ChatProofCardProps) {
  const { content, coverage } = proof;
  const Heading = headingLevel === 1 ? "h1" : "h2";
  const SectionHeading = headingLevel === 1 ? "h2" : "h3";
  const assistance = content.assistance.replace(
    /\bthe (?:tutor|assistant)\b/gi,
    "Yen GPT",
  );
  const created = new Date(proof.createdAt);
  const createdLabel = Number.isNaN(created.valueOf())
    ? proof.createdAt
    : new Intl.DateTimeFormat("en-AU", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(created);
  const claimProps = {
    chatId: proof.chatId,
    showLinks: showEvidenceLinks,
    evidenceOpen,
  };
  const headingClass =
    "text-[length:var(--text-base)] font-semibold tracking-[-0.01em] text-[color:var(--color-ink)]";

  return (
    <article
      id={`proof-card-${proof.proofId}`}
      className="glass min-w-0 overflow-hidden rounded-[var(--radius-lg)] [overflow-wrap:anywhere]"
    >
      <header className="border-b border-[color:var(--border-soft)] px-5 py-6 sm:px-8 sm:py-8">
        <p className="text-[length:var(--text-2xs)] font-semibold tracking-[0.14em] text-[color:var(--mint-700)] uppercase">
          AI-generated reasoning record
        </p>
        <Heading className="mt-3 max-w-[28ch] text-[length:var(--text-xl)] leading-tight font-semibold tracking-[-0.025em] text-[color:var(--color-ink)] sm:text-[length:var(--text-2xl)]">
          {content.title}
        </Heading>
        <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1.5 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          <span>
            Saved <time dateTime={proof.createdAt}>{createdLabel}</time>
          </span>
          <span>Version {proof.version}</span>
          <span>
            {coverage.userMessageCount} user{" "}
            {coverage.userMessageCount === 1 ? "message" : "messages"} reviewed
          </span>
        </div>
      </header>

      <div className="space-y-8 px-5 py-6 sm:px-8 sm:py-8">
        {content.position && (
          <section className="space-y-3">
            <SectionHeading className={headingClass}>
              Position or approach
            </SectionHeading>
            <ProofClaimBlock claim={content.position} {...claimProps} />
          </section>
        )}

        <section className="space-y-4">
          <SectionHeading className={headingClass}>
            Demonstrated contributions
          </SectionHeading>
          <ol
            role="list"
            className="divide-y divide-[color:var(--border-soft)]"
          >
            {content.contributions.map((claim, index) => (
              <li
                key={`${claim.text}-${index}`}
                className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 py-5 first:pt-0 last:pb-0 sm:gap-4"
              >
                <span
                  aria-hidden="true"
                  className="pt-0.5 text-[length:var(--text-sm)] font-semibold text-[color:var(--mint-700)] tabular-nums"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <ProofClaimBlock claim={claim} {...claimProps} />
              </li>
            ))}
          </ol>
        </section>

        {content.development && (
          <section className="space-y-3">
            <SectionHeading className={headingClass}>
              How the reasoning developed
            </SectionHeading>
            <ProofClaimBlock claim={content.development} {...claimProps} />
          </section>
        )}

        <div className="space-y-5 border-t border-[color:var(--border-soft)] pt-6">
          {content.limitations.length > 0 && (
            <section>
              <SectionHeading className="text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink-muted)]">
                Open questions and limitations
              </SectionHeading>
              <ul className="mt-2 list-disc space-y-2 pl-4 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                {content.limitations.map((limitation, index) => (
                  <li key={index}>{limitation}</li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <SectionHeading className="text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink-muted)]">
              Yen GPT&apos;s assistance
            </SectionHeading>
            <p className="mt-2 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              {assistance}
            </p>
          </section>
          {coverage.unavailableAttachments.length > 0 && (
            <p className="border-l-2 border-[color:var(--border-soft)] pl-3 text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
              This version used the available sent text. It could not assess:{" "}
              {coverage.unavailableAttachments.join(", ")}.
            </p>
          )}
        </div>

        {showLinks && (
          <div
            data-no-print
            className="flex flex-wrap gap-x-5 gap-y-2 border-t border-[color:var(--border-soft)] pt-3"
          >
            <Link
              href={`/proof/chat/${proof.proofId}?version=${proof.version}`}
              className={proofLinkClass}
            >
              View evidence
            </Link>
            <Link href="/portfolio" className={proofLinkClass}>
              View in portfolio
            </Link>
          </div>
        )}
      </div>
    </article>
  );
}

const proofLinkClass =
  "inline-flex min-h-11 items-center rounded-sm text-[length:var(--text-xs)] font-medium text-[color:var(--mint-700)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]";

function ProofClaimBlock({
  claim,
  chatId,
  showLinks,
  evidenceOpen,
}: {
  claim: ProofClaim;
  chatId: string;
  showLinks: boolean;
  evidenceOpen: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[length:var(--text-sm)] leading-[1.75] text-[color:var(--color-ink)]">
        {claim.text}
      </p>
      <details
        open={evidenceOpen || undefined}
        data-proof-evidence
        className="mt-2"
      >
        <summary className="min-h-11 cursor-pointer rounded-sm py-3 text-[length:var(--text-xs)] font-medium text-[color:var(--mint-700)] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]">
          {claim.evidence.length === 1
            ? "1 supporting excerpt"
            : `${claim.evidence.length} supporting excerpts`}
        </summary>
        <ul className="space-y-3 pb-1">
          {claim.evidence.map((evidence, index) => (
            <li
              key={`${evidence.messageId}-${index}`}
              className="rounded-[var(--radius-sm)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3 sm:p-4"
            >
              <p className="mb-2 text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]">
                Excerpt {index + 1}
              </p>
              <blockquote className="border-l-2 border-[color:var(--mint-300)] pl-3 text-[length:var(--text-xs)] leading-relaxed whitespace-pre-wrap text-[color:var(--color-ink)]">
                “{evidence.quote}”
              </blockquote>
              <p className="mt-3 text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                {evidence.supports}
              </p>
              {showLinks && (
                <Link
                  href={`/chat/${chatId}#message-${evidence.messageId}`}
                  data-no-print
                  className={`${proofLinkClass} mt-1`}
                >
                  Go to message
                </Link>
              )}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
