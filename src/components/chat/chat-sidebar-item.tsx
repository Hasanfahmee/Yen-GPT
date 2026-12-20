"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { durations, easeOutCurve, springSoft } from "@/lib/motion";
import { cn } from "@/lib/utils";

type ChatSidebarItemProps = {
  id: string;
  title: string;
  courseTitle?: string | null;
  active: boolean;
  menuOpen: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onDelete: (id: string) => void;
};

export function ChatSidebarItem({
  id,
  title,
  courseTitle,
  active,
  menuOpen,
  onOpenMenu,
  onCloseMenu,
  onDelete,
}: ChatSidebarItemProps) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(title);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const renameInFlight = useRef(false);

  useEffect(() => {
    if (renaming) {
      const t = setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [renaming]);

  useEffect(() => {
    if (!renaming) {
      const t = setTimeout(() => setDraft(title), 0);
      return () => clearTimeout(t);
    }
  }, [title, renaming]);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (!rowRef.current?.contains(e.target as Node)) onCloseMenu();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onCloseMenu();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen, onCloseMenu]);

  async function commitRename() {
    if (renameInFlight.current) return;
    const next = draft.trim();
    if (next.length === 0 || next === title) {
      setRenaming(false);
      setDraft(title);
      return;
    }
    renameInFlight.current = true;
    setBusy(true);
    try {
      const res = await fetch(`/api/chat/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: next }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Could not rename the chat.");
      }
      setRenaming(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
      setDraft(title);
      setRenaming(false);
    } finally {
      renameInFlight.current = false;
      setBusy(false);
    }
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      void commitRename();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setDraft(title);
      setRenaming(false);
    }
  }

  if (renaming) {
    return (
      <div className="px-2 py-1.5">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleRenameKeyDown}
          onBlur={() => void commitRename()}
          disabled={busy}
          aria-label="Rename chat"
          maxLength={80}
          className="w-full rounded-[var(--radius-sm)] border border-[color:var(--lavender-400)] bg-[color:var(--surface-strong)] px-2 py-1 text-[length:var(--text-xs)] text-[color:var(--color-ink)] focus:outline-none"
        />
      </div>
    );
  }

  return (
    <>
      <div
        ref={rowRef}
        className="group relative flex items-center rounded-[var(--radius-sm)] transition-colors hover:bg-[color:var(--surface-2)]"
      >
        {active && (
          <motion.span
            layoutId="chat-active-pill"
            transition={springSoft}
            aria-hidden="true"
            className="absolute inset-0 rounded-[var(--radius-sm)] bg-[color:var(--surface-1)]"
          />
        )}

        <Link
          href={`/chat/${id}`}
          className={cn(
            "relative z-10 min-w-0 flex-1 px-2 py-2 text-[length:var(--text-xs)]",
            active
              ? "font-medium text-[color:var(--color-ink)]"
              : "text-[color:var(--color-ink-muted)]",
          )}
        >
          <AnimatedTitle title={title} />
          {courseTitle && (
            <span className="block truncate text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]">
              {courseTitle}
            </span>
          )}
        </Link>

        {menuOpen ? (
          <div className="relative z-10 flex shrink-0 flex-col items-stretch gap-0.5 pr-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCloseMenu();
                setRenaming(true);
              }}
              className="min-h-9 rounded-[var(--radius-sm)] px-2 text-left text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)] hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[color:var(--mint-700)]"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCloseMenu();
                setConfirmOpen(true);
              }}
              className="min-h-9 rounded-[var(--radius-sm)] px-2 text-left text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)] hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[color:var(--mint-700)]"
            >
              Delete
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenMenu();
            }}
            aria-label={`Options for ${title}`}
            aria-expanded={menuOpen}
            className={cn(
              "relative z-10 mr-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--color-ink-subtle)] transition-opacity hover:bg-[color:var(--surface-2)] hover:text-[color:var(--color-ink)]",
              "opacity-100 group-hover:opacity-100 focus-visible:opacity-100 lg:opacity-0",
              "[@media(hover:none)]:opacity-100",
              active && "lg:opacity-100",
            )}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <circle cx="3" cy="7" r="1.2" fill="currentColor" />
              <circle cx="7" cy="7" r="1.2" fill="currentColor" />
              <circle cx="11" cy="7" r="1.2" fill="currentColor" />
            </svg>
          </button>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Delete this chat?"
        description={
          <p>
            This permanently deletes the conversation, its messages and files,
            and any proof saved from it, including proof history. This cannot be
            undone.
          </p>
        }
        confirmLabel="Delete chat"
        onConfirm={() => {
          setConfirmOpen(false);
          onDelete(id);
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}

function AnimatedTitle({ title }: { title: string }) {
  return (
    <span className="relative block min-w-0">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={title}
          initial={{ opacity: 0, clipPath: "inset(0 100% 0 0)" }}
          animate={{ opacity: 1, clipPath: "inset(0 0% 0 0)" }}
          exit={{
            opacity: 0,
            filter: "blur(3px)",
            transition: { duration: 0.2 },
          }}
          transition={{ duration: durations.slow, ease: easeOutCurve }}
          className="block truncate"
        >
          {title}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}
