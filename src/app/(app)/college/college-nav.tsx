"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/college", label: "Overview", exact: true },
  { href: "/college/assistant", label: "Ask the assistant" },
  { href: "/college/search", label: "Search" },
  { href: "/college/notices", label: "Notices" },
  { href: "/college/documents", label: "Documents" },
  { href: "/college/help", label: "Help & contacts" },
];

export function CollegeNav({ isStaff }: { isStaff: boolean }) {
  const pathname = usePathname() ?? "";
  const links = isStaff
    ? [...LINKS, { href: "/college/manage", label: "Manage" }]
    : LINKS;
  return (
    <nav
      aria-label="College"
      className="flex gap-1 overflow-x-auto border-b border-[color:var(--border-soft)] pb-2"
    >
      {links.map((l) => {
        const active =
          "exact" in l && l.exact
            ? pathname === l.href
            : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-2 text-[length:var(--text-xs)] font-medium transition-colors hover:bg-[var(--surface-soft)]",
              active
                ? "bg-[var(--surface-soft)] font-semibold text-[color:var(--color-ink)]"
                : "text-[color:var(--color-ink-muted)]",
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
