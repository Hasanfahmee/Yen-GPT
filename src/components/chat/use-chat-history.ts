"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { useRouter } from "next/navigation";
import type { ChatHistoryPage, ChatHistoryState } from "@/lib/chat-history";
import type { ChatMessage } from "./chat-types";
import {
  activateChatHistoryUser,
  readChatHistoryCache,
  removeChatHistoryCache,
  writeChatHistoryCache,
  type ChatHistoryCacheEntry,
} from "./chat-history-cache";
import {
  ensureMessageUiKeys,
  reconcileMessageUiKeys,
} from "./message-identity";

export type HistoryReconciliationSnapshot = {
  epoch: number;
  query: string;
  startCursor: string | null;
  messageIds: Set<string>;
};
type Options = {
  userId: string;
  initial?: ChatHistoryState;
  chatIdRef: MutableRefObject<string | null>;
  rootRef: MutableRefObject<HTMLDivElement | null>;
  scrollerRef: MutableRefObject<HTMLElement | null>;
  bottomRef: MutableRefObject<HTMLDivElement | null>;
  pinnedRef: MutableRefObject<boolean>;
  initialAnchorHandledRef: MutableRefObject<boolean>;
  messagesRef: MutableRefObject<ChatMessage[]>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setShowJump: Dispatch<SetStateAction<boolean>>;
};
type Anchor = { element: HTMLElement; offset: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validHistory(value: unknown): value is ChatHistoryState {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.hasOlder === "boolean" &&
    (row.olderCursor === null || typeof row.olderCursor === "string") &&
    (row.startCursor === null || typeof row.startCursor === "string") &&
    (!row.hasOlder ||
      (typeof row.olderCursor === "string" && row.olderCursor.length > 0)) &&
    (row.revision === undefined || typeof row.revision === "string")
  );
}

