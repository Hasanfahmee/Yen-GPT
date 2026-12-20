"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";

import { cn } from "@/lib/utils";
import { LinkButton } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { scaleIn } from "@/lib/motion";
import { useIsMac } from "@/lib/hooks/use-shortcuts";
import { ModeSwitch } from "./mode-switch";
import { useShell } from "./shell-provider";

type NavUser = { name: string | null; email: string; isAdmin?: boolean };

type ReadingCourse = { id: string; title: string } | null;

type NavProps = {
  user: NavUser | null;
  readingCourse?: ReadingCourse;
  readingCourseIds?: string[];
};

export function Nav({
  user,
  readingCourse = null,
  readingCourseIds,
}: NavProps) {
  const { drawerOpen, setDrawerOpen, setPaletteOpen, sidebarLabel } =
    useShell();
  const mac = useIsMac();
  const pathname = usePathname() ?? "";

  return (
    <nav
      aria-label="Main navigation"
      className={cn(
        "sticky top-0 z-50",
        "flex items-center justify-between",
        "px-4 py-3.5 sm:px-6",
        "border-b border-[var(--border-soft)] bg-[var(--surface-frost)]",
      )}
    >
      <div className="flex items-center gap-1">
        {user && sidebarLabel && (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={sidebarLabel}
            title={sidebarLabel}
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            aria-controls="mobile-history-drawer"
            className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--surface-2)] hover:text-[color:var(--color-ink)] lg:hidden"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3 5.5A6.5 6.5 0 1 1 2.5 11M3 2v3.5h3.5M9 5.5V9l2.5 1.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        <Link
          href="/"
          className="flex items-center gap-2.5 font-sans text-[length:var(--text-lg)] font-semibold tracking-tight text-[color:var(--mint-900)]"
        >
          Yen GPT
        </Link>
      </div>

      <div className="flex items-center gap-3">
        {user ? (
          <>
            <div className="hidden items-center gap-1 lg:flex">
              {[
                { href: "/college", label: "College" },
                { href: "/courses", label: "Courses" },
                { href: "/portfolio", label: "Portfolio" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={
                    pathname === item.href ||
                    (item.href === "/college" &&
                      pathname.startsWith("/college"))
                      ? "page"
                      : undefined
                  }
                  className={cn(
                    "rounded-full px-3 py-2 text-[length:var(--text-xs)] font-medium hover:bg-[var(--surface-soft)]",
                    pathname === item.href
                      ? "bg-[var(--surface-soft)] text-[var(--color-ink)]"
                      : "text-[var(--color-ink-muted)]",
                  )}
                >
                  {item.label}
                </Link>
              ))}
            </div>
            <div className="hidden sm:block">
              <ModeSwitch
                readingCourseId={readingCourse?.id ?? null}
                readingCourseIds={readingCourseIds}
              />
            </div>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command palette"
              className="inline-flex h-10 items-center gap-1 rounded-full px-2 text-[color:var(--color-ink-subtle)] transition-colors hover:bg-white/40 hover:text-[color:var(--color-ink)]"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <circle
                  cx="8.5"
                  cy="8.5"
                  r="5.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="m13 13 4 4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
              <span className="ml-1 hidden items-center gap-1 md:inline-flex">
                <kbd>{mac ? "⌘" : "Ctrl"}</kbd>
                <kbd>K</kbd>
              </span>
            </button>

            <AvatarMenu user={user} />
          </>
        ) : (
          <div className="flex items-center gap-2">
            <LinkButton href="/auth/sign-in" variant="ghost" size="sm">
              Sign in
            </LinkButton>
            <LinkButton href="/auth/sign-up" size="sm">
              Sign up
            </LinkButton>
          </div>
        )}
      </div>
    </nav>
  );
}

const menuItemClass = cn(
  "flex w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-3 py-2.5",
  "text-left font-medium text-[color:var(--color-ink-muted)] text-[length:var(--text-xs)]",
  "transition-colors hover:bg-white/60 hover:text-[color:var(--color-ink)]",
  "focus-visible:bg-white/60 focus-visible:text-[color:var(--color-ink)]",
);

function AvatarMenu({ user }: { user: NavUser }) {
  const { setShortcutsOpen } = useShell();
  const pathname = usePathname();
  const [open, setOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const menuId = React.useId();

  const initial = (user.name?.trim() || user.email || "?")
    .charAt(0)
    .toUpperCase();

  React.useEffect(() => {
    const timer = setTimeout(() => setOpen(false), 0);
    return () => clearTimeout(timer);
  }, [pathname]);

  React.useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [open]);

  function onMenuKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Tab") {
      setOpen(false);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    const delta = e.key === "ArrowDown" ? 1 : -1;
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : (current + delta + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Account menu"
        className="flex h-11 w-11 items-center justify-center rounded-full"
      >
        <span
          aria-hidden="true"
          className="flex h-9 w-9 items-center justify-center rounded-full text-[length:var(--text-sm)] font-semibold text-[#0d3320]"
          style={{
            background:
              "linear-gradient(135deg, var(--mint-300), var(--lavender-400))",
          }}
        >
          {initial}
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label="Account"
            className="glass-strong absolute right-0 z-[60] mt-2 w-60 origin-top-right rounded-[var(--radius)] p-1.5"
            variants={scaleIn}
            initial="hidden"
            animate="visible"
            exit="hidden"
            onKeyDown={onMenuKeyDown}
          >
            <div className="px-3 pt-2 pb-2.5">
              <p className="truncate text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink)]">
                {user.name ?? user.email}
              </p>
              {user.name && (
                <p className="truncate text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  {user.email}
                </p>
              )}
            </div>
            <div
              className="mx-1.5 mb-1 border-t border-[color:var(--border-ink)]"
              aria-hidden="true"
            />

            <Link
              href="/portfolio"
              role="menuitem"
              className={menuItemClass}
              onClick={() => setOpen(false)}
            >
              Portfolio of proof
            </Link>

            <Link
              href="/courses"
              role="menuitem"
              className={menuItemClass}
              onClick={() => setOpen(false)}
            >
              Courses
            </Link>

            <Link
              href="/settings"
              role="menuitem"
              className={menuItemClass}
              onClick={() => setOpen(false)}
            >
              Settings
            </Link>

            {user.isAdmin && (
              <Link
                href="/admin"
                role="menuitem"
                className={menuItemClass}
                onClick={() => setOpen(false)}
              >
                Admin
              </Link>
            )}

            <button
              type="button"
              role="menuitem"
              className={menuItemClass}
              onClick={() => {
                setOpen(false);
                setShortcutsOpen(true);
              }}
            >
              Keyboard shortcuts
            </button>

            <div className="px-3 py-2">
              <ThemeToggle compact className="w-full" />
            </div>

            <div
              className="mx-1.5 mt-1 border-t border-[color:var(--border-ink)]"
              aria-hidden="true"
            />
            <div className="flex items-center gap-4 px-3 py-2 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              <Link
                href="/privacy"
                onClick={() => setOpen(false)}
                className="hover:text-[color:var(--color-ink)]"
              >
                Privacy
              </Link>
              <Link
                href="/terms"
                onClick={() => setOpen(false)}
                className="hover:text-[color:var(--color-ink)]"
              >
                Terms
              </Link>
            </div>

            <form action="/auth/sign-out" method="post">
              <button type="submit" role="menuitem" className={menuItemClass}>
                Sign out
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
