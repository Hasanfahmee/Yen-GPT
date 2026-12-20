"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useChatContext } from "./chat-context";

export type NewChatCourse = { id: string; title: string };

export function NewChatButton({
  currentCourseId,
  onStart,
}: {
  currentCourseId?: string | null;
  onStart?: () => void;
}) {
  const router = useRouter();
  const context = useChatContext();
  const courseId =
    currentCourseId === undefined ? context.courseId : currentCourseId;
  return (
    <button
      type="button"
      onClick={() => {
        onStart?.();
        const fresh = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        router.push(
          `/chat?${courseId ? `course=${encodeURIComponent(courseId)}&` : ""}fresh=${fresh}`,
        );
      }}
      className="inline-flex min-h-11 w-full items-center gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-soft)] bg-[var(--surface-2)] px-3.5 text-[length:var(--text-xs)] font-semibold text-[var(--color-ink)] transition-colors hover:bg-[var(--surface-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mint-700)]"
    >
      <span
        aria-hidden="true"
        className="text-[length:var(--text-lg)] leading-none text-[var(--mint-700)]"
      >
        +
      </span>
      New chat
    </button>
  );
}

export function ChatContextSelector({
  courses,
  value,
  onChange,
}: {
  courses: NewChatCourse[];
  value: string | null;
  onChange: (courseId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const title =
    courses.find((course) => course.id === value)?.title ?? "General chat";
  const filtered = courses.filter((course) =>
    course.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("pointerdown", outside);
    const frame = requestAnimationFrame(() => {
      if (courses.length > 4) searchRef.current?.focus();
      else
        listRef.current
          ?.querySelector<HTMLElement>('[aria-selected="true"]')
          ?.focus();
    });
    return () => {
      document.removeEventListener("pointerdown", outside);
      cancelAnimationFrame(frame);
    };
  }, [open, courses.length]);

  function close() {
    setOpen(false);
    setQuery("");
  }

  function select(id: string | null) {
    onChange(id);
    close();
    triggerRef.current?.focus();
  }

  function handleKeys(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      triggerRef.current?.focus();
      return;
    }
    if (
      event.target instanceof HTMLInputElement &&
      ["Home", "End"].includes(event.key)
    )
      return;
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const options = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ??
        [],
    );
    if (!options.length) return;
    event.preventDefault();
    const current = options.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? options.length - 1
          : event.key === "ArrowDown"
            ? (current + 1) % options.length
            : (current <= 0 ? options.length : current) - 1;
    options[next]?.focus();
  }

  const optionClass = (selected: boolean) =>
    cn(
      "flex min-h-11 w-full items-center justify-between gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[length:var(--text-xs)] focus-visible:outline-2 focus-visible:outline-[var(--mint-700)]",
      selected
        ? "bg-[var(--mint-100)] font-semibold text-[var(--mint-700)]"
        : "text-[var(--color-ink)] hover:bg-[var(--surface-2)]",
    );

  return (
    <div
      ref={rootRef}
      className="relative max-w-full min-w-0"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
          triggerRef.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          close();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Chat context: ${title}`}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-haspopup="listbox"
        onClick={() => {
          setQuery("");
          setOpen((previous) => !previous);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setQuery("");
            setOpen(true);
          }
        }}
        className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 text-[length:var(--text-xs)] font-medium text-[var(--mint-700)] hover:bg-[var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[var(--mint-700)]"
      >
        <svg
          aria-hidden="true"
          width="15"
          height="15"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M3 4h5a2 2 0 0 1 2 2v11a3 3 0 0 0-3-2H3V4Zm14 0h-5a2 2 0 0 0-2 2v11a3 3 0 0 1 3-2h4V4Z" />
        </svg>
        <span className="min-w-0 truncate">{title}</span>
        <svg
          className="shrink-0"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m3 4.5 3 3 3-3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
      {open && (
        <div
          className="glass-strong absolute bottom-full left-0 z-30 mb-2 flex max-h-[min(45dvh,22rem)] w-[min(22rem,calc(100vw-3rem))] flex-col rounded-[var(--radius-md)] p-2 shadow-[var(--shadow-card)]"
          onKeyDown={handleKeys}
        >
          <p className="px-3 pt-1 pb-2 text-[length:var(--text-2xs)] font-semibold text-[var(--color-ink-muted)]">
            Chat context
          </p>
          {courses.length > 4 && (
            <input
              ref={searchRef}
              type="search"
              aria-label="Find a course"
              placeholder="Find a course"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="mb-2 min-h-10 w-full rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--surface-2)] px-3 text-[16px] text-[var(--color-ink)] placeholder:text-[var(--color-ink-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--mint-700)] sm:text-[length:var(--text-xs)]"
            />
          )}
          <div
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label="Chat context"
            className="min-h-0 overflow-y-auto overscroll-contain"
          >
            <button
              type="button"
              role="option"
              aria-selected={value === null}
              onClick={() => select(null)}
              className={optionClass(value === null)}
            >
              <span>General chat</span>
              <span aria-hidden="true">{value === null ? "✓" : ""}</span>
            </button>
            <div
              role="presentation"
              className="mx-3 my-1 border-t border-[var(--border-soft)]"
            />
            {filtered.map((course) => (
              <button
                type="button"
                key={course.id}
                role="option"
                aria-selected={course.id === value}
                onClick={() => select(course.id)}
                className={optionClass(course.id === value)}
              >
                <span className="min-w-0 break-words">{course.title}</span>
                <span className="shrink-0" aria-hidden="true">
                  {value === course.id ? "✓" : ""}
                </span>
              </button>
            ))}
            {filtered.length === 0 && (
              <p
                role="status"
                className="px-3 py-3 text-[length:var(--text-xs)] text-[var(--color-ink-subtle)]"
              >
                No matching courses
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
