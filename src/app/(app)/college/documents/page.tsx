import Link from "next/link";

import { LinkButton } from "@/components/ui/button";
import { COLLEGE_TOPICS, isCollegeTopic, topicLabel } from "@/lib/college";
import { formatDate } from "@/lib/server/college/content";
import { listReadyDocuments } from "@/lib/server/college/documents";
import { cn } from "@/lib/utils";

import { Badge, Empty, PageHeader } from "../ui";

export const metadata = { title: "College documents" };

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ topic?: string; f?: string }>;
}) {
  const sp = await searchParams;
  const topic = isCollegeTopic(sp.topic) ? sp.topic : null;
  const filter = (typeof sp.f === "string" ? sp.f : "")
    .trim()
    .toLowerCase()
    .slice(0, 80);
  let docs = await listReadyDocuments(topic);
  if (filter) {
    docs = docs.filter((d) =>
      `${d.title} ${d.description} ${d.fileName}`
        .toLowerCase()
        .includes(filter),
    );
  }

  return (
    <>
      <PageHeader kicker="Documents & PDFs" title="The official documents.">
        Handbooks, calendars, rules, fee structures, forms and guidelines. To
        search inside them, use{" "}
        <Link className="font-semibold underline" href="/college/search">
          college search
        </Link>
        .
      </PageHeader>

      <form method="get" className="flex flex-wrap gap-2">
        <label htmlFor="f" className="sr-only">
          Filter documents by name
        </label>
        <input
          id="f"
          name="f"
          defaultValue={filter}
          placeholder="Filter by name"
          className="h-10 min-w-0 flex-1 rounded-[var(--radius)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 text-[16px] md:text-[length:var(--text-sm)]"
        />
        <label htmlFor="topic" className="sr-only">
          Topic
        </label>
        <select
          id="topic"
          name="topic"
          defaultValue={topic ?? ""}
          className="h-10 rounded-[var(--radius)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 text-[length:var(--text-sm)]"
        >
          <option value="">All topics</option>
          {COLLEGE_TOPICS.map((t) => (
            <option key={t.slug} value={t.slug}>
              {t.label}
            </option>
          ))}
        </select>
        <button className="h-10 rounded-[var(--radius)] border border-[color:var(--border-soft)] px-4 text-[length:var(--text-sm)] font-medium hover:bg-[var(--surface-soft)]">
          Apply
        </button>
      </form>

      {docs.length === 0 ? (
        <Empty>No documents match.</Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {docs.map((d) => (
            <li
              key={d.id}
              className={cn(
                "glass flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] p-4",
              )}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="text-[length:var(--text-sm)] font-semibold">
                  {d.title}
                </p>
                {d.description && (
                  <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                    {d.description}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Badge>{topicLabel(d.topic)}</Badge>
                  <Badge tone="plain">
                    {d.mediaType === "application/pdf"
                      ? `PDF${d.pageCount ? `, ${d.pageCount} pages` : ""}`
                      : "Text"}
                  </Badge>
                  {d.effectiveDate && (
                    <Badge tone="plain">
                      Effective {formatDate(d.effectiveDate)}
                    </Badge>
                  )}
                </div>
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
      )}
    </>
  );
}
