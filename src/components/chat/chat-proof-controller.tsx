"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { ChatProofStatus } from "@/lib/chat-proof";

export const CHAT_PROOF_CHANNEL = "qualia-chat-proof";
export const CHAT_PROOF_CHANGED_EVENT = "qualia:chat-proof-changed";
const FOCUS_REFRESH_INTERVAL_MS = 30_000;

type ChatProofChangedDetail = {
  chatId?: string;
  changedAt?: number;
};

type ProofApiError = {
  code: string;
  message: string;
  unavailableAttachments?: string[];
};

export type ChatProofController = {
  status: ChatProofStatus | null;
  loading: boolean;
  working: boolean;
  message: string | null;
  error: string | null;
  unavailableAttachments: string[] | null;
  actionLabel: string;
  actionDescription: string;
  actionDisabled: boolean;
  activate: () => void;
  generateAvailableTextOnly: () => void;
  retry: () => void;
  refresh: () => Promise<void>;
  clearMessage: () => void;
};

type UseChatProofControllerArgs = {
  chatId: string | null;
  initialStatus?: ChatProofStatus | null;
  blocked: boolean;
  reconcile: () => Promise<boolean>;
};

function isActive(status: ChatProofStatus | null): boolean {
  return (
    status?.generation?.status === "pending" ||
    status?.generation?.status === "running"
  );
}

function savedStatusError(status: ChatProofStatus | null): string | null {
  if (status?.generation?.status !== "failed") return null;
  return status.reason ?? "The proof could not be generated. Please try again.";
}

function savedStatusMessage(status: ChatProofStatus | null): string | null {
  if (status?.outcome === "insufficient_evidence") {
    return (
      status.reason ??
      "There is not enough of your reasoning here to create a proof yet."
    );
  }
  if (status?.outcome === "no_material_change") {
    return (
      status.reason ??
      "No new supported contribution was found. Your previous proof is unchanged."
    );
  }
  return null;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    function handleAbort() {
      window.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", handleAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", handleAbort, { once: true });
  });
}

async function readStatus(response: Response): Promise<ChatProofStatus> {
  const raw: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const nested = raw as {
      error?: {
        code?: string;
        message?: string;
        unavailableAttachments?: string[];
      };
      unavailableAttachments?: string[];
    } | null;
    const error = nested?.error;
    throw {
      code: error?.code ?? "request_failed",
      message: error?.message ?? "Could not update the proof.",
      unavailableAttachments:
        error?.unavailableAttachments ?? nested?.unavailableAttachments,
    } satisfies ProofApiError;
  }
  const { chatProofStatusSchema } = await import("@/lib/chat-proof");
  const parsed = chatProofStatusSchema.safeParse(raw);
  if (!parsed.success) {
    throw {
      code: "invalid_response",
      message:
        "The saved proof could not be read. Please refresh and try again.",
    } satisfies ProofApiError;
  }
  return parsed.data;
}

function proofApiError(error: unknown): ProofApiError {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "message" in error
  ) {
    return error as ProofApiError;
  }
  return {
    code: "request_failed",
    message:
      error instanceof Error ? error.message : "Could not update the proof.",
  };
}

export function emitChatProofChanged(chatId: string) {
  const detail = { chatId, changedAt: Date.now() };
  window.dispatchEvent(new CustomEvent(CHAT_PROOF_CHANGED_EVENT, { detail }));
  try {
    const channel = new BroadcastChannel(CHAT_PROOF_CHANNEL);
    channel.postMessage(detail);
    channel.close();
  } catch {}
  try {
    localStorage.setItem(CHAT_PROOF_CHANGED_EVENT, JSON.stringify(detail));
  } catch {}
}

