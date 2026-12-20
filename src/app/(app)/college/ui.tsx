import Link from "next/link";

import type { SnippetPart } from "@/lib/server/college/text";
import { cn } from "@/lib/utils";

export const eyebrow =
  "text-[length:var(--text-2xs)] font-semibold uppercase tracking-[0.18em] text-[color:var(--color-ink-subtle)]";

export function PageHeader({
  kicker,
  title,
  children,
}: {
  kicker: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3">
      <p className={eyebrow}>{kicker}</p>
      <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.025em] text-[color:var(--mint-900)]">
        {title}
      </h1>
      {children && (
        <div
          className="text-[length:var(--text-base)] leading-relaxed text-[color:var(--color-ink-muted)]"
          style={{ maxWidth: "var(--reading-max)" }}
        >
          {children}
        </div>
      )}
    </header>
  );
}

export function Snippet({ parts }: { parts: SnippetPart[] }) {
  return (
    <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
      {parts.map((p, i) =>
        p.match ? (
          <mark
            key={i}
            className="rounded bg-[var(--mint-100)] px-0.5 font-medium text-[color:var(--color-ink)]"
          >
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </p>
  );
}

export function Badge({
  children,
  tone = "mint",
}: {
  children: React.ReactNode;
  tone?: "mint" | "lavender" | "plain";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold",
        tone === "mint" && "bg-[var(--mint-100)] text-[color:var(--mint-700)]",
        tone === "lavender" &&
          "bg-[var(--lavender-100)] text-[color:var(--lavender-800)]",
        tone === "plain" &&
          "bg-[var(--surface-soft)] text-[color:var(--color-ink-muted)]",
      )}
    >
      {children}
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-[color:var(--border-soft)] px-5 py-8 text-center text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
      {children}
    </div>
  );
}

export function SearchBox({
  defaultValue = "",
  action = "/college/search",
  autoFocus = false,
  extra,
}: {
  defaultValue?: string;
  action?: string;
  autoFocus?: boolean;
  extra?: React.ReactNode;
}) {
  return (
    <form action={action} method="get" role="search" className="flex gap-2">
      <label htmlFor="college-q" className="sr-only">
        Search the college
      </label>
      <input
        id="college-q"
        name="q"
        type="search"
        defaultValue={defaultValue}
        autoFocus={autoFocus}
        placeholder="Search rules, fees, notices, forms, FAQs..."
        className="h-11 min-w-0 flex-1 rounded-[var(--radius)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]"
      />
      {extra}
      <button
        type="submit"
        className="h-11 shrink-0 rounded-[var(--radius)] bg-[var(--button-bg)] px-5 text-[length:var(--text-sm)] font-medium shadow-[var(--shadow-btn)] hover:bg-[var(--button-hover)]"
        style={{ color: "var(--button-ink)" }}
      >
        Search
      </button>
    </form>
  );
}

export function ContactCard({
  c,
}: {
  c: {
    id?: string;
    name: string;
    role: string;
    department?: string;
    phone: string;
    email: string;
    location: string;
    hours: string;
    emergency?: boolean;
  };
}) {
  return (
    <div
      id={c.id ? `contact-${c.id}` : undefined}
      className="glass flex flex-col gap-1.5 rounded-[var(--radius-lg)] p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
            {c.name}
          </p>
          {(c.role || c.department) && (
            <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              {[c.role, c.department].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {c.emergency && <Badge tone="lavender">Emergency</Badge>}
      </div>
      <dl className="flex flex-col gap-0.5 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
        {c.phone && (
          <div>
            <dt className="sr-only">Phone</dt>
            <dd>
              <a
                className="font-medium text-[color:var(--mint-700)] hover:underline"
                href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}
              >
                {c.phone}
              </a>
            </dd>
          </div>
        )}
        {c.email && (
          <div>
            <dt className="sr-only">Email</dt>
            <dd>
              <a className="hover:underline" href={`mailto:${c.email}`}>
                {c.email}
              </a>
            </dd>
          </div>
        )}
        {c.location && <div>{c.location}</div>}
        {c.hours && <div>{c.hours}</div>}
      </dl>
    </div>
  );
}

export function LinkCard({
  href,
  title,
  children,
}: {
  href: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="glass group flex flex-col gap-1.5 rounded-[var(--radius-lg)] p-4 transition-[border-color,box-shadow] hover:border-[var(--mint-300)] hover:shadow-[var(--shadow-card)]"
    >
      <span className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
        {title}
      </span>
      {children}
    </Link>
  );
}
