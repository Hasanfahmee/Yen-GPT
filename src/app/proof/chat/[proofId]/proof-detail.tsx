import Link from "next/link";

import { ChatProofCard } from "@/components/chat/chat-proof-card";
import { LinkButton } from "@/components/ui/button";
import type { ChatProofRevision } from "@/lib/chat-proof";

import { PrintControls } from "../../[id]/print-controls";
import { DeleteProofButton } from "./delete-proof-button";
import { UpdateProofControl } from "./update-proof-control";

export type ProofDetailProps = {
  revision: ChatProofRevision;
  versions: { version: number; createdAt: string }[];
  stale: boolean;
};

export function ProofDetail({ revision, versions, stale }: ProofDetailProps) {
  const orderedVersions = [...versions].sort((a, b) => b.version - a.version);
  const latestVersion = orderedVersions[0]?.version ?? revision.version;
  const historical = revision.version !== latestVersion;
  const proofPath = `/proof/chat/${revision.proofId}`;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[840px] flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-8 sm:py-8">
      <PrintControls className="max-w-none" />

      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <p className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--color-ink-subtle)] uppercase">
          Portfolio of proof
        </p>
        <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
          Private · Only you can view this
        </span>
      </div>

      {orderedVersions.length > 1 && (
        <details
          data-no-print
          className="group rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]"
        >
          <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] px-5 py-3 text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)] [&::-webkit-details-marker]:hidden">
            <span>
              Version history{" "}
              <span className="ml-1 font-normal text-[color:var(--color-ink-subtle)]">
                ({orderedVersions.length})
              </span>
            </span>
            <span className="flex items-center gap-3 text-[length:var(--text-xs)] font-normal text-[color:var(--color-ink-subtle)]">
              Viewing version {revision.version}
              <span
                aria-hidden="true"
                className="text-base transition-transform group-open:rotate-180"
              >
                ⌄
              </span>
            </span>
          </summary>
          <nav
            aria-label="Saved proof versions"
            className="border-t border-[color:var(--border-soft)] p-2"
          >
            <ul className="space-y-1">
              {orderedVersions.map((entry) => (
                <li key={entry.version}>
                  <Link
                    href={
                      entry.version === latestVersion
                        ? proofPath
                        : `${proofPath}?version=${entry.version}`
                    }
                    aria-current={
                      entry.version === revision.version ? "page" : undefined
                    }
                    className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[var(--radius-sm)] px-3 py-2 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)] aria-[current=page]:bg-[color:var(--mint-100)] aria-[current=page]:font-medium aria-[current=page]:text-[color:var(--mint-700)]"
                  >
                    <span>
                      Version {entry.version}
                      {entry.version === latestVersion ? " · Latest" : ""}
                      {entry.version === revision.version ? " · Viewing" : ""}
                    </span>
                    <time
                      dateTime={entry.createdAt}
                      className="text-[length:var(--text-xs)]"
                    >
                      {new Date(entry.createdAt).toLocaleDateString("en-AU", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                        timeZone: "UTC",
                      })}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </details>
      )}

      {historical ? (
        <aside
          data-no-print
          aria-label="Earlier proof version"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4"
        >
          <div className="min-w-0 flex-1 basis-60">
            <p className="text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)]">
              You are viewing version {revision.version}
            </p>
            <p className="mt-1 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              A snapshot of your reasoning at that point in the conversation.
              Version {latestVersion} is the latest saved proof.
            </p>
          </div>
          <LinkButton
            href={proofPath}
            variant="secondary"
            size="sm"
            className="min-h-11"
          >
            View latest proof
          </LinkButton>
        </aside>
      ) : (
        <UpdateProofControl
          key={revision.id}
          chatId={revision.chatId}
          proofId={revision.proofId}
          currentRevisionId={revision.id}
          stale={stale}
        />
      )}

      <ChatProofCard proof={revision} showLinks={false} headingLevel={1} />

      <footer
        data-no-print
        className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--border-soft)] pt-5"
      >
        <LinkButton
          href={`/chat/${revision.chatId}`}
          variant="secondary"
          size="sm"
          className="min-h-11"
        >
          Continue this chat <span aria-hidden="true">→</span>
        </LinkButton>
        <DeleteProofButton chatId={revision.chatId} />
      </footer>
    </main>
  );
}