export function useChatHistory(options: Options) {
  const router = useRouter();
  useLayoutEffect(() => {
    activateChatHistoryUser(options.userId);
  }, [options.userId]);
  const optionsRef = useRef(options);
  useLayoutEffect(() => {
    optionsRef.current = options;
  });
  const [history, setHistory] = useState(options.initial);
  const historyRef = useRef(options.initial);
  const [loading, setLoading] = useState(false);
  const [loadingTarget, setLoadingTarget] = useState(false);
  const [targetError, setTargetError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const retryTarget = useRef<string | null>(null);
  const anchorRef = useRef<Anchor | null>(null);
  const pendingTarget = useRef<string | null>(null);
  const stabilization = useRef<(() => void) | null>(null);
  const mounted = useRef(true);
  const reconciliationEpoch = useRef(0);
  const cacheRequest = useRef<AbortController | null>(null);
  const cacheRestored = useRef(false);
  const pendingCache = useRef<ChatHistoryCacheEntry | null>(null);
  const cacheInitialized = useRef(false);
  const discardCache = useRef(false);
  const prefetchArmed = useRef(false);
  const loadRef = useRef<((target?: string | null) => Promise<void>) | null>(
    null,
  );
  const retryFrame = useRef<number | null>(null);
  const cacheRetry = useRef<(() => void) | null>(null);
  const errorKind = useRef<"history" | "cache">("history");

  const stopStabilizing = useCallback(() => {
    stabilization.current?.();
    stabilization.current = null;
    anchorRef.current = null;
  }, []);
  const captureAnchor = useCallback(() => {
    stopStabilizing();
    const { rootRef, scrollerRef, pinnedRef } = optionsRef.current;
    const scroller = scrollerRef.current;
    if (!scroller || !rootRef.current) return;
    const top = scroller.getBoundingClientRect().top;
    const element = Array.from(
      rootRef.current.querySelectorAll<HTMLElement>('[id^="message-"]'),
    ).find((node) => node.getBoundingClientRect().bottom > top);
    if (element)
      anchorRef.current = {
        element,
        offset: element.getBoundingClientRect().top - top,
      };
    pinnedRef.current = false;
  }, [stopStabilizing]);
  const restoreAnchor = useCallback(() => {
    const anchor = anchorRef.current;
    const scroller = optionsRef.current.scrollerRef.current;
    if (!anchor || !anchor.element.isConnected || !scroller) return;
    const delta =
      anchor.element.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      anchor.offset;
    if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
  }, []);

  const load = useCallback(
    async (target: string | null = null) => {
      const { chatIdRef } = optionsRef.current;
      const chatId = chatIdRef.current;
      const currentHistory = historyRef.current;
      if (
        !chatId ||
        requestRef.current ||
        (!target && (!currentHistory?.hasOlder || !currentHistory.olderCursor))
      )
        return;
      const controller = new AbortController();
      const epoch = reconciliationEpoch.current;
      let interruptedByReconciliation = false;
      requestRef.current = controller;
      retryTarget.current = target;
      errorKind.current = "history";
      setLoading(true);
      setLoadingTarget(Boolean(target));
      setTargetError(false);
      errorRef.current = null;
      setError(null);
      const query = new URLSearchParams({ view: "messages" });
      if (target) query.set("target", target);
      else query.set("before", currentHistory!.olderCursor!);
      try {
        const response = await fetch(`/api/chat/${chatId}?${query}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("history");
        const page = (await response.json()) as ChatHistoryPage & {
          id?: string;
        };
        if (
          page.id !== chatId ||
          !Array.isArray(page.messages) ||
          !validHistory(page.history) ||
          (!target &&
            page.history.hasOlder &&
            page.history.olderCursor === currentHistory?.olderCursor) ||
          (target && !page.messages.some((message) => message.id === target))
        )
          throw new Error("history");
        if (
          controller.signal.aborted ||
          !mounted.current ||
          chatIdRef.current !== chatId
        )
          return;
        if (epoch !== reconciliationEpoch.current) {
          interruptedByReconciliation = true;
          return;
        }
        if (!target) captureAnchor();
        else {
          stopStabilizing();
          optionsRef.current.pinnedRef.current = false;
          pendingTarget.current = target;
        }
        const { setMessages, messagesRef } = optionsRef.current;
        setMessages((current) => {
          const ids = new Set(
            current.map((message) => message.id).filter(Boolean),
          );
          // A target response includes the latest tail too. Only prepend the
          // portion before the first currently loaded saved message; later
          // streamed/optimistic state remains owned by ChatView reconciliation.
          const firstOverlap = target
            ? page.messages.findIndex(
                (message) => message.id && ids.has(message.id),
              )
            : -1;
          const candidates =
            target && firstOverlap >= 0
              ? page.messages.slice(0, firstOverlap)
              : page.messages;
          const older = candidates.filter(
            (message) => message.id && !ids.has(message.id),
          );
          const merged = [...ensureMessageUiKeys(older), ...current];
          messagesRef.current = merged;
          return merged;
        });
        historyRef.current = page.history;
        setHistory(page.history);
      } catch {
        if (
          !controller.signal.aborted &&
          mounted.current &&
          chatIdRef.current === chatId
        ) {
          const message = target
            ? "That message couldn’t be loaded. Try again."
            : "Earlier messages couldn’t be loaded.";
          setTargetError(Boolean(target));
          errorRef.current = message;
          setError(message);
        }
      } finally {
        if (requestRef.current === controller) {
          requestRef.current = null;
          if (mounted.current) {
            setLoading(false);
            setLoadingTarget(false);
            if (!target && prefetchArmed.current && !errorRef.current) {
              if (retryFrame.current !== null)
                cancelAnimationFrame(retryFrame.current);
              retryFrame.current = requestAnimationFrame(() => {
                retryFrame.current = null;
                const scroller = optionsRef.current.scrollerRef.current;
                if (
                  !mounted.current ||
                  optionsRef.current.chatIdRef.current !== chatId ||
                  !scroller ||
                  !prefetchArmed.current ||
                  errorRef.current
                )
                  return;
                const nearTop = scroller.scrollTop < 600;
                const tooShortToScroll =
                  scroller.scrollHeight <= scroller.clientHeight + 1;
                if (
                  nearTop &&
                  (interruptedByReconciliation || tooShortToScroll)
                )
                  void loadRef.current?.();
              });
            }
          }
        }
      }
    },
    [captureAnchor, stopStabilizing],
  );

  useLayoutEffect(() => {
    loadRef.current = load;
  }, [load]);

  useLayoutEffect(() => {
    const { rootRef, scrollerRef, setShowJump, pinnedRef } = optionsRef.current;
    const cached = pendingCache.current;
    if (cached && rootRef.current) {
      const scroller = scrollerRef.current ?? rootRef.current.closest("main");
      if (scroller) {
        scrollerRef.current = scroller;
        const element = cached.anchor
          ? document.getElementById(`message-${cached.anchor.messageId}`)
          : null;
        if (cached.pinned) scroller.scrollTo({ top: scroller.scrollHeight });
        else if (
          element &&
          rootRef.current.contains(element) &&
          cached.anchor
        ) {
          anchorRef.current = { element, offset: cached.anchor.offset };
          restoreAnchor();
        } else scroller.scrollTo({ top: cached.scrollTop });
        pinnedRef.current = cached.pinned;
        setShowJump(!cached.pinned);
        pendingCache.current = null;
      }
    }
    if (pendingTarget.current) {
      const element = document.getElementById(
        `message-${pendingTarget.current}`,
      );
      if (element && rootRef.current?.contains(element)) {
        element.scrollIntoView({ block: "start" });
        pendingTarget.current = null;
        const scroller = scrollerRef.current;
        if (scroller)
          anchorRef.current = {
            element,
            offset:
              element.getBoundingClientRect().top -
              scroller.getBoundingClientRect().top,
          };
        setShowJump(true);
      }
    }
    restoreAnchor();
    if (!anchorRef.current || stabilization.current || !rootRef.current) return;
    const observer = new ResizeObserver(restoreAnchor);
    observer.observe(rootRef.current);
    const timer = setTimeout(stopStabilizing, 2500);
    stabilization.current = () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  });

  useEffect(() => {
    mounted.current = true;
    const {
      rootRef,
      scrollerRef,
      bottomRef,
      pinnedRef,
      initialAnchorHandledRef,
      setShowJump,
    } = optionsRef.current;
    const scroller = rootRef.current?.closest("main");
    if (!scroller) return;
    scrollerRef.current = scroller;
    let previousTop = scroller.scrollTop;
    let touchY: number | null = null;
    const onInteraction = (event: Event) => {
      stopStabilizing();
      let upward = false;
      if (event.type === "wheel") {
        const delta = (event as WheelEvent).deltaY;
        upward = delta < 0;
        if (delta > 0) prefetchArmed.current = false;
      } else if (event.type === "touchstart") {
        touchY = (event as TouchEvent).touches[0]?.clientY ?? null;
      } else if (event.type === "touchmove") {
        const nextY = (event as TouchEvent).touches[0]?.clientY ?? null;
        upward = touchY !== null && nextY !== null && nextY > touchY;
        if (touchY !== null && nextY !== null && nextY < touchY)
          prefetchArmed.current = false;
        touchY = nextY;
      } else if (event.type === "keydown") {
        const target = event.target as HTMLElement | null;
        if (target?.closest("input,textarea,select,[contenteditable=true]"))
          return;
        upward = ["ArrowUp", "PageUp", "Home"].includes(
          (event as KeyboardEvent).key,
        );
      }
      if (upward && scroller.scrollTop < 600) {
        prefetchArmed.current = true;
        if (!requestRef.current && !errorRef.current) void load();
      }
    };
    const onScroll = () => {
      const top = Math.max(0, scroller.scrollTop);
      const upward = top < previousTop;
      previousTop = top;
      if (top >= 600) prefetchArmed.current = false;
      if (upward && top < 600 && !anchorRef.current)
        prefetchArmed.current = true;
      if (
        upward &&
        top < 600 &&
        !requestRef.current &&
        !anchorRef.current &&
        !errorRef.current
      )
        void load();
    };
    const onHash = () => {
      const hash = window.location.hash;
      if (!hash.startsWith("#message-")) return false;
      const id = hash.slice(9);
      if (!UUID.test(id)) return false;
      pinnedRef.current = false;
      const target = document.getElementById(`message-${id}`);
      if (target && rootRef.current?.contains(target)) {
        stopStabilizing();
        target.scrollIntoView({ block: "start" });
        anchorRef.current = {
          element: target,
          offset:
            target.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top,
        };
        setShowJump(true);
      } else if (historyRef.current) {
        requestRef.current?.abort();
        requestRef.current = null;
        void load(id);
      }
      return true;
    };
    if (!onHash() && !cacheRestored.current) {
      scroller.scrollTo({ top: scroller.scrollHeight });
      if (!scroller.isConnected)
        bottomRef.current?.scrollIntoView({ block: "end" });
    }
    previousTop = scroller.scrollTop;
    initialAnchorHandledRef.current = true;
    scroller.addEventListener("scroll", onScroll, { passive: true });
    for (const event of [
      "wheel",
      "touchstart",
      "touchmove",
      "pointerdown",
      "keydown",
    ])
      scroller.addEventListener(event, onInteraction, { passive: true });
    window.addEventListener("hashchange", onHash);
    return () => {
      mounted.current = false;
      requestRef.current?.abort();
      cacheRequest.current?.abort();
      if (retryFrame.current !== null) cancelAnimationFrame(retryFrame.current);
      requestRef.current = null;
      stopStabilizing();
      scroller.removeEventListener("scroll", onScroll);
      for (const event of [
        "wheel",
        "touchstart",
        "touchmove",
        "pointerdown",
        "keydown",
      ])
        scroller.removeEventListener(event, onInteraction);
      window.removeEventListener("hashchange", onHash);
    };
    // Lifecycle belongs to this mounted ChatView. Mutable refs always carry its latest state.
  }, [load, stopStabilizing]);

  const captureReconciliation =
    useCallback((): HistoryReconciliationSnapshot => {
      cacheRequest.current?.abort();
      const epoch = ++reconciliationEpoch.current;
      const current = historyRef.current;
      return {
        epoch,
        query: current
          ? `view=messages${current.startCursor ? `&from=${encodeURIComponent(current.startCursor)}` : ""}`
          : "",
        startCursor: current?.startCursor ?? null,
        messageIds: new Set(
          optionsRef.current.messagesRef.current.flatMap((message) =>
            message.id ? [message.id] : [],
          ),
        ),
      };
    }, []);
  const applyReconciliation = useCallback(
    (
      canonical: ChatMessage[],
      nextHistory: ChatHistoryState | undefined,
      snapshot: HistoryReconciliationSnapshot,
    ) => {
      if (snapshot.epoch !== reconciliationEpoch.current) return;
      const currentHistory = historyRef.current;
      optionsRef.current.setMessages((current) => {
        const boundary = current.findIndex(
          (message) => message.id && snapshot.messageIds.has(message.id),
        );
        const prefix = boundary > 0 ? current.slice(0, boundary) : [];
        const ids = new Set(canonical.map((message) => message.id));
        const merged = [
          ...prefix.filter((message) => !ids.has(message.id)),
          ...canonical,
        ];
        const next = reconcileMessageUiKeys(current, merged);
        optionsRef.current.messagesRef.current = next;
        return next;
      });
      if (nextHistory && currentHistory?.startCursor === snapshot.startCursor) {
        historyRef.current = nextHistory;
        setHistory(nextHistory);
      }
    },
    [],
  );
  useLayoutEffect(() => {
    mounted.current = true;
    const {
      userId,
      chatIdRef,
      rootRef,
      scrollerRef,
      messagesRef,
      pinnedRef,
      setMessages,
      initial,
    } = optionsRef.current;
    const chatId = chatIdRef.current;
    activateChatHistoryUser(userId);
    if (!chatId || !initial) return;
    if (!cacheInitialized.current) {
      cacheInitialized.current = true;
      const cached = !window.location.hash
        ? readChatHistoryCache(userId, chatId)
        : null;
      if (cached) {
        cacheRestored.current = true;
        pendingCache.current = cached;
        historyRef.current = cached.history;
        messagesRef.current = ensureMessageUiKeys(cached.messages);
        pinnedRef.current = cached.pinned;
        // Restore the external memory snapshot before paint to avoid flashing
        // the newest page before the user's previous reading position.
        setMessages(messagesRef.current);
        setHistory(cached.history);
        const refresh = async () => {
          const snapshot = captureReconciliation();
          const originalIds = messagesRef.current.map((message) => message.id);
          const controller = new AbortController();
          cacheRequest.current = controller;
          errorRef.current = null;
          setError(null);
          setTargetError(false);
          const isCurrent = () =>
            !controller.signal.aborted &&
            mounted.current &&
            optionsRef.current.chatIdRef.current === chatId &&
            snapshot.epoch === reconciliationEpoch.current;
          try {
            const cachedRevision = historyRef.current?.revision;
            const incomingRevision = initial.revision;
            if (
              cachedRevision &&
              (!incomingRevision || cachedRevision === incomingRevision)
            ) {
              const response = await fetch(
                `/api/chat/${chatId}?view=revision`,
                { cache: "no-store", signal: controller.signal },
              );
              if (!response.ok) {
                if (response.status === 401 || response.status === 404) {
                  discardCache.current = true;
                  removeChatHistoryCache(userId, chatId);
                  if (isCurrent()) router.refresh();
                }
                throw new Error("revision");
              }
              const data = (await response.json()) as {
                id?: string;
                revision?: string | null;
              };
              if (
                data.id !== chatId ||
                (data.revision !== null && typeof data.revision !== "string")
              )
                throw new Error("revision");
              if (!isCurrent()) return;
              if (data.revision === cachedRevision) return;
            }
            if (!isCurrent()) return;
            const response = await fetch(
              `/api/chat/${chatId}?${snapshot.query}`,
              { cache: "no-store", signal: controller.signal },
            );
            if (!response.ok) {
              if (response.status === 401 || response.status === 404) {
                discardCache.current = true;
                removeChatHistoryCache(userId, chatId);
                if (isCurrent()) router.refresh();
              }
              throw new Error("history");
            }
            const page = (await response.json()) as ChatHistoryPage & {
              id?: string;
            };
            if (
              page.id !== chatId ||
              !Array.isArray(page.messages) ||
              !validHistory(page.history)
            )
              throw new Error("history");
            if (!isCurrent()) return;
            // Never replace a tail changed by sending/editing while this check ran.
            const current = optionsRef.current.messagesRef.current;
            const boundary = current.findIndex(
              (message) => message.id === originalIds[0],
            );
            const tail = boundary >= 0 ? current.slice(boundary) : current;
            if (
              tail.length !== originalIds.length ||
              tail.some((message, index) => message.id !== originalIds[index])
            )
              return;
            if (!optionsRef.current.pinnedRef.current) captureAnchor();
            applyReconciliation(page.messages, page.history, snapshot);
          } catch {
            if (!isCurrent()) return;
            errorKind.current = "cache";
            setTargetError(true);
            errorRef.current = "Saved chat couldn’t be refreshed.";
            setError(errorRef.current);
          }
        };
        cacheRetry.current = () => void refresh();
        void refresh();
      }
    }
    return () => {
      // React StrictMode replays setup after cleanup without discarding refs.
      // Let that setup restart the freshness check canceled here.
      cacheInitialized.current = false;
      cacheRequest.current?.abort();
      const latest = historyRef.current;
      if (!latest || discardCache.current) return;
      const scroller = scrollerRef.current ?? rootRef.current?.closest("main");
      const top = scroller?.getBoundingClientRect().top ?? 0;
      const element = Array.from(
        rootRef.current?.querySelectorAll<HTMLElement>('[id^="message-"]') ??
          [],
      ).find((node) => node.getBoundingClientRect().bottom > top);
      writeChatHistoryCache(userId, chatId, {
        messages: messagesRef.current,
        history: latest,
        anchor: element
          ? {
              messageId: element.id.slice(8),
              offset: element.getBoundingClientRect().top - top,
            }
          : null,
        scrollTop: scroller?.scrollTop ?? 0,
        pinned: pinnedRef.current,
      });
    };
    // This effect restores one ChatView instance; chat switches remount it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retry = useCallback(() => {
    if (errorKind.current === "cache") cacheRetry.current?.();
    else void load(retryTarget.current);
  }, [load]);
  return {
    loading,
    error,
    retry,
    hasOlder: history?.hasOlder ?? false,
    loadingTarget,
    targetError,
    captureReconciliation,
    applyReconciliation,
  };
}
