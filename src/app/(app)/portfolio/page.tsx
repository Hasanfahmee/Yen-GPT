import Link from "next/link";
import { redirect } from "next/navigation";

import { HeroItem, HeroReveal } from "@/components/onboarding/hero-reveal";
import { ShellContent } from "@/components/shell/app-shell";
import { LinkButton } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth";
import { INTENTIONS, isIntentionKey } from "@/lib/guided";
import { listPortfolio } from "@/lib/server/sessions";
import { listReadingPortfolio } from "@/lib/server/reading";
import { listChatProofs } from "@/lib/server/chat-proofs";

import { ChatProofEntries } from "./chat-proof-entries";

export const metadata = { title: "Portfolio of proof" };

function finishedLabel(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return "finished today";
  if (days === 1) return "finished yesterday";
  if (days < 7) return `finished ${days} days ago`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "finished last week" : `finished ${weeks} weeks ago`;
  }
  const months = Math.floor(days / 30);
  return months === 1 ? "finished last month" : `finished ${months} months ago`;
}

function finishedAbsolute(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export default async function PortfolioPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/auth/sign-in?next=/portfolio");

  const [entries, readings, chatProofs] = await Promise.all([
    listPortfolio(user.id),
    listReadingPortfolio(user.id),
    listChatProofs(user.id),
  ]);
  const empty =
    entries.length === 0 && readings.length === 0 && chatProofs.length === 0;

  return (
    <ShellContent>
      <HeroReveal className="flex flex-col gap-8">
        <HeroItem variant="fadeUp">
          <header className="flex flex-col gap-3">
            <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
              Portfolio of proof
            </div>
            <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.025em] text-[color:var(--mint-900)]">
              A record of how you think.
            </h1>
            <p
              className="text-[length:var(--text-base)] leading-relaxed text-[color:var(--color-ink-muted)]"
              style={{ maxWidth: "var(--reading-max)" }}
            >
              Revisit the ideas you developed and the reasoning behind them.
            </p>
          </header>
        </HeroItem>

        {chatProofs.length > 0 && (
          <HeroItem variant="fadeUp">
            <ChatProofEntries proofs={chatProofs} />
          </HeroItem>
        )}

        {readings.length > 0 && (
          <HeroItem variant="fadeUp">
            <section className="flex flex-col gap-3">
              <h2 className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--color-ink-subtle)] uppercase">
                Readings
              </h2>
              <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {readings.map((r) => (
                  <li key={r.sessionId}>
                    <ReadingRecord
                      href={`/courses/${r.courseId}/read/${r.materialId}?session=${encodeURIComponent(r.sessionId)}`}
                      reviewable={r.reviewable}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] break-words text-[color:var(--lavender-800)] uppercase">
                          {r.courseTitle}
                        </span>
                        {r.pasted && (
                          <span
                            title="An answer was pasted in with nothing quoted from the document"
                            className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
                          >
                            Pasted answer
                          </span>
                        )}
                      </div>
                      <h3 className="line-clamp-2 text-[length:var(--text-sm)] font-semibold break-words text-[color:var(--color-ink)]">
                        {r.fileName.replace(/\.(pdf|txt|md)$/i, "")}
                      </h3>
                      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1 text-[length:var(--text-2xs)]">
                        <Pill title="Questions you worked through to the end">
                          {r.covered} covered
                        </Pill>
                        {r.positions > 0 && (
                          <Pill title="Questions with no right answer where you took and defended a position">
                            {r.positions} argued
                          </Pill>
                        )}
                        <span className="ml-auto text-[color:var(--color-ink-subtle)]">
                          {r.endedAt && (
                            <time
                              dateTime={r.endedAt}
                              title={finishedAbsolute(r.endedAt)}
                            >
                              {finishedLabel(r.endedAt)}
                            </time>
                          )}
                        </span>
                      </div>
                    </ReadingRecord>
                  </li>
                ))}
              </ul>
            </section>
          </HeroItem>
        )}

        {empty ? (
          <HeroItem variant="fadeUp">
            <section
              aria-labelledby="portfolio-empty-heading"
              className="glass flex flex-col items-start gap-4 rounded-[var(--radius-lg)] p-5 sm:p-6"
            >
              <div className="flex flex-col gap-2">
                <h2
                  id="portfolio-empty-heading"
                  className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
                >
                  No saved proofs yet
                </h2>
                <p className="max-w-[56ch] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
                  Work through an idea in Chat, then choose “Generate portfolio
                  of proof” from the + menu. Finished guided sessions appear
                  here too.
                </p>
              </div>
              <LinkButton href="/chat" size="sm">
                Start a chat
              </LinkButton>
            </section>
          </HeroItem>
        ) : (
          entries.length > 0 && (
            <HeroItem variant="fadeUp">
              <section className="flex flex-col gap-3">
                <h2 className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--color-ink-subtle)] uppercase">
                  Guided sessions
                </h2>
                <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {entries.map((e) => {
                    const label = isIntentionKey(e.intention)
                      ? INTENTIONS[e.intention].label
                      : "Guided session";
                    return (
                      <li key={e.id}>
                        <Link
                          href={`/proof/${e.id}`}
                          className="glass flex h-full flex-col gap-3 rounded-[var(--radius-lg)] p-5 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] break-words text-[color:var(--lavender-800)] uppercase">
                              {label}
                            </span>
                            {e.pasted && (
                              <span
                                title="A response was pasted rather than worked through here"
                                className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
                              >
                                Pasted response
                              </span>
                            )}
                          </div>
                          <h3 className="line-clamp-2 text-[length:var(--text-sm)] font-semibold break-words text-[color:var(--color-ink)]">
                            {e.topic}
                          </h3>
                          {e.summary?.position && (
                            <p className="line-clamp-3 border-l-2 border-[color:var(--lavender-400)] pl-3 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                              {e.summary.position}
                            </p>
                          )}
                          <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                            {e.summary?.persist && (
                              <Pill title="Earned by thinking through three or more moves with genuine answers">
                                Persist
                              </Pill>
                            )}
                            {e.summary?.articulate && (
                              <Pill title="Earned by stating your final position in your own words">
                                Articulate
                              </Pill>
                            )}
                            <span className="ml-auto text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                              {e.answeredCount} responses
                              {e.endedAt && (
                                <>
                                  <span aria-hidden="true" className="px-1">
                                    &middot;
                                  </span>
                                  <time
                                    dateTime={e.endedAt}
                                    title={finishedAbsolute(e.endedAt)}
                                  >
                                    {finishedLabel(e.endedAt)}
                                  </time>
                                </>
                              )}
                            </span>
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </HeroItem>
          )
        )}
      </HeroReveal>
    </ShellContent>
  );
}

function ReadingRecord({
  href,
  reviewable,
  children,
}: {
  href: string;
  reviewable: boolean;
  children: React.ReactNode;
}) {
  const className =
    "glass flex h-full min-w-0 flex-col gap-3 rounded-[var(--radius-lg)] p-5";
  return reviewable ? (
    <Link
      href={href}
      className={`${className} transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]`}
    >
      {children}
    </Link>
  ) : (
    <div className={className}>
      {children}
      <p className="border-t border-[color:var(--border-soft)] pt-3 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        This reading is no longer available to review. Your completed record is
        kept here.
      </p>
    </div>
  );
}

function Pill({
  title,
  children,
}: {
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[color:var(--mint-300)]/40 to-[color:var(--lavender-300)]/40 px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--mint-500)]" />
      {children}
    </span>
  );
}
