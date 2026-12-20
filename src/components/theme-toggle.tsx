"use client";

import { useEffect, useId, useState } from "react";
import { motion } from "framer-motion";

import { springSnappy } from "@/lib/motion";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { cn } from "@/lib/utils";

export type ThemeChoice = "light" | "system" | "dark";

function systemPrefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function applyTheme(choice: ThemeChoice) {
  const dark =
    choice === "dark" || (choice === "system" && systemPrefersDark());
  if (dark) document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
}

export function ThemeToggle({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const [choice, setChoice] = useState<ThemeChoice | null>(null);
  const instanceId = useId();

  useEffect(() => {
    function syncChoice() {
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(THEME_STORAGE_KEY);
      } catch {
        /* Storage can be unavailable in private browsing. */
      }
      const next = stored === "light" || stored === "dark" ? stored : "system";
      setChoice(next);
      applyTheme(next);
    }
    const timer = setTimeout(syncChoice, 0);
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) syncChoice();
    };
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<ThemeChoice>).detail;
      setChoice(next);
      applyTheme(next);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("qualia:theme", onThemeChange);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("qualia:theme", onThemeChange);
    };
  }, []);

  useEffect(() => {
    if (choice !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [choice]);

  function select(next: ThemeChoice) {
    setChoice(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* Apply without persistence. */
    }
    window.dispatchEvent(new CustomEvent("qualia:theme", { detail: next }));
    applyTheme(next);
  }

  const options: {
    value: ThemeChoice;
    label: string;
    icon: React.ReactNode;
  }[] = [
    { value: "light", label: "Light", icon: <SunIcon /> },
    { value: "system", label: "System", icon: <MonitorIcon /> },
    { value: "dark", label: "Dark", icon: <MoonIcon /> },
  ];

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn(
        "glass-soft inline-flex gap-0.5 rounded-full p-0.5",
        className,
      )}
    >
      {options.map((opt) => {
        const active = choice === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${opt.label} theme`}
            title={compact ? `${opt.label} theme` : undefined}
            tabIndex={
              active || (choice === null && opt.value === "system") ? 0 : -1
            }
            onClick={() => select(opt.value)}
            onKeyDown={(event) => {
              if (
                ![
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                  "End",
                ].includes(event.key)
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              const index = options.findIndex(
                (option) => option.value === opt.value,
              );
              const nextIndex =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? options.length - 1
                    : (index +
                        (event.key === "ArrowLeft" || event.key === "ArrowUp"
                          ? -1
                          : 1) +
                        options.length) %
                      options.length;
              select(options[nextIndex].value);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                [nextIndex]?.focus();
            }}
            className={cn(
              "relative inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full text-[length:var(--text-xs)] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]",
              compact ? "flex-1 px-2.5 py-1.5" : "px-3.5 py-1.5",
              active
                ? "font-semibold text-[color:var(--button-ink)]"
                : "text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]",
            )}
          >
            {active && choice !== null && (
              <motion.span
                layoutId={`theme-toggle-pill-${instanceId}`}
                aria-hidden="true"
                transition={springSnappy}
                className="absolute inset-0 rounded-full bg-[color:var(--button-bg)] shadow-sm"
              />
            )}
            <span className="relative inline-flex items-center gap-1.5">
              {opt.icon}
              {!compact && opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SunIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="3.2" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 1.5v1.7M8 12.8v1.7M14.5 8h-1.7M3.2 8H1.5M12.6 3.4l-1.2 1.2M4.6 11.4l-1.2 1.2M12.6 12.6l-1.2-1.2M4.6 4.6 3.4 3.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MonitorIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect
        x="1.8"
        y="3"
        width="12.4"
        height="8"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M6 13.5h4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M13.5 9.8A6 6 0 0 1 6.2 2.5a6 6 0 1 0 7.3 7.3Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}
