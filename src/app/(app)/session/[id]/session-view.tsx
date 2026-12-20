"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { Completion } from "@/components/session/completion";
import { ThinkingMap } from "@/components/session/thinking-map";
import { ModelSelect } from "@/components/chat/model-select";
import { Markdown } from "@/components/render/markdown";
import { Button, LinkButton } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_CHAT_MODEL } from "@/lib/chat-models";
import { ContinueChatButton } from "@/components/session/continue-chat-button";
import {
  MAX_HINTS_PER_STEP,
  MIN_MOVES_BEFORE_END,
  MOVE_LABEL,
  STEP_LIST,
  problemSubjectLabel,
  type IntentionKey,
  type MoveKind,
  type ProblemSubject,
} from "@/lib/guided";
import type { ProofSummary } from "@/lib/server/ai/guided";
import { fadeUp } from "@/lib/motion";
import { cn } from "@/lib/utils";

export type SMove = {
  stepNum: number;
  kind: string | null;
  question: string;
  answer: string | null;
  interpretation?: string | null;
  hints?: string[];
};

export type SessionInitial = {
  session: {
    id: string;
    topic: string;
    intention: IntentionKey;
    subject: ProblemSubject;
    status: "active" | "completed" | "abandoned";
    totalSteps: number;
    pasted: boolean;
    summary: ProofSummary | null;
    startedAt: string;
    elapsedSeconds: number;
  };
  moves: SMove[];
};

type Phase = "loading-move" | "answering" | "ending" | "done" | "error";

function moveLabel(kind: string | null): string {
  return kind && kind in MOVE_LABEL
    ? MOVE_LABEL[kind as MoveKind]
    : "Your step";
}

function friendlyError(err: unknown, fallback: string): string {
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return "That took too long. Please try again.";
  }
  return err instanceof Error ? err.message : fallback;
}

