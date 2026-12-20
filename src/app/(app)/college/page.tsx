import Link from "next/link";

import { LinkButton } from "@/components/ui/button";
import { COLLEGE_TOPICS, noticeKindLabel } from "@/lib/college";
import {
  formatDate,
  listContacts,
  listInfo,
  listNotices,
  topicCounts,
} from "@/lib/server/college/content";

import {
  Badge,
  ContactCard,
  Empty,
  LinkCard,
  PageHeader,
  SearchBox,
  eyebrow,
} from "./ui";

export const metadata = { title: "College" };

export default async function CollegeHome() {
  const [notices, contacts, info, counts] = await Promise.all([
    listNotices({ limit: 4 }),
    listContacts(),
    listInfo(),
    topicCounts(),
  ]);
  const emergency = contacts.filter((c) => c.emergency);
  const name = info.find((i) => i.key === "name")?.value;
  const facts = info.filter((i) => i.key !== "name");

  return (
    <>
      <PageHeader
        kicker="College information"
        title={name ?? "Everything about your college, in one place."}
      >
        Search every notice, handbook, rule and form at once, or ask the
        assistant a question and get an answer with the document it came from.
      </PageHeader>

      <div className="flex flex-col gap-3">
        <SearchBox />
        <div className="flex flex-wrap items-center gap-3">
          <LinkButton href="/college/assistant" size="sm">
            Ask the College Assistant
          </LinkButton>
          <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            Answers come only from published college material and show their
            source.
          </span>
        </div>
      </div>

      {emergency.length > 0 && (
        <section
          aria-label="Emergency contacts"
          className="flex flex-col gap-3"
        >
          <h2 className={eyebrow}>Emergency contacts</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {emergency.slice(0, 3).map((c) => (
              <ContactCard key={c.id} c={c} />
            ))}
          </div>
        </section>
      )}

      <section aria-label="Latest notices" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className={eyebrow}>Latest notices</h2>
          <Link
            href="/college/notices"
            className="text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] hover:underline"
          >
            All notices
          </Link>
        </div>
        {notices.length === 0 ? (
          <Empty>No notices have been published yet.</Empty>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {notices.map((n) => (
              <li key={n.id}>
                <LinkCard
                  href={`/college/notices#notice-${n.id}`}
                  title={n.title}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge>{noticeKindLabel(n.kind)}</Badge>
                    {n.pinned && <Badge tone="lavender">Pinned</Badge>}
                    <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                      {formatDate(n.publishedAt)}
                    </span>
                  </div>
                </LinkCard>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Browse by topic" className="flex flex-col gap-3">
        <h2 className={eyebrow}>Browse by topic</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {COLLEGE_TOPICS.map((t) => (
            <li key={t.slug}>
              <LinkCard href={`/college/topics/${t.slug}`} title={t.label}>
                <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                  {t.summary}
                </p>
                <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  {counts[t.slug]
                    ? `${counts[t.slug]} published item${counts[t.slug] === 1 ? "" : "s"}`
                    : "Nothing published yet"}
                </span>
              </LinkCard>
            </li>
          ))}
        </ul>
      </section>

      {facts.length > 0 && (
        <section
          aria-label="College details"
          className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
        >
          <h2 className={eyebrow}>College details</h2>
          <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
            {facts.map((f) => (
              <div key={f.id}>
                <dt className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)]">
                  {f.label}
                </dt>
                <dd className="text-[length:var(--text-sm)] whitespace-pre-line text-[color:var(--color-ink)]">
                  {f.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <p className="text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
        Yen GPT reads published college material. It cannot see your personal
        records (fees owed, attendance, marks, applications) or make payments
        and submissions. For those, contact the college office.
      </p>
    </>
  );
}