export function useChatProofController({
  chatId,
  initialStatus = null,
  blocked,
  reconcile,
}: UseChatProofControllerArgs): ChatProofController {
  const router = useRouter();
  const [status, setStatus] = useState<ChatProofStatus | null>(initialStatus);
  const [loading, setLoading] = useState(chatId !== null && !initialStatus);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(() =>
    savedStatusMessage(initialStatus),
  );
  const [error, setError] = useState<string | null>(() =>
    savedStatusError(initialStatus),
  );
  const [unavailableAttachments, setUnavailableAttachments] = useState<
    string[] | null
  >(null);
  const chatIdRef = useRef(chatId);
  const statusRequestRef = useRef<AbortController | null>(null);
  const statusRequestPromiseRef = useRef<Promise<void> | null>(null);
  const advanceRequestRef = useRef<AbortController | null>(null);
  const advanceRef = useRef(false);
  const mutationRef = useRef(false);
  const requestVersionRef = useRef(0);
  const requestSequenceRef = useRef(0);
  const appliedSequenceRef = useRef(0);
  const lastStatusRefreshAtRef = useRef(0);
  const lastProofChangeAtRef = useRef(0);

  useEffect(() => {
    chatIdRef.current = chatId;
    requestVersionRef.current += 1;
    statusRequestRef.current?.abort();
    statusRequestRef.current = null;
    statusRequestPromiseRef.current = null;
    advanceRequestRef.current?.abort();
    advanceRef.current = false;
    mutationRef.current = false;
    appliedSequenceRef.current = ++requestSequenceRef.current;
    lastStatusRefreshAtRef.current = initialStatus ? Date.now() : 0;
    lastProofChangeAtRef.current = 0;
    // Navigation is an external identity change; discard state from the old chat.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatus(chatId === null ? null : initialStatus);
    setMessage(savedStatusMessage(initialStatus));
    setError(savedStatusError(initialStatus));
    setUnavailableAttachments(null);
    setLoading(chatId !== null && !initialStatus);
    setWorking(false);
  }, [chatId, initialStatus]);

  const isCurrent = useCallback(
    (expectedChatId: string, version: number) =>
      chatIdRef.current === expectedChatId &&
      requestVersionRef.current === version,
    [],
  );

  const applyStatus = useCallback(
    (
      next: ChatProofStatus,
      expectedChatId: string,
      version: number,
      sequence: number,
    ) => {
      if (
        !isCurrent(expectedChatId, version) ||
        sequence < appliedSequenceRef.current
      ) {
        return false;
      }
      appliedSequenceRef.current = sequence;
      lastStatusRefreshAtRef.current = Date.now();
      setStatus(next);
      return true;
    },
    [isCurrent],
  );

  const advance = useCallback(
    async (
      initial: ChatProofStatus,
      expectedChatId: string,
      version: number,
      controller: AbortController,
    ) => {
      if (
        advanceRef.current ||
        !isActive(initial) ||
        !isCurrent(expectedChatId, version)
      ) {
        return;
      }
      advanceRef.current = true;
      setWorking(true);
      let current = initial;
      let waitMs = 500;
      let refreshAfterFailure = false;
      try {
        while (isActive(current) && !controller.signal.aborted) {
          const generationId = current.generation?.id;
          if (!generationId) break;
          await abortableDelay(waitMs, controller.signal);
          const sequence = ++requestSequenceRef.current;
          const response = await fetch(
            `/api/chat/${expectedChatId}/proof/generation/${generationId}/advance`,
            { method: "POST", signal: controller.signal },
          );
          current = await readStatus(response);
          if (!applyStatus(current, expectedChatId, version, sequence)) return;
          waitMs = Math.min(Math.round(waitMs * 1.5), 2500);
        }
        if (!controller.signal.aborted && isCurrent(expectedChatId, version)) {
          if (current.generation?.status === "failed") {
            setError(current.reason ?? "The proof could not be generated.");
          } else if (current.outcome === "insufficient_evidence") {
            setMessage(
              current.reason ??
                "There is not enough of your reasoning here to create a proof yet.",
            );
          } else if (current.outcome === "no_material_change") {
            setMessage(
              current.reason ??
                "No new supported contribution was found. Your previous proof is unchanged.",
            );
          } else if (current.generation?.status === "completed") {
            setMessage("Your portfolio proof is ready.");
            emitChatProofChanged(expectedChatId);
          }
        }
      } catch (caught) {
        if (
          isCurrent(expectedChatId, version) &&
          !(caught instanceof DOMException && caught.name === "AbortError")
        ) {
          setError(proofApiError(caught).message);
          refreshAfterFailure = true;
        }
      } finally {
        advanceRef.current = false;
        if (isCurrent(expectedChatId, version)) {
          setWorking(false);
          if (refreshAfterFailure) {
            window.setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent(CHAT_PROOF_CHANGED_EVENT, {
                  detail: { chatId: expectedChatId },
                }),
              );
            }, 0);
          }
        }
      }
    },
    [applyStatus, isCurrent],
  );

  const refreshStatus = useCallback(
    (force: boolean): Promise<void> => {
      const expectedChatId = chatIdRef.current;
      if (!expectedChatId || advanceRef.current || mutationRef.current) {
        return Promise.resolve();
      }
      if (
        !force &&
        Date.now() - lastStatusRefreshAtRef.current < FOCUS_REFRESH_INTERVAL_MS
      ) {
        return Promise.resolve();
      }
      if (statusRequestPromiseRef.current) {
        if (!force) return statusRequestPromiseRef.current;
        statusRequestRef.current?.abort();
      }

      const version = requestVersionRef.current;
      const sequence = ++requestSequenceRef.current;
      const controller = new AbortController();
      statusRequestRef.current = controller;
      setLoading(true);

      const request = (async () => {
        try {
          const response = await fetch(`/api/chat/${expectedChatId}/proof`, {
            cache: "no-store",
            signal: controller.signal,
          });
          const next = await readStatus(response);
          if (!applyStatus(next, expectedChatId, version, sequence)) return;
          setError(savedStatusError(next));
          setMessage(savedStatusMessage(next));
          if (isActive(next) && !advanceRef.current) {
            const advanceController = new AbortController();
            advanceRequestRef.current = advanceController;
            void advance(next, expectedChatId, version, advanceController);
          }
        } catch (caught) {
          if (
            isCurrent(expectedChatId, version) &&
            !(caught instanceof DOMException && caught.name === "AbortError")
          ) {
            setError(proofApiError(caught).message);
          }
        } finally {
          if (statusRequestRef.current === controller) {
            statusRequestRef.current = null;
            statusRequestPromiseRef.current = null;
            if (isCurrent(expectedChatId, version)) setLoading(false);
          }
        }
      })();
      statusRequestPromiseRef.current = request;
      return request;
    },
    [advance, applyStatus, isCurrent],
  );

  const refresh = useCallback(() => refreshStatus(true), [refreshStatus]);

  useEffect(() => {
    if (chatId === null) return;
    const timer = window.setTimeout(() => {
      if (initialStatus && isActive(initialStatus)) {
        const controller = new AbortController();
        advanceRequestRef.current = controller;
        void advance(
          initialStatus,
          chatId,
          requestVersionRef.current,
          controller,
        );
      } else if (!initialStatus) {
        void refresh();
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [advance, chatId, initialStatus, refresh]);

  useEffect(() => {
    if (!chatId) return;
    const handleFocus = () => {
      if (document.visibilityState === "visible") void refreshStatus(false);
    };
    const handleChanged = (event: Event) => {
      const detail =
        event instanceof MessageEvent
          ? (event.data as ChatProofChangedDetail | undefined)
          : (event as CustomEvent<ChatProofChangedDetail>).detail;
      if (detail?.chatId && detail.chatId !== chatId) return;
      if (
        detail?.changedAt &&
        detail.changedAt <= lastProofChangeAtRef.current
      ) {
        return;
      }
      if (detail?.changedAt) lastProofChangeAtRef.current = detail.changedAt;
      void refreshStatus(true);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== CHAT_PROOF_CHANGED_EVENT || !event.newValue) return;
      try {
        const detail = JSON.parse(event.newValue) as ChatProofChangedDetail;
        if (detail.chatId !== chatId) return;
        if (
          detail.changedAt &&
          detail.changedAt <= lastProofChangeAtRef.current
        ) {
          return;
        }
        if (detail.changedAt) lastProofChangeAtRef.current = detail.changedAt;
        void refreshStatus(true);
      } catch {}
    };
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(CHAT_PROOF_CHANNEL);
      channel.addEventListener("message", handleChanged);
    } catch {}
    window.addEventListener("focus", handleFocus);
    window.addEventListener(CHAT_PROOF_CHANGED_EVENT, handleChanged);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener(CHAT_PROOF_CHANGED_EVENT, handleChanged);
      window.removeEventListener("storage", handleStorage);
      channel?.removeEventListener("message", handleChanged);
      channel?.close();
    };
  }, [chatId, refreshStatus]);

  useEffect(
    () => () => {
      statusRequestRef.current?.abort();
      advanceRequestRef.current?.abort();
    },
    [],
  );

  const start = useCallback(
    async (availableTextOnly = false) => {
      const expectedChatId = chatIdRef.current;
      const version = requestVersionRef.current;
      if (
        !expectedChatId ||
        blocked ||
        advanceRef.current ||
        mutationRef.current
      ) {
        return;
      }
      setMessage(null);
      setError(null);
      setUnavailableAttachments(null);

      if (status && !status.hasUserMessages) {
        setMessage(
          "Share some of your own reasoning in a sent message before creating a proof.",
        );
        return;
      }

      mutationRef.current = true;
      setWorking(true);
      const reconciled = await reconcile();
      if (!reconciled || !isCurrent(expectedChatId, version)) {
        mutationRef.current = false;
        if (isCurrent(expectedChatId, version)) {
          setWorking(false);
          setError(
            "The saved conversation could not be refreshed. Your draft is still here; try again before generating a proof.",
          );
        }
        return;
      }

      const sequence = ++requestSequenceRef.current;
      statusRequestRef.current?.abort();
      const controller = new AbortController();
      statusRequestRef.current = controller;
      try {
        const response = await fetch(`/api/chat/${expectedChatId}/proof`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId: crypto.randomUUID(),
            ...(availableTextOnly ? { availableTextOnly: true } : {}),
          }),
          signal: controller.signal,
        });
        const next = await readStatus(response);
        if (!applyStatus(next, expectedChatId, version, sequence)) return;
        if (isActive(next)) {
          const advanceController = new AbortController();
          advanceRequestRef.current = advanceController;
          void advance(next, expectedChatId, version, advanceController);
        } else {
          emitChatProofChanged(expectedChatId);
          if (next.generation?.status === "failed") {
            setError(next.reason ?? "The proof could not be generated.");
          } else if (next.outcome === "insufficient_evidence") {
            setMessage(
              next.reason ??
                "There is not enough of your reasoning here to create a proof yet.",
            );
          } else if (next.outcome === "no_material_change") {
            setMessage(
              next.reason ??
                "No new supported contribution was found. Your previous proof is unchanged.",
            );
          } else if (next.proof) {
            setMessage("Your portfolio proof is ready.");
          }
        }
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError")
          return;
        const apiError = proofApiError(caught);
        if (isCurrent(expectedChatId, version)) {
          if (
            apiError.code === "attachments_processing" ||
            apiError.code === "attachments_unavailable"
          ) {
            setUnavailableAttachments(apiError.unavailableAttachments ?? []);
            setMessage(apiError.message);
          } else {
            setError(apiError.message);
          }
        }
      } finally {
        mutationRef.current = false;
        if (isCurrent(expectedChatId, version) && !advanceRef.current) {
          setWorking(false);
        }
      }
    },
    [advance, applyStatus, blocked, isCurrent, reconcile, status],
  );

  const activate = useCallback(() => {
    if (status?.proof && !status.stale && !isActive(status)) {
      router.push(`/proof/chat/${status.proof.proofId}`);
      return;
    }
    void start(false);
  }, [router, start, status]);

  const action = useMemo(() => {
    if (isActive(status)) {
      return {
        label: "Portfolio proof is generating",
        description: "You can keep chatting while this finishes.",
      };
    }
    if (status?.proof && status.stale) {
      return {
        label: "Update portfolio of proof",
        description: "Create a new version from the latest saved conversation.",
      };
    }
    if (status?.proof) {
      return {
        label: "View portfolio of proof",
        description: `Open saved version ${status.proof.version}.`,
      };
    }
    return {
      label: "Generate portfolio of proof",
      description:
        !chatId || status?.hasUserMessages === false
          ? "Send some of your own reasoning first. Drafts are not included."
          : loading
            ? "Checking your saved conversation."
            : blocked
              ? "Wait for the current message or uploads to finish."
              : "Uses sent messages; drafts and unattached files are excluded.",
    };
  }, [status, chatId, loading, blocked]);

  const generateAvailableTextOnly = useCallback(
    () => void start(true),
    [start],
  );
  const retry = useCallback(() => void start(false), [start]);
  const clearMessage = useCallback(() => {
    setMessage(null);
    setError(null);
    setUnavailableAttachments(null);
  }, []);

  return useMemo(
    () => ({
      status,
      loading,
      working,
      message,
      error,
      unavailableAttachments,
      actionLabel: action.label,
      actionDescription: action.description,
      actionDisabled:
        !chatId ||
        blocked ||
        loading ||
        working ||
        isActive(status) ||
        (status?.hasUserMessages === false && !status.proof),
      activate,
      generateAvailableTextOnly,
      retry,
      refresh,
      clearMessage,
    }),
    [
      action.description,
      action.label,
      activate,
      blocked,
      chatId,
      clearMessage,
      error,
      generateAvailableTextOnly,
      loading,
      message,
      refresh,
      retry,
      status,
      unavailableAttachments,
      working,
    ],
  );
}

export function proofFreshnessLabel(
  status: ChatProofStatus,
  persistedUserMessageCount: number,
): string | null {
  if (!status.proof || !status.stale) return null;
  return persistedUserMessageCount > status.proof.coverage.userMessageCount
    ? "New messages since this proof"
    : "Conversation changed since this proof";
}
