import { notFound } from "next/navigation";

import { LinkButton } from "@/components/ui/button";
import { getCollegeTopic } from "@/lib/college";
import { noticeKindLabel } from "@/lib/college";
import { formatDate, getTopicContent } from "@/lib/server/college/content";

import {
  Badge,
  ContactCard,
  Empty,
  PageHeader,
  SearchBox,
  eyebrow,
} from "../../ui";

export default async function TopicPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const topic = getCollegeTopic(slug);
  if (!topic) notFound();
  const content = await getTopicContent(slug);
  const empty =
    content.documents.length +
      content.notices.length +
      content.faqs.length +
      content.contacts.length ===
    0;

  return (
    <>
      <PageHeader kicker="Topic" title={topic.label}>
        {topic.summary}
      </PageHeader>

      <div className="grid gap-5 md:grid-cols-2">
        <section className="glass flex flex-col gap-2 rounded-[var(--radius-lg)] p-5">
          <h2 className={eyebrow}>What you can find here</h2>
          <ul className="list-disc pl-5 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
            {topic.covers.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
        {topic.officeOnly.length > 0 && (
          <section className="glass flex flex-col gap-2 rounded-[var(--radius-lg)] p-5">
            <h2 className={eyebrow}>Handled by the college office</h2>
            <ul className="list-disc pl-5 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
              {topic.officeOnly.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              Yen GPT reads published material and has no access to personal
              records.
            </p>
          </section>
        )}
      </div>

      <SearchBox
        action="/college/search"
        extra={<input type="hidden" name="topic" value={slug} />}
      />
      <div className="flex flex-wrap gap-2">
        {topic.examples.map((ex) => (
          <LinkButton
            key={ex}
            href={`/college/assistant?topic=${slug}&q=${encodeURIComponent(ex)}`}
            variant="subtle"
            size="sm"
          >
            {ex}
          </LinkButton>
        ))}
      </div>

      {empty && <Empty>Nothing has been published for this topic yet.</Empty>}

      {content.documents.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={eyebrow}>Documents</h2>
          <ul className="flex flex-col gap-2">
            {content.documents.map((d) => (
              <li
                key={d.id}
                className="glass flex items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4"
              >
                <div>
                  <p className="text-[length:var(--text-sm)] font-semibold">
                    {d.title}
                  </p>
                  {d.description && (
                    <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                      {d.description}
                    </p>
                  )}
                </div>
                <LinkButton
                  href={`/api/college/documents/${d.id}/file`}
                  variant="secondary"
                  size="sm"
                >
                  Open
                </LinkButton>
              </li>
            ))}
          </ul>
        </section>
      )}

      {content.notices.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={eyebrow}>Notices</h2>
          <ul className="flex flex-col gap-2">
            {content.notices.map((n) => (
              <li
                key={n.id}
                className="glass flex flex-col gap-1 rounded-[var(--radius-lg)] p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{noticeKindLabel(n.kind)}</Badge>
                  <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                    {formatDate(n.publishedAt)}
                  </span>
                </div>
                <p className="text-[length:var(--text-sm)] font-semibold">
                  {n.title}
                </p>
                <p className="text-[length:var(--text-xs)] whitespace-pre-line text-[color:var(--color-ink-muted)]">
                  {n.body}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {content.faqs.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={eyebrow}>Frequently asked</h2>
          <ul className="flex flex-col gap-2">
            {content.faqs.map((f) => (
              <li key={f.id} className="glass rounded-[var(--radius-lg)] p-4">
                <details>
                  <summary className="cursor-pointer text-[length:var(--text-sm)] font-semibold">
                    {f.question}
                  </summary>
                  <p className="mt-2 text-[length:var(--text-xs)] whitespace-pre-line text-[color:var(--color-ink-muted)]">
                    {f.answer}
                  </p>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      {content.contacts.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className={eyebrow}>Contacts</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {content.contacts.map((c) => (
              <ContactCard key={c.id} c={c} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
