"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { AttachmentChip } from "@/components/chat/attachment-chip";
import {
  emitChatProofChanged,
  useChatProofController,
} from "@/components/chat/chat-proof-controller";
import { ChatProofStatusPanel } from "@/components/chat/chat-proof-status";
import { ChatProofPreview } from "@/components/chat/chat-proof-preview";
import { emitChatCreated, emitChatTitled } from "@/components/chat/chat-events";
import { ComposerActionsMenu } from "@/components/chat/composer-actions-menu";
import type {
  ChatAttachment,
  ChatMessage,
  ChatSource,
} from "@/components/chat/chat-types";
import { MessageRow } from "@/components/chat/message-row";
import { useChatHistory } from "@/components/chat/use-chat-history";
import {
  createMessageUiKey,
  ensureMessageUiKey,
  ensureMessageUiKeys,
} from "@/components/chat/message-identity";
import { ModelSelect } from "@/components/chat/model-select";
import { ChatContextSelector } from "@/components/chat/new-chat-button";
import { useChatContext } from "@/components/chat/chat-context";
import {
  beginStreamPresentation,
  idleStreamPresentation,
  isStreamPresentationVisible,
  updateStreamPresentation,
} from "@/components/chat/stream-presentation";
import { ChatFeedbackPrompt } from "@/components/feedback/chat-feedback-prompt";
import { recordChatPromptAndMaybeAsk } from "@/components/feedback/feedback-config";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  ALLOWED_MEDIA,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from "@/lib/attachments-shared";
import { DEFAULT_CHAT_MODEL } from "@/lib/chat-models";
import type { ChatProofStatus } from "@/lib/chat-proof";
import type { ChatHistoryState } from "@/lib/chat-history";
import { chatProofInsertionIndex } from "@/lib/chat-proof-placement";
import { fallbackChatTitle, pollChatTitle } from "@/lib/chat-title";
import {
  durations,
  easeOutCurve,
  fadeUp,
  springSnappy,
  staggerContainer,
} from "@/lib/motion";
import { streamPost, StreamTimeoutError } from "@/lib/stream";

export type { ChatAttachment, ChatMessage } from "@/components/chat/chat-types";

export type ChatViewInitial = {
  chatId: string | null;
  messages: ChatMessage[];
  history?: ChatHistoryState;
};

type ChatViewProps = {
  initial: ChatViewInitial;
  userId: string;

  userName?: string | null;

  courseTitle?: string | null;

  courseStarters?: string[];

  courseArchived?: boolean;

  courseNotice?: string | null;

  courseOptions?: { id: string; title: string }[];

  pendingCourseId?: string | null;
  initialProofStatus?: ChatProofStatus | null;
};

const IDLE_TIMEOUT_MS = 30000;
const STREAM_RENDER_INTERVAL_MS = 80;

const SUGGESTIONS = [
  {
    label: "A math problem",
    description: "Find the step where your working goes off track.",
    text: "I'm stuck on a quadratic equation. Can you help me figure out where my reasoning goes wrong?",
  },
  {
    label: "A physics concept",
    description: "Test an idea by explaining it in your own words.",
    text: "I want to reason through Newton's second law. Ask me questions to check my understanding.",
  },
  {
    label: "An essay thesis",
    description: "Strengthen an argument with focused questions.",
    text: "My essay thesis feels weak. Can you question it so I can make it stronger?",
  },
] as const;

const COURSE_SUGGESTIONS = [
  {
    label: "Review the key ideas",
    description: "Connect the main ideas from your course material.",
    text: "Help me review the key ideas in this course so far. Ask me questions to check what I actually understand.",
  },
  {
    label: "Quiz me",
    description: "Answer one question at a time and explain why.",
    text: "Quiz me on the course material, one question at a time, and probe my reasoning as I answer.",
  },
  {
    label: "Something I'm stuck on",
    description: "Find the exact part that needs another look.",
    text: "I'm stuck on a topic from this course. Help me figure out where my understanding breaks down.",
  },
] as const;

type PendingFile = {
  localId: string;
  file: File;
  status: "uploading" | "done" | "error";
  attachmentId?: string;
  previewUrl?: string;

  errorReason?: string;

  canRetry?: boolean;
};

function isBudgetError(err: unknown): boolean {
  return err instanceof Error && /budget/i.test(err.message);
}

function lastUserMessage(list: ChatMessage[]): ChatMessage | null {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].role === "user") return list[i];
  }
  return null;
}

function autoSize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
}

