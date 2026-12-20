"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";

export type SidebarSession = {
  id: string;
  problemText: string;
  subjectSlug: string;
  status: string;
  timeAgo: string;
};

export function SessionSidebarItem({ session }: { session: SidebarSession }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [hidden, setHidden] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const isActive = pathname === `/session/${session.id}`;

  async function confirmDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/session/${session.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not delete the session.",
        );
      }
      setConfirmOpen(false);
      setHidden(true);
      if (isActive) router.push("/");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
      setDeleting(false);
    }
  }

  return (
    <>
      <AnimatePresence initial={false}>
        {!hidden && (
          <motion.li
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="group relative overflow-hidden"
          >
            <Link
              href={`/session/${session.id}`}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex items-start gap-2.5 rounded-[var(--radius-sm)] px-2 py-2 pr-8 transition-colors",
                isActive
                  ? "bg-[color:var(--surface-1)]"
                  : "hover:bg-[color:var(--surface-2)]",
              )}
            >
              <StatusDot status={session.status} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
                  {session.problemText}
                </span>
                <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  {capitalize(session.subjectSlug)} · {session.timeAgo}
                </span>
              </span>
            </Link>

            <button
              type="button"
              aria-label={`Delete session: ${session.problemText}`}
              onClick={() => setConfirmOpen(true)}
              className={cn(
                "absolute top-2 right-1.5 flex h-6 w-6 items-center justify-center rounded",
                "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
                "text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]",
              )}
            >
              <TrashIcon />
            </button>
          </motion.li>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={confirmOpen}
        title="Delete this session?"
        description={
          <p>
            This permanently deletes the session, its reasoning steps
            {session.status === "completed"
              ? ", and the proof saved to your portfolio"
              : ""}
            . This cannot be undone.
          </p>
        }
        confirmLabel="Delete session"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}

function capitalize(slug: string): string {
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}

function StatusDot({ status }: { status: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
        status === "active" && "animate-pulse bg-[color:var(--mint-500)]",
        status === "completed" && "bg-[color:var(--mint-700)]",
        status !== "active" &&
          status !== "completed" &&
          "border border-[color:var(--lavender-300)] bg-transparent",
      )}
    />
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path
        d="M2.5 3.5h9M5.5 3.5v-1h3v1M3.5 3.5l.5 8a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1l.5-8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
