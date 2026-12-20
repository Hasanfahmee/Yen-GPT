import Link from "next/link";

import {
  NOTICE_KINDS,
  isNoticeKind,
  noticeKindLabel,
  topicLabel,
} from "@/lib/college";
import { formatDate, listNotices } from "@/lib/server/college/content";
import { cn } from "@/lib/utils";

import { Badge, Empty, PageHeader } from "../ui";

export const metadata = { title: "College notices" };

export default async function NoticesPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>;
}) {
  const { kind } = await searchParams;
  const active = isNoticeKind(kind) ? kind : null;
  const notices = await listNotices({ kind: active ?? undefined });

  return (
    <>
      <PageHeader
        kicker="Notices & announcements"
        title="What the college has announced."
      >
        College and department notices, exam notifications, holidays, circulars,
        events and deadlines, newest first.
      </PageHeader>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Filter by type"
      >
        {[{ slug: null, label: "All" }, ...NOTICE_KINDS].map((k) => (
          <Link
            key={k.slug ?? "all"}
            href={
              k.slug ? `/college/notices?kind=${k.slug}` : "/college/notices"
            }
            aria-current={active === k.slug ? "true" : undefined}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[length:var(--text-xs)] font-medium",
              active === k.slug
                ? "border-[var(--mint-700)] bg-[var(--mint-100)] text-[color:var(--mint-700)]"
                : "border-[color:var(--border-soft)] text-[color:var(--color-ink-muted)] hover:bg-[var(--surface-soft)]",
            )}
          >
            {k.label}
          </Link>
        ))}
      </div>
      {notices.length === 0 ? (
        <Empty>No notices in this category.</Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {notices.map((n) => (
            <li
              key={n.id}
              id={`notice-${n.id}`}
              className="glass flex scroll-mt-24 flex-col gap-2 rounded-[var(--radius-lg)] p-5 target:ring-2 target:ring-[var(--mint-300)]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{noticeKindLabel(n.kind)}</Badge>
                {n.pinned && <Badge tone="lavender">Pinned</Badge>}
                {n.department && <Badge tone="plain">{n.department}</Badge>}
                <Badge tone="plain">{topicLabel(n.topic)}</Badge>
                <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  Published {formatDate(n.publishedAt)}
                </span>
              </div>
              <h2 className="text-[length:var(--text-base)] font-semibold">
                {n.title}
              </h2>
              {(n.eventDate || n.deadline) && (
                <p className="text-[length:var(--text-xs)] font-medium text-[color:var(--lavender-800)]">
                  {n.eventDate && <>Event: {formatDate(n.eventDate)} </>}
                  {n.deadline && <>Deadline: {formatDate(n.deadline)}</>}
                </p>
              )}
              <p className="text-[length:var(--text-sm)] leading-relaxed whitespace-pre-line text-[color:var(--color-ink-muted)]">
                {n.body}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