export function ChatView({
  initial,
  userId,
  userName,
  courseTitle: initialCourseTitle,
  courseStarters: initialCourseStarters,
  courseArchived = false,
  courseNotice,
  courseOptions,
  pendingCourseId: initialCourseId,
  initialProofStatus = null,
}: ChatViewProps) {
  const [pendingCourseId, setPendingCourseId] = useState(
    initialCourseId ?? null,
  );
  const { setCourseId: setSharedCourseId } = useChatContext();
  const courseTitle = pendingCourseId
    ? (courseOptions?.find((course) => course.id === pendingCourseId)?.title ??
      initialCourseTitle)
    : courseArchived
      ? initialCourseTitle
      : null;
  const courseStarters =
    pendingCourseId === (initialCourseId ?? null)
      ? initialCourseStarters
      : undefined;
  const [chatId, setChatId] = useState<string | null>(initial.chatId);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    ensureMessageUiKeys(initial.messages),
  );
  const [input, setInput] = useState("");
  const [streamPresentation, setStreamPresentation] = useState(
    idleStreamPresentation,
  );
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [showJump, setShowJump] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [budget, setBudget] = useState<{ used: number; budget: number } | null>(
    null,
  );
  const [budgetExhausted, setBudgetExhausted] = useState(false);
  const [chatFeedbackOpen, setChatFeedbackOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [confirmEditOpen, setConfirmEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [reconciling, setReconciling] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const streamInFlightRef = useRef(false);
  const ensureChatPromiseRef = useRef<Promise<string> | null>(null);
  const reconcilePromiseRef = useRef<Promise<ChatMessage[] | null> | null>(
    null,
  );
  const reconcileAbortRef = useRef<AbortController | null>(null);
  const titlePollAbortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const messagesRef = useRef(initial.messages);

  const pinnedRef = useRef(true);
  const initialAnchorHandledRef = useRef(false);

  const streamTextRef = useRef("");
  const streamMessageUiKeyRef = useRef<string | null>(null);
  const streamRenderTimerRef = useRef<number | null>(null);
  const lastStreamRenderAtRef = useRef(0);
  const pendingFilesRef = useRef<PendingFile[]>([]);

  const lastUserContentRef = useRef("");
  const dragCounterRef = useRef(0);

  const objectUrlsRef = useRef<Set<string>>(new Set());

  const freshChatRef = useRef(initial.chatId === null);

  const chatIdRef = useRef<string | null>(initial.chatId);

  const pendingSourcesRef = useRef<ChatSource[] | null>(null);
  const persistedUserMessageIdRef = useRef<string | null>(null);
  const optimisticUserUiKeyRef = useRef<string | null>(null);

  const streaming = isStreamPresentationVisible(streamPresentation);
  const streamingText = streamPresentation.text;
  messagesRef.current = messages;

  const {
    loading: historyLoading,
    loadingTarget,
    targetError: historyErrorAtComposer,
    error: historyError,
    retry: retryHistory,
    hasOlder,
    captureReconciliation: captureHistoryReconciliation,
    applyReconciliation: applyHistoryReconciliation,
  } = useChatHistory({
    initial: initial.history,
    userId,
    chatIdRef,
    rootRef,
    scrollerRef,
    bottomRef,
    pinnedRef,
    initialAnchorHandledRef,
    messagesRef,
    setMessages,
    setShowJump,
  });

  const cancelStreamRender = useCallback(() => {
    if (streamRenderTimerRef.current !== null) {
      window.clearTimeout(streamRenderTimerRef.current);
      streamRenderTimerRef.current = null;
    }
  }, []);

  const resetStreamRendering = useCallback(() => {
    cancelStreamRender();
    lastStreamRenderAtRef.current = 0;
  }, [cancelStreamRender]);

  const publishStreamText = useCallback(
    (full: string) => {
      // Keep the complete response synchronously even when visual updates are
      // coalesced. Abort and timeout recovery must never lose a received byte.
      streamTextRef.current = full;
      const now = performance.now();
      const elapsed = now - lastStreamRenderAtRef.current;

      if (
        lastStreamRenderAtRef.current === 0 ||
        elapsed >= STREAM_RENDER_INTERVAL_MS
      ) {
        cancelStreamRender();
        lastStreamRenderAtRef.current = now;
        setStreamPresentation((current) =>
          updateStreamPresentation(current, full),
        );
        return;
      }

      if (streamRenderTimerRef.current !== null) return;
      streamRenderTimerRef.current = window.setTimeout(() => {
        streamRenderTimerRef.current = null;
        lastStreamRenderAtRef.current = performance.now();
        setStreamPresentation((current) =>
          updateStreamPresentation(current, streamTextRef.current),
        );
      }, STREAM_RENDER_INTERVAL_MS - elapsed);
    },
    [cancelStreamRender],
  );

  useEffect(() => {
    setSharedCourseId(courseArchived ? null : pendingCourseId);
  }, [courseArchived, pendingCourseId, setSharedCourseId]);

  function changeCourseContext(courseId: string | null) {
    if (
      chatIdRef.current ||
      ensureChatPromiseRef.current ||
      pendingFilesRef.current.length > 0
    )
      return;
    setPendingCourseId(courseId);
    setSharedCourseId(courseId);
    const url = new URL(window.location.href);
    if (courseId) url.searchParams.set("course", courseId);
    else url.searchParams.delete("course");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    setAnnouncement(
      courseId
        ? `Course selected: ${courseOptions?.find((course) => course.id === courseId)?.title}`
        : "General chat selected",
    );
  }

  useEffect(() => {
    if (initial.chatId !== null) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("fresh")) {
      url.searchParams.delete("fresh");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
      if (window.matchMedia("(min-width: 640px) and (pointer: fine)").matches)
        textareaRef.current?.focus();
    }
  }, [initial.chatId]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      abortRef.current?.abort();
      reconcileAbortRef.current?.abort();
      titlePollAbortRef.current?.abort();
      cancelStreamRender();
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, [cancelStreamRender]);

  useEffect(() => {
    const scroller = rootRef.current?.closest("main");
    if (!scroller) return;
    scrollerRef.current = scroller;

    const onScroll = () => {
      const nearBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
      pinnedRef.current = nearBottom;
      setShowJump(!nearBottom);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, []);

  useLayoutEffect(() => {
    if (
      !initialAnchorHandledRef.current &&
      window.location.hash.startsWith("#message-")
    )
      return;
    if (!pinnedRef.current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
    } else {
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  }, [messages, streamingText, streaming]);

  const updatePendingFiles = useCallback(
    (update: (files: PendingFile[]) => PendingFile[]) => {
      const next = update(pendingFilesRef.current);
      pendingFilesRef.current = next;
      setPendingFiles(next);
    },
    [],
  );

  useEffect(() => {
    if (!pinnedRef.current) return;
    const scroller = scrollerRef.current;
    if (scroller) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
    }
  }, [pendingFiles]);

  useEffect(() => {
    // Opening chat on a phone should not immediately raise the keyboard, and
    // navigation should not steal focus from a control the user already chose.
    if (!window.matchMedia("(min-width: 640px) and (pointer: fine)").matches)
      return;
    const t = setTimeout(() => {
      if (document.activeElement === document.body)
        textareaRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, []);

  function revokeUrl(url: string | undefined) {
    if (!url) return;
    URL.revokeObjectURL(url);
    objectUrlsRef.current.delete(url);
  }

  const readBudgetHeaders = useCallback((headers: Headers) => {
    const used = Number(headers.get("x-ai-used"));
    const total = Number(headers.get("x-ai-budget"));
    if (Number.isFinite(used) && Number.isFinite(total) && total > 0) {
      setBudget({ used, budget: total });
    }
    const persistedUserMessageId = headers.get("x-user-message-id");
    if (persistedUserMessageId) {
      persistedUserMessageIdRef.current = persistedUserMessageId;
      const optimisticUserUiKey = optimisticUserUiKeyRef.current;
      if (optimisticUserUiKey) {
        setMessages((current) =>
          current.map((message) =>
            message.uiKey === optimisticUserUiKey
              ? { ...message, id: persistedUserMessageId }
              : message,
          ),
        );
      }
    }
    const rawSources = headers.get("x-course-sources");
    pendingSourcesRef.current = null;
    if (rawSources) {
      try {
        const parsed = JSON.parse(
          decodeURIComponent(rawSources),
        ) as ChatSource[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          pendingSourcesRef.current = parsed;
        }
      } catch {}
    }
  }, []);

  const withPendingSources = useCallback(
    (message: ChatMessage): ChatMessage => {
      const sources = pendingSourcesRef.current;
      pendingSourcesRef.current = null;
      return sources && sources.length > 0 ? { ...message, sources } : message;
    },
    [],
  );

  const finalizePartial = useCallback(() => {
    resetStreamRendering();
    const partial = streamTextRef.current;
    if (partial.length > 0) {
      setMessages((prev) => [
        ...prev,
        ensureMessageUiKey(
          withPendingSources({
            role: "assistant",
            content: partial,
            uiKey: streamMessageUiKeyRef.current ?? undefined,
          }),
        ),
      ]);
      setAnnouncement(partial);
    }
    setStreamPresentation(idleStreamPresentation());
    streamTextRef.current = "";
  }, [resetStreamRendering, withPendingSources]);

  const restoreOrKeepPartial = useCallback(
    (backup: ChatMessage) => {
      resetStreamRendering();
      const partial = streamTextRef.current;
      setMessages((prev) => [
        ...prev,
        partial.length > 0
          ? ensureMessageUiKey(
              withPendingSources({
                role: "assistant",
                content: partial,
                uiKey: streamMessageUiKeyRef.current ?? undefined,
              }),
            )
          : backup,
      ]);
      if (partial.length > 0) setAnnouncement(partial);
      setStreamPresentation(idleStreamPresentation());
      streamTextRef.current = "";
    },
    [resetStreamRendering, withPendingSources],
  );

  const finishFirstTurn = useCallback((id: string, wasFirstTurn: boolean) => {
    if (freshChatRef.current) {
      freshChatRef.current = false;
      window.history.replaceState(null, "", `/chat/${id}`);
    }
    if (!wasFirstTurn || chatIdRef.current !== id) return;

    titlePollAbortRef.current?.abort();
    const controller = new AbortController();
    titlePollAbortRef.current = controller;
    void pollChatTitle(id, {
      signal: controller.signal,
      isCurrent: () => chatIdRef.current === id,
      onTitle: (title) => emitChatTitled({ id, title }),
    }).finally(() => {
      if (titlePollAbortRef.current === controller) {
        titlePollAbortRef.current = null;
      }
    });
  }, []);

  const pathname = usePathname();
  useEffect(() => {
    if (initial.chatId !== null) return;
    if (pathname !== "/chat" || chatIdRef.current === null) return;
    const t = setTimeout(() => {
      abortRef.current?.abort();
      titlePollAbortRef.current?.abort();
      titlePollAbortRef.current = null;
      resetStreamRendering();
      chatIdRef.current = null;
      freshChatRef.current = true;
      ensureChatPromiseRef.current = null;
      reconcilePromiseRef.current = null;
      streamTextRef.current = "";
      streamMessageUiKeyRef.current = null;
      optimisticUserUiKeyRef.current = null;
      lastUserContentRef.current = "";
      pinnedRef.current = true;
      setChatId(null);
      setMessages([]);
      setInput("");
      setStreamPresentation(idleStreamPresentation());
      updatePendingFiles((prev) => {
        for (const p of prev) revokeUrl(p.previewUrl);
        return [];
      });
      setShowJump(false);
      setTimedOut(false);
      setBudgetExhausted(false);
      setAnnouncement("");
      setReconciling(false);
    }, 0);
    return () => clearTimeout(t);
  }, [pathname, initial.chatId, resetStreamRendering, updatePendingFiles]);

  function ensureChat(): Promise<string> {
    if (chatId !== null) return Promise.resolve(chatId);
    if (ensureChatPromiseRef.current) return ensureChatPromiseRef.current;

    const creation = (async () => {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          pendingCourseId ? { courseId: pendingCourseId } : {},
        ),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not start the conversation.",
        );
      }
      const created = (await res.json()) as { id: string };
      setChatId(created.id);
      chatIdRef.current = created.id;
      freshChatRef.current = true;
      emitChatCreated({
        id: created.id,
        courseTitle: pendingCourseId ? (courseTitle ?? null) : null,
      });
      return created.id;
    })();

    ensureChatPromiseRef.current = creation;
    creation.catch(() => {
      ensureChatPromiseRef.current = null;
    });
    return creation;
  }

  const reconcileSavedMessages = useCallback(
    async (targetChatId = chatIdRef.current): Promise<ChatMessage[] | null> => {
      if (!targetChatId) return null;
      if (reconcilePromiseRef.current) return reconcilePromiseRef.current;

      const controller = new AbortController();
      reconcileAbortRef.current?.abort();
      reconcileAbortRef.current = controller;
      setReconciling(true);
      const request = (async () => {
        try {
          const snapshot = captureHistoryReconciliation();
          const query = snapshot.query ? `?${snapshot.query}` : "";
          const response = await fetch(`/api/chat/${targetChatId}${query}`, {
            cache: "no-store",
            signal: controller.signal,
          });
          if (!response.ok) return null;
          const data = (await response.json()) as {
            id?: string;
            title?: string;
            messages?: ChatMessage[];
            history?: ChatHistoryState;
          };
          if (
            data.id !== targetChatId ||
            !Array.isArray(data.messages) ||
            chatIdRef.current !== targetChatId
          ) {
            return null;
          }
          applyHistoryReconciliation(data.messages, data.history, snapshot);
          if (data.title && data.title !== "New chat") {
            emitChatTitled({ id: targetChatId, title: data.title });
          }
          return data.messages;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return null;
          }
          return null;
        } finally {
          if (reconcileAbortRef.current === controller) {
            reconcileAbortRef.current = null;
            reconcilePromiseRef.current = null;
            setReconciling(false);
          }
        }
      })();
      reconcilePromiseRef.current = request;
      return request;
    },
    [captureHistoryReconciliation, applyHistoryReconciliation],
  );

  async function uploadPending(targetChatId: string, pending: PendingFile) {
    const form = new FormData();
    form.append("file", pending.file);

    try {
      const res = await fetch(`/api/chat/${targetChatId}/upload`, {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Upload failed");
      }
      const result = (await res.json()) as { id: string };
      updatePendingFiles((prev) =>
        prev.map((p) =>
          p.localId === pending.localId
            ? {
                ...p,
                status: "done",
                attachmentId: result.id,
                errorReason: undefined,
              }
            : p,
        ),
      );
    } catch (err) {
      updatePendingFiles((prev) =>
        prev.map((p) =>
          p.localId === pending.localId
            ? {
                ...p,
                status: "error",
                errorReason:
                  err instanceof Error ? err.message : "Upload failed",
                canRetry: true,
              }
            : p,
        ),
      );
    }
  }

  async function handleFilesPicked(fileList: FileList | File[] | null) {
    if (!fileList || courseArchived || streamInFlightRef.current) return;
    const picked = Array.from(fileList);
    if (picked.length === 0) return;

    const slotsLeft =
      MAX_ATTACHMENTS_PER_MESSAGE - pendingFilesRef.current.length;
    if (slotsLeft <= 0) {
      toast.error(
        `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`,
      );
      return;
    }

    const accepted: PendingFile[] = [];
    const invalid: PendingFile[] = [];
    for (const file of picked) {
      if (accepted.length + invalid.length >= slotsLeft) {
        toast.error(
          `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`,
        );
        break;
      }
      const localId = `${Date.now()}-${accepted.length + invalid.length}-${file.name}`;
      if (!(ALLOWED_MEDIA as readonly string[]).includes(file.type)) {
        invalid.push({
          localId,
          file,
          status: "error",
          errorReason: "Not an image or PDF",
        });
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        invalid.push({
          localId,
          file,
          status: "error",
          errorReason: "Too large. 10 MB max",
        });
        continue;
      }
      let previewUrl: string | undefined;
      if (file.type.startsWith("image/")) {
        previewUrl = URL.createObjectURL(file);
        objectUrlsRef.current.add(previewUrl);
      }
      accepted.push({ localId, file, status: "uploading", previewUrl });
    }

    if (accepted.length === 0 && invalid.length === 0) return;
    updatePendingFiles((prev) => [...prev, ...invalid, ...accepted]);
    if (accepted.length === 0) return;

    try {
      const targetChatId = await ensureChat();
      await Promise.all(accepted.map((p) => uploadPending(targetChatId, p)));
    } catch (err) {
      const ids = new Set(accepted.map((p) => p.localId));
      updatePendingFiles((prev) =>
        prev.map((p) =>
          ids.has(p.localId)
            ? {
                ...p,
                status: "error",
                errorReason: "Could not start the chat",
                canRetry: true,
              }
            : p,
        ),
      );
      toast.error(
        err instanceof Error
          ? err.message
          : "Could not start the conversation.",
      );
    }
  }

  async function retryPending(localId: string) {
    const target = pendingFilesRef.current.find((p) => p.localId === localId);
    if (!target || target.status !== "error" || !target.canRetry) return;

    updatePendingFiles((prev) =>
      prev.map((p) =>
        p.localId === localId
          ? { ...p, status: "uploading", errorReason: undefined }
          : p,
      ),
    );
    try {
      const targetChatId = await ensureChat();
      await uploadPending(targetChatId, target);
    } catch {
      updatePendingFiles((prev) =>
        prev.map((p) =>
          p.localId === localId
            ? {
                ...p,
                status: "error",
                errorReason: "Could not start the chat",
                canRetry: true,
              }
            : p,
        ),
      );
    }
  }

  function removePending(localId: string) {
    updatePendingFiles((prev) => {
      const target = prev.find((p) => p.localId === localId);
      revokeUrl(target?.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  }

  const openFilePicker = useCallback(() => fileInputRef.current?.click(), []);

  const uploading = pendingFiles.some((p) => p.status === "uploading");
  const reconcileProof = useCallback(
    async () => (await reconcileSavedMessages(chatIdRef.current)) !== null,
    [reconcileSavedMessages],
  );

  const proofController = useChatProofController({
    chatId,
    initialStatus: initialProofStatus,
    blocked: streaming || uploading || reconciling,
    reconcile: reconcileProof,
  });
  const proofStatusRef = useRef<ChatProofStatus | null>(initialProofStatus);
  proofStatusRef.current = proofController.status;

  async function sendMessage(content: string) {
    if (streamInFlightRef.current) return;
    streamInFlightRef.current = true;

    const isFirstUserTurn = !messagesRef.current.some(
      (message) => message.role === "user",
    );
    const sentFiles = pendingFilesRef.current;
    const sendStartedAt = Date.now();
    persistedUserMessageIdRef.current = null;
    const baselineMessageIds = new Set(
      messages.flatMap((message) => (message.id ? [message.id] : [])),
    );
    let targetChatId: string | null = null;
    const attachmentIds = sentFiles
      .filter((p) => p.status === "done" && p.attachmentId)
      .map((p) => p.attachmentId as string);
    const optimisticAttachments: ChatAttachment[] = sentFiles
      .filter((p) => p.status === "done" && p.attachmentId)
      .map((p) => ({
        id: p.attachmentId as string,
        mediaType: p.file.type,
        fileName: p.file.name,
      }));
    const assistantUiKey = createMessageUiKey();
    const userUiKey = createMessageUiKey();
    streamMessageUiKeyRef.current = assistantUiKey;
    optimisticUserUiKeyRef.current = userUiKey;

    setStreamPresentation(beginStreamPresentation("send", assistantUiKey));
    setTimedOut(false);
    setAnnouncement("");
    setInput("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    setMessages((prev) => [
      ...prev,
      ensureMessageUiKey({
        role: "user",
        content,
        uiKey: userUiKey,
        attachments:
          optimisticAttachments.length > 0 ? optimisticAttachments : undefined,
      }),
    ]);
    streamTextRef.current = "";
    resetStreamRendering();
    updatePendingFiles(() => []);
    lastUserContentRef.current = content;

    pinnedRef.current = true;
    setShowJump(false);

    const controller = new AbortController();
    abortRef.current = controller;
    let requestStarted = false;

    try {
      const id = await ensureChat();
      if (controller.signal.aborted)
        throw new DOMException("Aborted", "AbortError");
      requestStarted = true;
      targetChatId = id;
      if (isFirstUserTurn) {
        emitChatTitled({ id, title: fallbackChatTitle(content) });
      }

      const { text } = await streamPost(
        `/api/chat/${id}/message`,
        { content, model: DEFAULT_CHAT_MODEL, attachmentIds },
        publishStreamText,
        controller.signal,
        {
          idleTimeoutMs: IDLE_TIMEOUT_MS,
          onHeaders: (headers) => {
            readBudgetHeaders(headers);
          },
        },
      );

      if (text.length === 0) throw new Error("Empty reply");
      resetStreamRendering();
      setMessages((prev) => [
        ...prev,
        withPendingSources({
          role: "assistant",
          content: text,
          uiKey: assistantUiKey,
        }),
      ]);
      setAnnouncement(text);
      setStreamPresentation(idleStreamPresentation());
      streamTextRef.current = "";

      await reconcileSavedMessages(id);
      emitChatProofChanged(id);

      for (const p of sentFiles) revokeUrl(p.previewUrl);

      if (recordChatPromptAndMaybeAsk()) {
        setChatFeedbackOpen(true);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        if (!requestStarted) {
          setMessages((prev) => prev.slice(0, -1));
          setInput(content);
          updatePendingFiles(() => sentFiles);
          return;
        }
        const hadPartial = streamTextRef.current.length > 0;
        finalizePartial();
        for (const p of sentFiles) revokeUrl(p.previewUrl);
        if (!hadPartial) setTimedOut(true);
        if (targetChatId) {
          await reconcileSavedMessages(targetChatId);
          emitChatProofChanged(targetChatId);
        }
        return;
      }
      if (err instanceof StreamTimeoutError) {
        finalizePartial();
        for (const p of sentFiles) revokeUrl(p.previewUrl);
        setTimedOut(true);
        if (targetChatId) {
          await reconcileSavedMessages(targetChatId);
          emitChatProofChanged(targetChatId);
        }
        return;
      }

      resetStreamRendering();
      setStreamPresentation(idleStreamPresentation());
      streamTextRef.current = "";
      const canonical = targetChatId
        ? await reconcileSavedMessages(targetChatId)
        : null;
      const exactPersistedId = persistedUserMessageIdRef.current;
      const matchingSavedTurns = (canonical ?? []).filter((message) => {
        if (
          message.role !== "user" ||
          !message.id ||
          baselineMessageIds.has(message.id) ||
          message.content !== content
        ) {
          return false;
        }
        const createdAt = message.createdAt
          ? Date.parse(message.createdAt)
          : Number.NaN;
        if (Number.isFinite(createdAt) && createdAt < sendStartedAt - 5000) {
          return false;
        }
        const linkedIds = new Set(
          message.attachments?.map((attachment) => attachment.id) ?? [],
        );
        return (
          linkedIds.size === attachmentIds.length &&
          attachmentIds.every((attachmentId) => linkedIds.has(attachmentId))
        );
      });
      const savedUserTurn = exactPersistedId
        ? canonical?.some((message) => message.id === exactPersistedId)
        : matchingSavedTurns.length === 1;
      if (savedUserTurn) {
        for (const p of sentFiles) revokeUrl(p.previewUrl);
        setTimedOut(true);
        toast.error(
          "Your message was saved, but Yen GPT could not reply. You can retry the reply without sending the message again.",
        );
        if (targetChatId) emitChatProofChanged(targetChatId);
      } else if (canonical) {
        setInput(content);
        updatePendingFiles(() => sentFiles);
      } else {
        setInput(content);
        updatePendingFiles(() => sentFiles);
        toast.error(
          "The reply failed and the saved conversation could not be checked. Your draft was restored; refresh before sending it again so it is not duplicated.",
        );
      }
      if (isBudgetError(err)) {
        setBudgetExhausted(true);
      } else {
        toast.error(
          err instanceof Error ? err.message : "Something went wrong.",
        );
      }
    } finally {
      if (targetChatId) finishFirstTurn(targetChatId, isFirstUserTurn);
      setStreamPresentation(idleStreamPresentation());
      streamInFlightRef.current = false;
      streamMessageUiKeyRef.current = null;
      optimisticUserUiKeyRef.current = null;
      abortRef.current = null;
    }
  }

  async function send() {
    const content = input.trim();
    if (
      content.length === 0 ||
      streamInFlightRef.current ||
      reconcilePromiseRef.current !== null ||
      pendingFilesRef.current.some((p) => p.status !== "done")
    )
      return;
    await sendMessage(content);
  }

  const regenerate = useCallback(async () => {
    if (streamInFlightRef.current || chatId === null) return;
    const currentMessages = messagesRef.current;
    const last = currentMessages[currentMessages.length - 1];
    if (!last) return;
    streamInFlightRef.current = true;

    const backup = last.role === "assistant" ? last : null;
    const assistantUiKey = backup?.uiKey ?? createMessageUiKey();
    streamMessageUiKeyRef.current = assistantUiKey;
    if (backup) setMessages((prev) => prev.slice(0, -1));
    setStreamPresentation(
      beginStreamPresentation("regenerate", assistantUiKey),
    );
    setTimedOut(false);
    setAnnouncement("");
    streamTextRef.current = "";
    resetStreamRendering();
    pinnedRef.current = true;
    setShowJump(false);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { text } = await streamPost(
        `/api/chat/${chatId}/regenerate`,
        {},
        publishStreamText,
        controller.signal,
        {
          idleTimeoutMs: IDLE_TIMEOUT_MS,
          onHeaders: (headers) => {
            readBudgetHeaders(headers);
          },
        },
      );
      if (text.length === 0) throw new Error("Empty reply");
      resetStreamRendering();
      setMessages((prev) => [
        ...prev,
        withPendingSources({
          role: "assistant",
          content: text,
          uiKey: assistantUiKey,
        }),
      ]);
      setAnnouncement(text);
      setStreamPresentation(idleStreamPresentation());
      streamTextRef.current = "";
      await reconcileSavedMessages(chatId);
      emitChatProofChanged(chatId);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        const hadPartial = streamTextRef.current.length > 0;
        if (backup) restoreOrKeepPartial(backup);
        else finalizePartial();
        if (!hadPartial && !backup) setTimedOut(true);
        await reconcileSavedMessages(chatId);
        emitChatProofChanged(chatId);
        return;
      }
      if (err instanceof StreamTimeoutError) {
        if (backup) restoreOrKeepPartial(backup);
        else finalizePartial();
        setTimedOut(true);
        await reconcileSavedMessages(chatId);
        emitChatProofChanged(chatId);
        return;
      }

      resetStreamRendering();
      setStreamPresentation(idleStreamPresentation());
      streamTextRef.current = "";
      const canonical = await reconcileSavedMessages(chatId);
      if (!canonical && backup) setMessages((prev) => [...prev, backup]);
      if (isBudgetError(err)) {
        setBudgetExhausted(true);
      } else {
        toast.error(
          err instanceof Error ? err.message : "Could not regenerate.",
        );
      }
    } finally {
      setStreamPresentation(idleStreamPresentation());
      streamInFlightRef.current = false;
      streamMessageUiKeyRef.current = null;
      abortRef.current = null;
    }
  }, [
    chatId,
    publishStreamText,
    readBudgetHeaders,
    resetStreamRendering,
    restoreOrKeepPartial,
    finalizePartial,
    withPendingSources,
    reconcileSavedMessages,
  ]);

  const performEditLastUser = useCallback(async () => {
    if (streamInFlightRef.current || chatId === null) return;
    try {
      const res = await fetch(`/api/chat/${chatId}/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        userContent?: string;
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        toast(data?.error?.message ?? "Nothing to edit right now.");
        return;
      }
      await reconcileSavedMessages(chatId);
      emitChatProofChanged(chatId);
      setInput(data?.userContent ?? "");
      setTimedOut(false);
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          autoSize(el);
        }
      }, 0);
    } catch {
      toast.error("Could not edit that message.");
    }
  }, [chatId, reconcileSavedMessages]);

  const editLastUser = useCallback(async () => {
    if (streamInFlightRef.current || chatId === null) return;
    const target = lastUserMessage(messagesRef.current);
    if (
      (target?.attachments && target.attachments.length > 0) ||
      proofStatusRef.current?.proof
    ) {
      setConfirmEditOpen(true);
      return;
    }
    await performEditLastUser();
  }, [chatId, performEditLastUser]);

  async function retryAfterTimeout() {
    if (streamInFlightRef.current) return;
    setTimedOut(false);

    const canonical =
      chatId !== null ? await reconcileSavedMessages(chatId) : null;
    if (
      chatId !== null &&
      (canonical ?? messages).some((message) => message.role === "user")
    ) {
      await regenerate();
      return;
    }

    const content = lastUserContentRef.current;
    if (content.length > 0) await sendMessage(content);
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  function jumpToLatest() {
    pinnedRef.current = true;
    setShowJump(false);
    const scroller = scrollerRef.current;
    if (scroller) {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    } else {
      bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    }
  }

  function prefillSuggestion(text: string) {
    setInput(text);
    const el = textareaRef.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => autoSize(el));
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (!streaming) void send();
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    void handleFilesPicked(files);
  }

  function hasFiles(e: React.DragEvent) {
    return Array.from(e.dataTransfer.types).includes("Files");
  }
  function handleDragEnter(e: React.DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragActive(true);
  }
  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
  }
  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragActive(false);
  }
  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragActive(false);
    void handleFilesPicked(e.dataTransfer.files);
  }

  const savedProof = proofController.status?.proof;
  const proofInsertion = savedProof
    ? chatProofInsertionIndex(messages, savedProof, { hasOlder })
    : -1;
  const empty = messages.length === 0 && !streaming && !savedProof;
  const hasFailedFiles = pendingFiles.some((p) => p.status === "error");
  const canSend =
    input.trim().length > 0 &&
    !streaming &&
    !uploading &&
    !reconciling &&
    !hasFailedFiles;
  const editAttachmentCount =
    lastUserMessage(messages)?.attachments?.length ?? 0;

  const trimmedName = userName?.trim() ?? "";
  const firstName = trimmedName.length > 0 ? trimmedName.split(/\s+/)[0] : null;

  let lastAssistantIndex = -1;
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (lastAssistantIndex === -1 && messages[i].role === "assistant") {
      lastAssistantIndex = i;
    }
    if (lastUserIndex === -1 && messages[i].role === "user") {
      lastUserIndex = i;
    }
    if (lastAssistantIndex !== -1 && lastUserIndex !== -1) break;
  }

  const showBudgetLine =
    budget !== null && budget.budget > 0 && budget.used >= budget.budget * 0.5;
  return (
    <div
      ref={rootRef}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={
        empty
          ? "relative flex min-w-0 flex-1 flex-col"
          : "relative flex min-h-[calc(100dvh-12rem)] min-w-0 flex-1 flex-col"
      }
    >
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {courseTitle && !empty && (
        <div className="mb-4 flex justify-center">
          <span className="pill inline-flex max-w-full items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--lavender-600)]"
            />
            <span className="truncate">
              Course chat: {courseTitle}
              {courseArchived ? " (archived)" : ""}
            </span>
          </span>
        </div>
      )}
      <AnimatePresence>
        {dragActive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: durations.fast }}
            className="glass-soft pointer-events-none absolute inset-0 z-30 rounded-[var(--radius-lg)] border-2 border-dashed border-[color:var(--lavender-400)]"
          >
            <div className="sticky top-[35dvh] flex flex-col items-center gap-2 px-6 text-center">
              <svg
                width="32"
                height="32"
                viewBox="0 0 32 32"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M8 4.5h10L26.5 13v13a2 2 0 0 1-2 2h-16.5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Z"
                  stroke="var(--mint-700)"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path
                  d="M18 5v8h8"
                  stroke="var(--mint-700)"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path
                  d="M16 24v-7m0 0-3 3m3-3 3 3"
                  stroke="var(--lavender-600)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <p className="text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)]">
                Drop images or PDFs
              </p>
              <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                Up to 3 files, 10 MB each
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className={empty ? "flex-none" : "flex-1"}>
        {empty ? (
          <motion.div
            variants={staggerContainer(0.08)}
            initial="hidden"
            animate="visible"
            className="mx-auto flex w-full max-w-[var(--reading-max)] flex-col gap-5 pt-5 sm:pt-8"
          >
            <motion.div variants={fadeUp} className="flex flex-col gap-2">
              <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
                {courseTitle ? "Course conversation" : "Open conversation"}
              </span>
              <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.025em] text-[color:var(--color-ink)]">
                {courseTitle
                  ? `What are you working on in ${courseTitle}?`
                  : firstName
                    ? `What are you working on, ${firstName}?`
                    : "What are you working on?"}
              </h1>
              <p className="max-w-[38rem] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
                {courseTitle
                  ? "Use your course material as context. Yen GPT will ask questions that help you work through it."
                  : "Bring a question, a problem, or a draft. Yen GPT helps you reason through it."}
              </p>
            </motion.div>
            {courseNotice && (
              <motion.p
                variants={fadeUp}
                role="status"
                className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] px-4 py-3 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]"
              >
                {courseNotice}
              </motion.p>
            )}
            {!courseArchived && (
              <motion.div variants={fadeUp} className="flex flex-col gap-2.5">
                <span className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]">
                  Or start with an example
                </span>
                <div className="grid gap-2.5 sm:grid-cols-3">
                  {courseStarters && courseStarters.length > 0
                    ? courseStarters.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => prefillSuggestion(q)}
                          className="glass-soft min-w-0 rounded-[var(--radius-md)] p-3 text-left text-[length:var(--text-xs)] leading-snug text-[color:var(--color-ink)] transition-colors hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                        >
                          {q}
                        </button>
                      ))
                    : (courseTitle ? COURSE_SUGGESTIONS : SUGGESTIONS).map(
                        (s) => (
                          <button
                            key={s.label}
                            type="button"
                            onClick={() => prefillSuggestion(s.text)}
                            className="glass-soft flex min-w-0 flex-col gap-1 rounded-[var(--radius-md)] p-3 text-left transition-colors hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                          >
                            <span className="text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink)]">
                              {s.label}
                            </span>
                            <span className="text-[length:var(--text-2xs)] leading-snug text-[color:var(--color-ink-muted)]">
                              {s.description}
                            </span>
                          </button>
                        ),
                      )}
                </div>
              </motion.div>
            )}
            {!courseTitle && (
              <motion.div
                variants={fadeUp}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]"
              >
                <span>Want to work through a topic step by step?</span>
                <Link
                  href="/session/new"
                  className="font-semibold text-[color:var(--mint-700)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                >
                  Start a guided session
                </Link>
              </motion.div>
            )}
          </motion.div>
        ) : (
          <div className="mx-auto flex w-full max-w-[var(--reading-max)] flex-col gap-5">
            {(hasOlder || historyLoading || historyError) &&
              !historyErrorAtComposer &&
              !loadingTarget && (
                <div className="flex min-h-8 items-center justify-center gap-2 text-center text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  {historyError ? (
                    <>
                      <span role="status">{historyError}</span>
                      <button
                        type="button"
                        onClick={retryHistory}
                        className="rounded px-1 py-1 font-semibold text-[color:var(--mint-700)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                      >
                        Retry
                      </button>
                    </>
                  ) : historyLoading ? (
                    <span role="status">
                      {loadingTarget
                        ? "Finding the referenced message…"
                        : "Loading earlier messages…"}
                    </span>
                  ) : null}
                </div>
              )}
            <AnimatePresence initial={false}>
              {savedProof && proofInsertion === 0 && (
                <ChatProofPreview
                  key={`proof-${savedProof.proofId}`}
                  proof={savedProof}
                />
              )}
              {messages.flatMap((m, i) => [
                <MessageRow
                  key={m.uiKey}
                  message={m}
                  chatId={chatId}
                  isLastAssistant={
                    m.role === "assistant" && i === lastAssistantIndex
                  }
                  isLastUser={m.role === "user" && i === lastUserIndex}
                  busy={streaming || reconciling || courseArchived}
                  onRegenerate={regenerate}
                  onEditLastUser={editLastUser}
                />,
                ...(savedProof && proofInsertion === i + 1
                  ? [
                      <ChatProofPreview
                        key={`proof-${savedProof.proofId}`}
                        proof={savedProof}
                      />,
                    ]
                  : []),
              ])}
              {streaming && (
                <MessageRow
                  key={streamPresentation.uiKey ?? "streaming-assistant"}
                  message={{ role: "assistant", content: streamingText }}
                  chatId={chatId}
                  isLastAssistant={false}
                  isLastUser={false}
                  busy
                  streaming
                  onRegenerate={regenerate}
                  onEditLastUser={editLastUser}
                />
              )}
            </AnimatePresence>

            <AnimatePresence>
              {timedOut && !streaming && (
                <motion.div
                  variants={fadeUp}
                  initial="hidden"
                  animate="visible"
                  exit={{ opacity: 0, transition: { duration: 0.15 } }}
                  className="glass-soft flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] px-4 py-3"
                >
                  <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                    The reply didn&apos;t finish. Want to try again?
                  </p>
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => void retryAfterTimeout()}
                  >
                    Retry
                  </Button>
                </motion.div>
              )}
            </AnimatePresence>

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div
        className={
          empty ? "relative z-10 mt-5 pb-2" : "sticky bottom-0 z-10 mt-5 pb-2"
        }
      >
        <div className="relative mx-auto w-full max-w-[var(--reading-max)]">
          {historyErrorAtComposer && historyError && (
            <div className="glass-soft mb-2 flex items-center justify-between gap-3 rounded-[var(--radius-md)] px-3 py-2 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              <span role="status">{historyError}</span>
              <button
                type="button"
                onClick={retryHistory}
                className="shrink-0 rounded px-1 py-1 font-semibold text-[color:var(--mint-700)] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
              >
                Retry
              </button>
            </div>
          )}
          {loadingTarget && (
            <p
              role="status"
              className="mb-2 text-center text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
            >
              Finding the referenced message…
            </p>
          )}
          <ChatProofStatusPanel controller={proofController} />
          <AnimatePresence>
            {showJump && (
              <motion.button
                key="jump"
                type="button"
                onClick={jumpToLatest}
                initial={{ opacity: 0, y: 8, x: "-50%" }}
                animate={{ opacity: 1, y: 0, x: "-50%" }}
                exit={{
                  opacity: 0,
                  y: 6,
                  x: "-50%",
                  transition: { duration: 0.15 },
                }}
                transition={{ duration: durations.base, ease: easeOutCurve }}
                className="glass-strong absolute -top-14 left-1/2 z-20 inline-flex h-10 items-center gap-2 rounded-[var(--radius-pill)] px-4 text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)] transition-colors hover:text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[color:var(--mint-500)]"
                />
                Jump to latest
              </motion.button>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {budgetExhausted && (
              <motion.div
                variants={fadeUp}
                initial="hidden"
                animate="visible"
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                className="glass mb-2 flex flex-col gap-1.5 rounded-[var(--radius-lg)] p-4"
              >
                <p className="text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)]">
                  You have used today&apos;s AI budget.
                </p>
                <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                  It resets at midnight UTC. Your work here is saved.
                </p>
                <div className="mt-1">
                  <Button
                    size="sm"
                    variant="subtle"
                    onClick={() => setBudgetExhausted(false)}
                  >
                    Okay
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {pendingFiles.length > 0 && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {pendingFiles.map((p) => (
                <motion.div
                  key={`${p.localId}-${p.status}`}
                  initial={p.status === "done" ? { scale: 0.92 } : false}
                  animate={{ scale: 1 }}
                  transition={springSnappy}
                >
                  <AttachmentChip
                    fileName={p.file.name}
                    mediaType={p.file.type}
                    previewUrl={p.previewUrl}
                    status={p.status}
                    errorReason={p.errorReason}
                    onRetry={
                      p.canRetry
                        ? () => void retryPending(p.localId)
                        : undefined
                    }
                    onRemove={() => removePending(p.localId)}
                  />
                </motion.div>
              ))}
            </div>
          )}

          {hasFailedFiles && (
            <p
              role="alert"
              className="mb-2 px-1 text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
            >
              Retry or remove failed files before sending.
            </p>
          )}

          {courseArchived ? (
            <div className="glass-frost flex flex-col items-center gap-1 rounded-[var(--radius-lg)] p-4 text-center">
              <p className="text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)]">
                This course has been archived.
              </p>
              <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                You can revisit the conversation, but new messages are off until
                your instructor reactivates the course.
              </p>
              <Link
                href="/chat"
                className="mt-2 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
              >
                Start a general chat
              </Link>
            </div>
          ) : (
            <div className="glass-frost flex flex-col gap-2 rounded-[var(--radius-lg)] p-2">
              {empty && courseOptions && courseOptions.length > 0 && (
                <div className="min-w-0 border-b border-[var(--border-soft)] pb-1">
                  {chatId === null && pendingFiles.length === 0 ? (
                    <ChatContextSelector
                      courses={courseOptions}
                      value={pendingCourseId}
                      onChange={changeCourseContext}
                    />
                  ) : (
                    <div className="px-2.5 py-1.5 text-[length:var(--text-xs)] text-[var(--color-ink-muted)]">
                      <span className="font-medium text-[var(--mint-700)]">
                        {courseTitle ?? "General chat"}
                      </span>
                      <p className="mt-1 text-[length:var(--text-2xs)]">
                        Start a new chat to change context after attaching a
                        file.
                      </p>
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    void handleFilesPicked(e.target.files);

                    e.target.value = "";
                  }}
                />
                <ComposerActionsMenu
                  attachDisabled={
                    streaming ||
                    reconciling ||
                    pendingFiles.length >= MAX_ATTACHMENTS_PER_MESSAGE
                  }
                  onAttach={openFilePicker}
                  proofLabel={proofController.actionLabel}
                  proofDescription={proofController.actionDescription}
                  proofDisabled={proofController.actionDisabled}
                  onProof={proofController.activate}
                />
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    autoSize(e.target);
                  }}
                  onKeyDown={handleKeyDown}
                  onPaste={handlePaste}
                  rows={1}
                  placeholder="Ask a question…"
                  aria-label="Message Yen GPT"
                  aria-keyshortcuts="Enter"
                  className="max-h-[200px] min-h-[2.5rem] flex-1 resize-none bg-transparent px-3 py-2 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:outline-none sm:text-[length:var(--text-sm)]"
                />
                <motion.button
                  type="button"
                  layout
                  onClick={streaming ? stopStreaming : () => void send()}
                  disabled={!streaming && !canSend}
                  aria-label={streaming ? "Stop generating" : "Send message"}
                  initial={false}
                  animate={{ borderRadius: streaming ? 8 : 20 }}
                  transition={springSnappy}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center bg-[var(--button-bg)] text-[var(--button-ink)] shadow-[var(--shadow-btn)] transition-colors hover:bg-[var(--button-hover)] disabled:cursor-not-allowed disabled:opacity-50 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {streaming ? (
                      <motion.span
                        key="stop"
                        initial={{ opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.5 }}
                        transition={{ duration: 0.12 }}
                        className="inline-flex"
                      >
                        <svg
                          width="14"
                          height="14"
                          viewBox="0 0 14 14"
                          aria-hidden="true"
                        >
                          <rect
                            x="3"
                            y="3"
                            width="8"
                            height="8"
                            rx="1.5"
                            fill="currentColor"
                          />
                        </svg>
                      </motion.span>
                    ) : (
                      <motion.span
                        key="send"
                        initial={{ opacity: 0, scale: 0.5 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.5 }}
                        transition={{ duration: 0.12 }}
                        className="inline-flex"
                      >
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.button>
              </div>
              <div className="flex items-center justify-between gap-2 px-1">
                <ModelSelect value={DEFAULT_CHAT_MODEL} />
                {showBudgetLine && budget ? (
                  <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                    AI calls today: {Math.min(budget.used, budget.budget)} of{" "}
                    {budget.budget}
                  </span>
                ) : (
                  <span className="hidden text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] sm:inline">
                    Enter to send · Shift+Enter for a new line
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmEditOpen}
        title="Edit and resend?"
        description={
          proofController.status?.proof ? (
            <p>
              Editing this message removes it and Yen GPT&apos;s later replies
              from the conversation
              {editAttachmentCount > 0
                ? `, and permanently deletes ${editAttachmentCount === 1 ? "its uploaded file" : `its ${editAttachmentCount} uploaded files`}`
                : ""}
              . Saved proof versions keep their historical excerpts. Delete the
              proof separately if you want to remove that history.
            </p>
          ) : editAttachmentCount === 1 ? (
            "Editing this message permanently deletes the file you uploaded with it. It cannot be recovered. Yen GPT's reply will also be removed."
          ) : (
            `Editing this message permanently deletes the ${editAttachmentCount} files you uploaded with it. They cannot be recovered. Yen GPT's reply will also be removed.`
          )
        }
        confirmLabel="Edit message"
        busy={editBusy}
        onConfirm={() => {
          setEditBusy(true);
          void performEditLastUser().finally(() => {
            setEditBusy(false);
            setConfirmEditOpen(false);
          });
        }}
        onCancel={() => {
          if (!editBusy) setConfirmEditOpen(false);
        }}
      />

      <ChatFeedbackPrompt
        open={chatFeedbackOpen}
        onClose={() => setChatFeedbackOpen(false)}
      />
    </div>
  );
}
