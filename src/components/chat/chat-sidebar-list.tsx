"use client";

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { SpotIllustration } from "@/components/ui/spot-illustration";
import { durations, easeOutCurve } from "@/lib/motion";
import { useShell } from "@/components/shell/shell-provider";

import { forgetChatCreated, onChatCreated, onChatTitled } from "./chat-events";
import { ChatSidebarItem } from "./chat-sidebar-item";
import { NewChatButton } from "./new-chat-button";

export type SidebarChat = {
  id: string;
  title: string;
  updatedAt: string;
  courseTitle?: string | null;
};

type ChatSidebarListProps = {
  chats: SidebarChat[];
};

type Group = {
  label: string;
  chats: SidebarChat[];
};

function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function groupByRecency(chats: SidebarChat[]): Group[] {
  const today = startOfToday();
  const day = 24 * 60 * 60 * 1000;
  const yesterday = today - day;
  const sevenDaysAgo = today - 7 * day;

  const buckets: Record<string, SidebarChat[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };

  for (const chat of chats) {
    const t = new Date(chat.updatedAt).getTime();
    if (t >= today) buckets.Today.push(chat);
    else if (t >= yesterday) buckets.Yesterday.push(chat);
    else if (t >= sevenDaysAgo) buckets["Previous 7 days"].push(chat);
    else buckets.Older.push(chat);
  }

  return (["Today", "Yesterday", "Previous 7 days", "Older"] as const)
    .map((label) => ({ label, chats: buckets[label] }))
    .filter((g) => g.chats.length > 0);
}

export function ChatSidebarList({ chats }: ChatSidebarListProps) {
  const router = useRouter();
  const { setDrawerOpen } = useShell();
  const pathname = usePathname() ?? "";
  const activeChatId = pathname.startsWith("/chat/")
    ? pathname.slice("/chat/".length).split("/")[0]
    : undefined;

  const [optimistic, setOptimistic] = useState<SidebarChat[]>([]);
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  useEffect(() => {
    return onChatCreated(({ id, title, courseTitle }) => {
      setOptimistic((prev) =>
        prev.some((c) => c.id === id)
          ? prev
          : [
              {
                id,
                title: title ?? "New chat",
                updatedAt: new Date().toISOString(),
                courseTitle: courseTitle ?? null,
              },
              ...prev,
            ],
      );
    });
  }, []);

  const [titleOverrides, setTitleOverrides] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  useEffect(() => {
    return onChatTitled(({ id, title }) => {
      setTitleOverrides((prev) => new Map(prev).set(id, title));
    });
  }, []);

  const commitDelete = useCallback(
    async (id: string) => {
      try {
        const res = await fetch(`/api/chat/${id}`, { method: "DELETE" });
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          throw new Error(data?.error?.message ?? "Could not delete the chat.");
        }
        router.refresh();
      } catch (err) {
        setHiddenIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        toast.error(
          err instanceof Error ? err.message : "Could not delete the chat.",
        );
      }
    },
    [router],
  );

  const handleDelete = useCallback(
    (id: string) => {
      setHiddenIds((prev) => new Set(prev).add(id));
      forgetChatCreated(id);
      if (id === activeChatId) {
        router.push("/chat");
      }
      void commitDelete(id);
    },
    [activeChatId, commitDelete, router],
  );

  const serverIds = new Set(chats.map((c) => c.id));
  const merged = [...optimistic.filter((c) => !serverIds.has(c.id)), ...chats]
    .filter((c) => !hiddenIds.has(c.id))
    .map((c) => {
      const override = titleOverrides.get(c.id);
      return override && c.title === "New chat" ? { ...c, title: override } : c;
    });

  const groups = groupByRecency(merged);

  return (
    <div className="flex min-h-full flex-col gap-[var(--space-5)]">
      <NewChatButton onStart={() => setDrawerOpen(false)} />

      {merged.length === 0 ? (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: durations.base, ease: easeOutCurve }}
          className="flex flex-col items-center gap-2 px-2 pt-6 text-center"
        >
          <SpotIllustration kind="chat" />
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            No conversations yet. Ask your first question.
          </p>
        </motion.div>
      ) : (
        <div className="flex flex-col gap-[var(--space-4)]">
          <AnimatePresence initial={false}>
            {groups.map((group) => (
              <motion.section
                key={group.label}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                transition={{ duration: durations.base, ease: easeOutCurve }}
                className="flex flex-col gap-1"
              >
                <div className="px-2 text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
                  {group.label}
                </div>
                <ul className="flex flex-col gap-0.5">
                  <AnimatePresence initial={false}>
                    {group.chats.map((chat) => (
                      <motion.li
                        key={chat.id}
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{
                          opacity: 0,
                          height: 0,
                          transition: { duration: 0.18 },
                        }}
                        transition={{
                          duration: durations.base,
                          ease: easeOutCurve,
                        }}
                        style={{ overflow: "hidden" }}
                      >
                        <ChatSidebarItem
                          id={chat.id}
                          title={chat.title}
                          courseTitle={chat.courseTitle ?? null}
                          active={chat.id === activeChatId}
                          menuOpen={openMenuId === chat.id}
                          onOpenMenu={() => setOpenMenuId(chat.id)}
                          onCloseMenu={() =>
                            setOpenMenuId((cur) =>
                              cur === chat.id ? null : cur,
                            )
                          }
                          onDelete={handleDelete}
                        />
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              </motion.section>
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