export function SessionView({ initial }: { initial: SessionInitial }) {
  const session = initial.session;
  const url = `/api/session/${session.id}`;
  const total = session.totalSteps;

  const [moves, setMoves] = useState<SMove[]>(initial.moves);
  const [draft, setDraft] = useState("");
  const [phase, setPhase] = useState<Phase>(() => {
    if (session.status === "completed")
      return session.summary ? "done" : "ending";
    const last = initial.moves[initial.moves.length - 1];
    if (!initial.moves.length || (last && last.answer !== null)) {
      return initial.moves.length >= total ? "ending" : "loading-move";
    }
    return "answering";
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(true);
  const [unclear, setUnclear] = useState<"topic" | "answer" | null>(null);
  const [pasted, setPasted] = useState(session.pasted);
  const [busy, setBusy] = useState(false);
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [completion, setCompletion] = useState<{
    summary: ProofSummary;
    elapsedSeconds: number;
  } | null>(
    session.summary
      ? { summary: session.summary, elapsedSeconds: session.elapsedSeconds }
      : null,
  );
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [revising, setRevising] = useState(false);
  const [revisionDraft, setRevisionDraft] = useState("");
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [hintBusy, setHintBusy] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);

  const router = useRouter();
  const moveInFlight = useRef(false);
  const endInFlight = useRef(false);
  const pastedRef = useRef(session.pasted);

  useEffect(() => {
    if (initial.moves.length > 0) return;
    const t = setTimeout(() => router.refresh(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const answered = moves.filter((m) => m.answer !== null);
  const pending = moves.find((m) => m.answer === null) ?? null;
  const completedCount = answered.length;
  const canEnd = completedCount >= MIN_MOVES_BEFORE_END;
  const lastAnswered = answered[answered.length - 1] ?? null;
  const draftKey = `qualia-draft-${session.id}-${pending?.stepNum ?? "x"}`;

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => {
      const saved = localStorage.getItem(
        `qualia-draft-${session.id}-${pending.stepNum}`,
      );
      if (saved) {
        setDraft((d) => {
          if (d.length !== 0) return d;
          setDraftRestored(true);
          return saved;
        });
      }
    }, 0);
    return () => clearTimeout(t);
  }, [pending?.stepNum]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const hide = setTimeout(() => setDraftSaved(false), 0);
    if (draft.length === 0) return () => clearTimeout(hide);
    const show = setTimeout(() => setDraftSaved(true), 900);
    return () => {
      clearTimeout(hide);
      clearTimeout(show);
    };
  }, [draft]);

  useEffect(() => {
    if (phase !== "error" || unclear !== "answer") return;
    const step = lastAnswered?.stepNum ?? null;
    const t = setTimeout(() => setOpenStep(step), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, unclear]);

  function discardRestoredDraft() {
    localStorage.removeItem(draftKey);
    setDraft("");
    setDraftRestored(false);
  }

  function startRevision(answer: string) {
    setRevisionDraft(answer);
    setRevising(true);
  }

  function cancelRevision() {
    setRevising(false);
    setRevisionDraft("");
  }

  async function submitRevision() {
    if (!lastAnswered || revisionDraft.trim().length === 0 || revisionBusy) {
      return;
    }
    setRevisionBusy(true);
    const stepNum = lastAnswered.stepNum;
    const answer = revisionDraft;
    try {
      const res = await fetch(`${url}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stepNum, answer }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not save your revision.",
        );
      }
      if (pending) {
        localStorage.removeItem(
          `qualia-draft-${session.id}-${pending.stepNum}`,
        );
      }
      setMoves((prev) =>
        prev
          .filter((m) => !(m.answer === null && m.stepNum > stepNum))
          .map((m) => (m.stepNum === stepNum ? { ...m, answer } : m)),
      );
      setRevising(false);
      setRevisionDraft("");
      setDraft("");
      setDraftRestored(false);
      setOpenStep(null);
      setPhase("loading-move");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setRevisionBusy(false);
    }
  }

  async function requestHint() {
    if (phase !== "answering" || !pending || hintBusy) return;
    const stepNum = pending.stepNum;
    if ((pending.hints?.length ?? 0) >= MAX_HINTS_PER_STEP) return;
    setHintBusy(true);
    setHintError(null);
    try {
      const res = await fetch(`${url}/hint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stepNum, draft }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Could not get a hint.");
      }
      const data = (await res.json()) as { hint: string };
      setMoves((prev) =>
        prev.map((m) =>
          m.stepNum === stepNum
            ? { ...m, hints: [...(m.hints ?? []), data.hint] }
            : m,
        ),
      );
    } catch (err) {
      setHintError(friendlyError(err, "Could not get a hint."));
    } finally {
      setHintBusy(false);
    }
  }

  const loadMove = useCallback(async () => {
    if (moveInFlight.current) return;
    moveInFlight.current = true;
    setErrorMsg(null);
    setRetryable(true);
    setUnclear(null);
    try {
      const res = await fetch(`${url}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: DEFAULT_CHAT_MODEL }),
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 409) {
        setPhase("ending");
        return;
      }
      if (res.status === 422) {
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        setErrorMsg(
          data?.error?.message ?? "That did not read as a genuine topic.",
        );
        setRetryable(false);
        setUnclear(data?.error?.code === "topic_unclear" ? "topic" : "answer");
        setPhase("error");
        return;
      }
      if (res.status === 429) {
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        setErrorMsg(
          data?.error?.message ?? "You have reached today's AI limit.",
        );
        setRetryable(data?.error?.code !== "budget_exceeded");
        setPhase("error");
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not load the next step.",
        );
      }
      const data = (await res.json()) as {
        stepNum: number;
        kind: string | null;
        question: string;
        interpretation?: string | null;
      };
      setMoves((prev) => {
        if (prev.some((m) => m.stepNum === data.stepNum)) return prev;
        return [...prev, { ...data, answer: null }];
      });
      setDraft("");
      setPhase("answering");
    } catch (err) {
      setErrorMsg(friendlyError(err, "Could not load the next step."));
      setPhase("error");
    } finally {
      moveInFlight.current = false;
    }
  }, [url]);

  useEffect(() => {
    if (phase !== "loading-move") return;
    const t = setTimeout(() => void loadMove(), 0);
    return () => clearTimeout(t);
  }, [phase, loadMove]);

  async function submitAnswer() {
    if (phase !== "answering" || !pending || draft.trim().length === 0 || busy)
      return;
    setBusy(true);
    const stepNum = pending.stepNum;
    const answer = draft;
    try {
      const res = await fetch(`${url}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stepNum, answer }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Could not save your answer.");
      }
      localStorage.removeItem(draftKey);
      setMoves((prev) =>
        prev.map((m) => (m.stepNum === stepNum ? { ...m, answer } : m)),
      );
      setDraft("");
      setDraftRestored(false);
      setRevising(false);
      if (stepNum + 1 >= total) setPhase("ending");
      else setPhase("loading-move");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  const endSession = useCallback(async () => {
    if (endInFlight.current) return;
    endInFlight.current = true;
    setErrorMsg(null);
    setRetryable(true);
    setUnclear(null);
    setPhase("ending");
    try {
      const res = await fetch(`${url}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pasted: pastedRef.current,
          model: DEFAULT_CHAT_MODEL,
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 429) {
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        setErrorMsg(
          data?.error?.message ?? "You have reached today's AI limit.",
        );
        setRetryable(data?.error?.code !== "budget_exceeded");
        setPhase("error");
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Could not end the session.");
      }
      const data = (await res.json()) as {
        summary: ProofSummary;
        elapsedSeconds: number;
      };
      setCompletion(data);
      setPhase("done");
    } catch (err) {
      setErrorMsg(friendlyError(err, "Could not write your reasoning record."));
      setPhase("error");
    } finally {
      endInFlight.current = false;
    }
  }, [url]);

  useEffect(() => {
    if (phase !== "ending") return;
    const t = setTimeout(() => void endSession(), 0);
    return () => clearTimeout(t);
  }, [phase, endSession]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (
      e.key === "Enter" &&
      (e.metaKey || e.ctrlKey) &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      void submitAnswer();
    }
  }

  const progressPct =
    total > 0 ? Math.round((completedCount / total) * 100) : 0;
  const activeNum = pending
    ? pending.stepNum + 1
    : Math.min(completedCount + 1, total);

  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_var(--rightpanel-w)] lg:gap-6">
      <div className="flex min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex w-fit items-center rounded-full bg-[color:var(--lavender-200)]/70 px-3 py-1 text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--lavender-800)] uppercase">
              {problemSubjectLabel(session.subject)} &middot; Five-step
              reasoning
            </span>
            {phase !== "done" && (
              <div className="flex items-center gap-2">
                <ContinueChatButton
                  sessionId={session.id}
                  variant="subtle"
                  size="sm"
                >
                  Switch to Socratic chat
                </ContinueChatButton>
                <ModelSelect value={DEFAULT_CHAT_MODEL} direction="down" />
              </div>
            )}
          </div>
          <h1 className="text-[length:var(--text-xl)] leading-snug font-semibold tracking-[-0.02em] break-words text-[color:var(--color-ink)]">
            {session.topic}
          </h1>
        </header>

        {phase === "done" && completion ? (
          <Completion
            sessionId={session.id}
            topic={session.topic}
            summary={completion.summary}
            movesAnswered={completedCount}
            elapsedSeconds={completion.elapsedSeconds}
            pasted={pasted}
          />
        ) : (
          <div className="glass flex min-w-0 flex-col gap-5 rounded-[var(--radius-lg)] p-4 ring-1 ring-[color:var(--lavender-300)] sm:p-5">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                <span className="font-semibold">
                  Step {activeNum} of {total}
                  <span className="px-1.5 text-[color:var(--lavender-400)]">
                    &middot;
                  </span>
                  {moveLabel(pending?.kind ?? lastAnswered?.kind ?? null)}
                </span>
                {canEnd && phase === "answering" && (
                  <button
                    type="button"
                    onClick={() => void endSession()}
                    disabled={busy || revisionBusy}
                    className="rounded-md px-2 py-1 font-semibold text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--surface-2)] hover:text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                  >
                    End session
                  </button>
                )}
              </div>
              <div
                role="progressbar"
                aria-label="Session progress"
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={completedCount}
                className="h-[3px] overflow-hidden rounded-full bg-[color:var(--lavender-300)]/20"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[color:var(--mint-300)] to-[color:var(--lavender-400)] transition-all duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            <StepTracker
              activeIndex={pending ? pending.stepNum : completedCount}
              completedCount={completedCount}
            />

            {answered.length > 0 && (
              <div className="flex flex-col gap-2">
                {answered.map((m) => {
                  const open = openStep === m.stepNum;
                  return (
                    <div
                      key={m.stepNum}
                      className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenStep(open ? null : m.stepNum);
                          setRevising(false);
                        }}
                        aria-expanded={open}
                        aria-controls={`move-${m.stepNum}-details`}
                        className="flex w-full items-center gap-3 rounded-[var(--radius-md)] p-3 text-left hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[color:var(--mint-700)] text-[color:var(--color-bg)]">
                          <Check />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
                            Step {m.stepNum + 1}
                            <span className="px-1 text-[color:var(--lavender-400)]">
                              &middot;
                            </span>
                            {moveLabel(m.kind)}
                          </span>
                          {!open && (
                            <span className="truncate text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                              {m.question}
                            </span>
                          )}
                        </span>
                        <Chevron open={open} />
                      </button>
                      {open && (
                        <div
                          id={`move-${m.stepNum}-details`}
                          className="flex flex-col gap-3 border-t border-[color:var(--border-soft)] p-3"
                        >
                          <div className="flex flex-col gap-1">
                            <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--lavender-800)] uppercase">
                              Yen GPT asked
                            </span>
                            <Markdown className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                              {m.question}
                            </Markdown>
                          </div>
                          {(m.hints?.length ?? 0) > 0 && (
                            <div className="flex flex-col gap-1">
                              <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
                                Hints you asked for ({m.hints?.length})
                              </span>
                              <ul className="flex flex-col gap-1">
                                {m.hints?.map((h, i) => (
                                  <li
                                    key={i}
                                    className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]"
                                  >
                                    {h}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <div className="flex flex-col gap-1">
                            <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--mint-700)] uppercase">
                              You replied
                            </span>
                            {(phase === "answering" ||
                              (phase === "error" && unclear === "answer")) &&
                            lastAnswered?.stepNum === m.stepNum &&
                            revising ? (
                              <div className="flex flex-col gap-2 pt-1">
                                <textarea
                                  value={revisionDraft}
                                  onChange={(e) =>
                                    setRevisionDraft(e.target.value)
                                  }
                                  aria-label="Revise your response"
                                  className="min-h-[100px] w-full resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-xs)]"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                                    Saving updates Yen GPT&apos;s next question.
                                  </span>
                                  <span className="flex items-center gap-2">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={cancelRevision}
                                      disabled={revisionBusy}
                                    >
                                      Cancel
                                    </Button>
                                    <Button
                                      size="sm"
                                      onClick={() => void submitRevision()}
                                      loading={revisionBusy}
                                      disabled={
                                        revisionDraft.trim().length === 0
                                      }
                                    >
                                      Save revision
                                    </Button>
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <>
                                <p className="text-[length:var(--text-xs)] whitespace-pre-wrap text-[color:var(--color-ink)]">
                                  {m.answer}
                                </p>
                                {(phase === "answering" ||
                                  (phase === "error" &&
                                    unclear === "answer")) &&
                                  lastAnswered?.stepNum === m.stepNum && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        startRevision(m.answer ?? "")
                                      }
                                      className="self-start pt-1 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
                                    >
                                      Revise this answer
                                    </button>
                                  )}
                              </>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div aria-live="polite">
              <AnimatePresence mode="wait" initial={false}>
                {phase === "loading-move" || phase === "ending" ? (
                  <motion.div
                    key="loading"
                    exit={{ opacity: 0 }}
                    className="flex flex-col gap-2"
                    role="status"
                  >
                    <Skeleton className="h-4 w-[88%] bg-[color:var(--surface-3)]" />
                    <Skeleton className="h-4 w-[64%] bg-[color:var(--surface-3)]" />
                    <p className="pt-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                      {phase === "ending"
                        ? "Writing your reasoning record..."
                        : "Yen GPT is preparing the next step..."}
                    </p>
                  </motion.div>
                ) : phase === "error" ? (
                  <motion.div
                    key="error"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex flex-col items-start gap-3"
                    role="alert"
                  >
                    <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
                      {errorMsg ?? "That did not work."}
                      {!unclear && " Your progress is safe."}
                    </p>
                    {retryable ? (
                      <Button
                        size="sm"
                        onClick={() =>
                          setPhase(
                            completedCount >= total ? "ending" : "loading-move",
                          )
                        }
                      >
                        Try again
                      </Button>
                    ) : unclear === "topic" ? (
                      <LinkButton href="/session/new" size="sm">
                        Start a new session
                      </LinkButton>
                    ) : unclear === "answer" ? null : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => router.push("/")}
                      >
                        Back to home
                      </Button>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key={`q-${pending?.stepNum}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className="flex flex-col gap-3"
                  >
                    {pending?.interpretation && (
                      <div className="flex flex-col gap-1 border-l-2 border-[color:var(--lavender-400)] pl-3">
                        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--lavender-800)] uppercase">
                          How Yen GPT read your answer
                        </span>
                        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                          {pending.interpretation}
                        </p>
                      </div>
                    )}
                    <Markdown className="text-[length:var(--text-base)] font-medium text-[color:var(--color-ink)]">
                      {pending?.question ?? ""}
                    </Markdown>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {phase === "answering" && (pending?.hints?.length ?? 0) > 0 && (
              <ol
                aria-label="Hints for this step"
                className="flex flex-col gap-2"
              >
                {pending?.hints?.map((h, i) => (
                  <li
                    key={i}
                    className="rounded-[var(--radius-md)] border border-[color:var(--lavender-300)] bg-[color:var(--lavender-100)]/60 p-3 text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
                  >
                    <span className="mr-2 text-[length:var(--text-2xs)] font-semibold tracking-widest uppercase">
                      Hint {i + 1}
                    </span>
                    {h}
                  </li>
                ))}
              </ol>
            )}

            {phase === "answering" && (
              <>
                <textarea
                  value={draft}
                  onChange={(e) => {
                    const value = e.target.value;
                    setDraft(value);
                    if (value) localStorage.setItem(draftKey, value);
                    else localStorage.removeItem(draftKey);
                    setDraftRestored(false);
                  }}
                  onKeyDown={handleKeyDown}
                  onPaste={() => {
                    setPasted(true);
                    pastedRef.current = true;
                  }}
                  placeholder="Write your thinking here. Your own words build the path."
                  aria-label="Your response"
                  aria-describedby="answer-shortcut-hint"
                  className="min-h-[120px] w-full resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]"
                />
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <span className="flex min-w-0 flex-col gap-0.5 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                    <span id="answer-shortcut-hint">
                      Enter for a new line. Ctrl or Cmd + Enter to submit.
                    </span>
                    {draftRestored ? (
                      <span
                        role="status"
                        className="flex items-center gap-2 text-[color:var(--mint-700)]"
                      >
                        Restored your draft.
                        <button
                          type="button"
                          onClick={discardRestoredDraft}
                          className="font-semibold underline-offset-2 hover:underline"
                        >
                          Discard
                        </button>
                      </span>
                    ) : (
                      <AnimatePresence>
                        {draftSaved && (
                          <motion.span
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.2 }}
                          >
                            Draft saved
                          </motion.span>
                        )}
                      </AnimatePresence>
                    )}
                  </span>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Button
                      size="md"
                      variant="secondary"
                      className="w-full sm:w-auto"
                      onClick={() => void requestHint()}
                      loading={hintBusy}
                      disabled={
                        busy ||
                        (pending?.hints?.length ?? 0) >= MAX_HINTS_PER_STEP
                      }
                    >
                      {(pending?.hints?.length ?? 0) >= MAX_HINTS_PER_STEP
                        ? "No hints left"
                        : `Give me a hint (${pending?.hints?.length ?? 0}/${MAX_HINTS_PER_STEP})`}
                    </Button>
                    <Button
                      size="md"
                      className="w-full sm:w-auto"
                      onClick={() => void submitAnswer()}
                      loading={busy}
                      disabled={draft.trim().length === 0}
                    >
                      {pending && pending.stepNum + 1 >= total
                        ? "Submit final response"
                        : "Submit response"}
                      <Arrow />
                    </Button>
                  </div>
                </div>
                {hintError && (
                  <p
                    role="alert"
                    className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]"
                  >
                    {hintError}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="min-w-0">
        <div className="flex flex-col gap-4">
          <motion.div
            variants={fadeUp}
            initial="hidden"
            animate="visible"
            className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-4"
          >
            <div className="flex flex-col gap-0.5">
              <span className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
                Your thinking
              </span>
              <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                Grows with each response
              </span>
            </div>
            <ThinkingMap completedCount={completedCount} pasted={pasted} />
            <div className="flex items-center justify-between border-t border-[color:var(--border-soft)] pt-3 text-[length:var(--text-2xs)]">
              <span className="text-[color:var(--color-ink-subtle)]">
                {completedCount} of {total} responses
              </span>
              <span
                className={cn(
                  "flex items-center gap-1.5 font-semibold",
                  pasted
                    ? "text-[color:var(--lavender-800)]"
                    : "text-[color:var(--mint-700)]",
                )}
              >
                <span
                  className={cn(
                    "h-2 w-2 rounded-full",
                    pasted
                      ? "bg-[color:var(--lavender-600)]"
                      : "animate-pulse bg-[color:var(--mint-500)]",
                  )}
                />
                {pasted ? "Dimmed" : "Growing"}
              </span>
            </div>
          </motion.div>

          <AnimatePresence>
            {pasted && (
              <motion.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="rounded-[var(--radius-md)] border border-[color:var(--lavender-300)] bg-[color:var(--lavender-100)]/70 p-3 text-center text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]"
              >
                Pasted text dims your map. Honest, first-person reasoning is
                what this records.
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function Check() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
      <path
        d="M2.5 6.5 5 9l4.5-6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden
      className={cn(
        "shrink-0 text-[color:var(--color-ink-subtle)] transition-transform duration-200",
        open && "rotate-180",
      )}
    >
      <path
        d="M2.5 4.5 6 8l3.5-3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Arrow() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M3 7h8m0 0L7.5 3.5M11 7l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepTracker({
  activeIndex,
  completedCount,
}: {
  activeIndex: number;
  completedCount: number;
}) {
  return (
    <ol
      aria-label="The five reasoning steps"
      className="grid grid-cols-5 gap-1.5"
    >
      {STEP_LIST.map((step, i) => {
        const done = i < completedCount;
        const current = i === activeIndex && !done;
        return (
          <li
            key={step.kind}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex flex-col gap-1 rounded-[var(--radius-sm)] border px-2 py-1.5 text-[length:var(--text-2xs)] leading-tight",
              done &&
                "border-[color:var(--mint-300)] bg-[color:var(--mint-100)]/60 text-[color:var(--mint-700)]",
              current &&
                "border-[color:var(--lavender-400)] bg-[color:var(--lavender-100)]/70 font-semibold text-[color:var(--lavender-800)]",
              !done &&
                !current &&
                "border-[color:var(--border-soft)] text-[color:var(--color-ink-subtle)]",
            )}
          >
            <span className="tabular-nums">{step.number}</span>
            <span className="hidden sm:block">{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
