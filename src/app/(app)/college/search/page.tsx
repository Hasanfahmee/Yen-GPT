import Link from "next/link";

import { getCurrentUser } from "@/lib/auth";
import {
  COLLEGE_SOURCE_TYPES,
  SOURCE_TYPE_LABEL,
  isCollegeTopic,
  topicLabel,
  type CollegeSourceType,
} from "@/lib/college";
import {
  searchCollege,
  type SearchResult,
} from "@/lib/server/college/retrieve";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { cn } from "@/lib/utils";

import { Badge, Empty, PageHeader, SearchBox, Snippet } from "../ui";

export const metadata = { title: "Search the college" };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string; topic?: string }>;
}) {
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 200);
  const type = (COLLEGE_SOURCE_TYPES as readonly string[]).includes(
    sp.type ?? "",
  )
    ? (sp.type as CollegeSourceType)
    : null;
  const topic = isCollegeTopic(sp.topic) ? sp.topic : null;

  let results: SearchResult[] = [];
  let limited = false;
  if (q.length >= 2) {
    const user = await getCurrentUser();
    const limit = user
      ? await checkCustomLimit(`collegesearch:${user.id}`, 30)
      : { allowed: false };
    if (limit.allowed) {
      results = await searchCollege(q, {
        types: type ? [type] : undefined,
        topic,
      });
    } else {
      limited = true;
    }
  }

  const counts = new Map<string, number>();
  for (const r of results)
    counts.set(r.sourceType, (counts.get(r.sourceType) ?? 0) + 1);

  const hrefFor = (t: CollegeSourceType | null) => {
    const p = new URLSearchParams({ q });
    if (t) p.set("type", t);
    if (topic) p.set("topic", topic);
    return `/college/search?${p.toString()}`;
  };

  return (
    <>
      <PageHeader
        kicker="Universal college search"
        title="One search box for everything."
      >
        Rules, PDFs, notices, fees, FAQs, forms and contacts, searched together.
        Try &quot;fine for losing ID card&quot;.
      </PageHeader>
      <SearchBox defaultValue={q} autoFocus={q.length === 0} />

      {limited && (
        <Empty>
          Too many searches in a short time. Wait a moment and try again.
        </Empty>
      )}

      {q.length >= 2 && !limited && (
        <>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Filter by type"
          >
            <FilterLink href={hrefFor(null)} active={!type}>
              All ({results.length})
            </FilterLink>
            {COLLEGE_SOURCE_TYPES.map((t) => (
              <FilterLink key={t} href={hrefFor(t)} active={type === t}>
                {SOURCE_TYPE_LABEL[t]}
                {!type && counts.get(t) ? ` (${counts.get(t)})` : ""}
              </FilterLink>
            ))}
          </div>
          {topic && (
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              Showing results in <strong>{topicLabel(topic)}</strong>.{" "}
              <Link
                className="underline"
                href={`/college/search?q=${encodeURIComponent(q)}`}
              >
                Search everything
              </Link>
            </p>
          )}
          {results.length === 0 ? (
            <Empty>
              Nothing matched &quot;{q}&quot;. Try different words, or{" "}
              <Link
                className="font-semibold underline"
                href={`/college/assistant?q=${encodeURIComponent(q)}`}
              >
                ask the assistant
              </Link>
              .
            </Empty>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Search results">
              {results.map((r) => (
                <li
                  key={`${r.sourceType}-${r.sourceId}`}
                  className="glass flex flex-col gap-2 rounded-[var(--radius-lg)] p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge>
                      {SOURCE_TYPE_LABEL[r.sourceType].replace(/s$/, "")}
                    </Badge>
                    <Badge tone="plain">{topicLabel(r.topic)}</Badge>
                    <a
                      href={r.href}
                      target={
                        r.sourceType === "document" ? "_blank" : undefined
                      }
                      rel="noreferrer"
                      className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)] hover:underline"
                    >
                      {r.title}
                    </a>
                  </div>
                  {r.matches.map((m, i) => (
                    <div key={i} className="flex flex-col gap-0.5">
                      {(m.page || m.locator) && (
                        <span className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)]">
                          {m.page ? `Page ${m.page}` : m.locator}
                        </span>
                      )}
                      <Snippet parts={m.snippet} />
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function FilterLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={cn(
        "rounded-full border px-3 py-1.5 text-[length:var(--text-xs)] font-medium",
        active
          ? "border-[var(--mint-700)] bg-[var(--mint-100)] text-[color:var(--mint-700)]"
          : "border-[color:var(--border-soft)] text-[color:var(--color-ink-muted)] hover:bg-[var(--surface-soft)]",
      )}
    >
      {children}
    </Link>
  );
}
