"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";

import { cn } from "@/lib/utils";
import { springSnappy } from "@/lib/motion";

type Mode = {
  label: string;
  href: string;
  match: (pathname: string) => boolean;
};

function modesFor(readingCourseId: string | null): Mode[] {
  return [
    { label: "Chat", href: "/chat", match: (p) => p.startsWith("/chat") },
    {
      label: "Guided",
      href: "/session/new",
      match: (p) => p.startsWith("/session"),
    },
    ...(readingCourseId
      ? [
          {
            label: "Reading",
            href: `/courses/${readingCourseId}/read`,
            match: (p: string) => /^\/courses\/[^/]+\/read(?:\/|$)/.test(p),
          },
        ]
      : []),
  ];
}

export function ModeSwitch({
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
  const MODES = modesFor(activeReadingCourseId);

  return (
    <div
      className={cn(
        "glass-soft inline-flex items-center gap-0.5 rounded-full p-0.5",
      )}
      role="navigation"
      aria-label="Mode"
    >
      {MODES.map((mode) => {
        const active = mode.match(pathname);
        return (
          <Link
            key={mode.href}
            href={mode.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative rounded-full px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]",
              active
                ? "font-semibold text-[color:var(--button-ink)]"
                : "text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]",
            )}
          >
            {active && (
              <motion.span
                layoutId="mode-switch-pill"
                aria-hidden="true"
                className="absolute inset-0 rounded-full bg-[color:var(--button-bg)] shadow-sm"
                transition={springSnappy}
              />
            )}
            <span className="relative">{mode.label}</span>
          </Link>
        );
      })}
    </div>
  );
}
