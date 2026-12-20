"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function MobileBottomBar({
  readingCourseId = null,
  readingCourseIds = readingCourseId ? [readingCourseId] : [],
}: {
  readingCourseId?: string | null;
  readingCourseIds?: string[];
}) {
  const pathname = usePathname() ?? "";
  const pathCourseId = pathname.match(/^\/courses\/([^/]+)\/read(?:\/|$)/)?.[1];
  const activeReadingCourseId =
    pathCourseId && readingCourseIds.includes(pathCourseId)
      ? pathCourseId
      : readingCourseId;
  const tabs = [
    {
      label: "Home",
      href: "/",
      active: pathname === "/",
      icon: <path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9" />,
    },
    {
      label: "Chat",
      href: "/chat",
      active: pathname.startsWith("/chat"),
      icon: (
        <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z" />
      ),
    },
    {
      label: "Guided",
      href: "/session/new",
      active: pathname.startsWith("/session"),
      icon: (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m16 8-2.5 5.5L8 16l2.5-5.5L16 8Z" />
        </>
      ),
    },
    ...(activeReadingCourseId
      ? [
          {
            label: "Reading",
            href: `/courses/${activeReadingCourseId}/read`,
            active: /^\/courses\/[^/]+\/read(?:\/|$)/.test(pathname),
            icon: (
              <>
                <path d="M12 5v16M3 4c4-1 6 0 9 2 3-2 5-3 9-2v15c-4-1-6 0-9 2-3-2-5-3-9-2V4Z" />
              </>
            ),
          },
        ]
      : []),
    {
      label: "Courses",
      href: "/courses",
      active: pathname.startsWith("/courses") && !pathname.includes("/read"),
      icon: (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      ),
    },
    {
      label: "College",
      href: "/college",
      active: pathname.startsWith("/college"),
      icon: (
        <>
          <path d="M3 9.5 12 4l9 5.5M5 10v8m4-8v8m6-8v8m4-8v8M3 20h18" />
        </>
      ),
    },
  ];

  return (
    <nav
      aria-label="Primary"
      className="glass-strong fixed inset-x-0 bottom-0 z-40 border-t lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="mx-auto flex h-14 max-w-lg items-stretch px-2">
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.active ? "page" : undefined}
            className={cn(
              "my-1 flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[var(--radius)] text-[length:var(--text-2xs)] font-medium transition-colors",
              tab.active
                ? "bg-[var(--mint-100)] text-[var(--mint-700)]"
                : "text-[var(--color-ink-subtle)] hover:bg-[var(--surface-soft)]",
            )}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {tab.icon}
            </svg>
            <span>{tab.label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
