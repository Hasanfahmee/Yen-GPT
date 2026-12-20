"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";

import { Markdown } from "@/components/render/markdown";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { PdfViewerHandle } from "@/components/reading/pdf-viewer";
import { FACETS, isFacetKey } from "@/lib/reading";
import { cn } from "@/lib/utils";

import { startAgainAction } from "./actions";

// pdf.js touches window at import time, so it must never render on the server.
const PdfViewer = dynamic(
  () => import("@/components/reading/pdf-viewer").then((m) => m.PdfViewer),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center p-6">
        <Skeleton className="h-full w-full bg-[color:var(--surface-2)]" />
      </div>
    ),
  },
);

export type ReadingTurnItem = {
  turnNum: number;
  move: string;
  prompt: string;
  answer: string | null;
  interpretation: string | null;
  closing?: string | null;
  citedPages: number[];
  facetLabel: string;
  mode: "comprehension" | "judgment";
};

export type ReadingReport = {
  understood: string[];
  misread: string[];
  positions: { on: string; stance: string; held: string }[];
  openings: string[];
};

export type ReadingInitial = {
  courseId: string;
  materialId: string;
  sessionId: string;
  fileName: string;
  status: "active" | "completed";
  reviewMode?: boolean;
  documentAvailable?: boolean;
  report: ReadingReport | null;
  elapsedSeconds: number;
  totalQuestions: number;
  answered: number;
  started: number;
  turns: ReadingTurnItem[];
};

type Phase = "answering" | "thinking" | "ending" | "done" | "error";

function hasContent(r: ReadingReport | null): boolean {
  return (
    r !== null &&
    (r.understood.length > 0 ||
      r.misread.length > 0 ||
      r.positions.length > 0 ||
      r.openings.length > 0)
  );
}

export function ReadingView({ initial }: { initial: ReadingInitial }) {
  const router = useRouter();
  const viewerRef = useRef<PdfViewerHandle>(null);
  const tutorScrollRef = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const pastedRef = useRef(false);

  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState(false);
  const [fileAttempt, setFileAttempt] = useState(0);
  const [turns, setTurns] = useState<ReadingTurnItem[]>(initial.turns);
  const [draft, setDraft] = useState("");
  const [answered, setAnswered] = useState(initial.answered);
  const [started, setStarted] = useState(Math.max(1, initial.started));
  // A finished session whose record came out blank had its generation fail.
  // Treat it as unwritten so opening the review rebuilds it, rather than
  // showing an empty card forever.
  const storedReport = initial.reviewMode
    ? (initial.report ?? {
        understood: [],
        misread: [],
        positions: [],
        openings: [],
      })
    : hasContent(initial.report)
      ? initial.report
      : null;
  const [phase, setPhase] = useState<Phase>(
    initial.status !== "completed"
      ? initial.turns.some((t) => t.answer === null)
        ? "answering"
        : "ending"
      : storedReport
        ? "done"
        : "ending",
  );
  const [report, setReport] = useState<ReadingReport | null>(storedReport);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedAt, setFailedAt] = useState<"answer" | "end" | "sync" | null>(
    null,
  );
  const [mobileTab, setMobileTab] = useState<"text" | "tutor">("tutor");
  const [targetPage, setTargetPage] = useState<number | null>(null);

  const pending = turns.find((t) => t.answer === null) ?? null;
  const draftKey = `qualia-reading-${initial.sessionId}-${pending?.turnNum ?? "x"}`;

  useEffect(() => {
    const panel = tutorScrollRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [turns.length]);

  useEffect(() => {
    if (initial.documentAvailable === false) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/course/${initial.courseId}/material/${initial.materialId}/file`,
        );
        if (!res.ok) throw new Error("file");
        const data = (await res.json()) as { url: string };
        if (typeof data.url !== "string" || data.url.length === 0) {
          throw new Error("file");
        }
        if (!cancelled) setFileUrl(data.url);
      } catch {
        if (!cancelled) setFileError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    initial.courseId,
    initial.materialId,
    initial.documentAvailable,
    fileAttempt,
  ]);

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => {
      const saved = localStorage.getItem(draftKey);
      if (saved) setDraft((d) => (d.length === 0 ? saved : d));
    }, 0);
    return () => clearTimeout(t);
  }, [draftKey, pending]);

  const submit = useCallback(async () => {
    if (!pending || draft.trim().length === 0 || inFlight.current) return;
    inFlight.current = true;
    setPhase("thinking");
    setErrorMsg(null);
    setFailedAt(null);
    const answer = draft;
    try {
      const res = await fetch(`/api/reading/${initial.sessionId}/turn`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turnNum: pending.turnNum,
          answer,
          pasted: pastedRef.current,
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        if (
          (res.status === 409 || res.status === 400) &&
          ["turn_changed", "no_question", "session_done"].includes(
            data?.error?.code ?? "",
          )
        ) {
          setErrorMsg(
            "This reading has moved on. Refresh to see your saved progress.",
          );
          setFailedAt("sync");
          setPhase("error");
          return;
        }
        throw new Error(data?.error?.message ?? "That did not go through.");
      }
      const data = (await res.json()) as {
        interpretation: string | null;
        closing: string | null;
        citedPages: number[];
        next: {
          turnNum: number;
          prompt: string;
          facet: string;
          move: string;
        } | null;
        finished: boolean;
        progress: { answered: number; total: number; started: number };
      };

      localStorage.removeItem(draftKey);
      setAnswered(data.progress.answered);
      if (data.progress.started) setStarted(data.progress.started);
      setTurns((prev) => {
        const updated = prev.map((t) =>
          t.turnNum === pending.turnNum
            ? {
                ...t,
                answer,
                interpretation: data.interpretation,
                closing: data.closing,
                citedPages: data.citedPages,
              }
            : t,
        );
        if (data.next) {
          updated.push({
            turnNum: data.next.turnNum,
            move: data.next.move,
            prompt: data.next.prompt,
            answer: null,
            interpretation: null,
            citedPages: [],
            facetLabel: isFacetKey(data.next.facet)
              ? FACETS[data.next.facet].label
              : "Question",
            mode: isFacetKey(data.next.facet)
              ? FACETS[data.next.facet].mode
              : "comprehension",
          });
        }
        return updated;
      });
      setDraft("");
      if (data.finished) setPhase("ending");
      else setPhase("answering");
    } catch (err) {
      setErrorMsg(
        err instanceof DOMException && err.name === "TimeoutError"
          ? "That took too long. Your answer is still here, try again."
          : err instanceof Error
            ? err.message
            : "Something went wrong.",
      );
      setFailedAt("answer");
      setPhase("error");
    } finally {
      inFlight.current = false;
    }
  }, [draft, draftKey, initial.sessionId, pending]);

  const end = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPhase("ending");
    setFailedAt(null);
    let failureMessage = "Could not write your record. Your answers are safe.";
    try {
      const res = await fetch(`/api/reading/${initial.sessionId}/end`, {
        method: "POST",
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        failureMessage = data?.error?.message ?? failureMessage;
        throw new Error("end");
      }
      const data = (await res.json()) as { report: ReadingReport };
      setReport(data.report);
      setPhase("done");
    } catch {
      setErrorMsg(failureMessage);
      setFailedAt("end");
      setPhase("error");
    } finally {
      inFlight.current = false;
    }
  }, [initial.sessionId]);

  useEffect(() => {
    if (initial.reviewMode || phase !== "ending" || report !== null) return;
    const t = setTimeout(() => void end(), 0);
    return () => clearTimeout(t);
  }, [phase, report, end, initial.reviewMode]);

  function jumpTo(page: number) {
    setMobileTab("text");
    setTargetPage(page);
    viewerRef.current?.goToPage(page);
  }

  const completedTurns = turns.filter((turn) => turn.answer !== null);
  const progress =
    initial.totalQuestions > 0
      ? Math.min(100, (answered / initial.totalQuestions) * 100)
      : 0;

  const historyTurns =
    phase === "done" ? completedTurns : completedTurns.slice(0, -1);
  const latestResponse = phase !== "done" ? completedTurns.at(-1) : undefined;
  const history = historyTurns.length > 0 && (
    <details className="group rounded-2xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]">
      <summary className="cursor-pointer px-4 py-3 text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink-muted)]">
        Your conversation · {historyTurns.length}{" "}
        {historyTurns.length === 1 ? "response" : "responses"}
      </summary>
      <div className="flex flex-col gap-4 border-t border-[color:var(--border-soft)] p-3">
        {historyTurns.map((turn) => (
          <TurnBlock key={turn.turnNum} turn={turn} onJump={jumpTo} />
        ))}
      </div>
    </details>
  );

  const tutorPanel = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
          {phase === "done"
            ? `Completed reading · ${answered} recorded`
            : `Question ${Math.min(started, initial.totalQuestions)} of ${initial.totalQuestions}${answered > 0 ? ` · ${answered} done` : ""}`}
        </span>
        {phase === "answering" && answered > 0 && (
          <button
            type="button"
            onClick={() => void end()}
            className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
          >
            Finish reading
          </button>
        )}
      </div>

      <div
        ref={tutorScrollRef}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 sm:px-5"
      >
        {phase === "done" && report ? (
          <>
            <ReportCard
              courseId={initial.courseId}
              materialId={initial.materialId}
              report={report}
              canRestart={initial.documentAvailable !== false}
            />
            {history}
          </>
        ) : (
          <>
            {history}
            {latestResponse && (
              <TurnBlock
                key={latestResponse.turnNum}
                turn={latestResponse}
                onJump={jumpTo}
              />
            )}
            {pending && (
              <TurnBlock key={pending.turnNum} turn={pending} onJump={jumpTo} />
            )}

            {phase === "thinking" && (
              <div
                role="status"
                aria-label="Thinking about your answer"
                className="flex flex-col gap-2"
              >
                <Skeleton className="h-4 w-[80%] bg-[color:var(--surface-2)]" />
                <Skeleton className="h-4 w-[55%] bg-[color:var(--surface-2)]" />
              </div>
            )}

            {phase === "ending" && (
              <p
                role="status"
                className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]"
              >
                Writing your record...
              </p>
            )}

            {phase === "error" && (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                  {errorMsg}
                </p>
                <Button
                  size="sm"
                  onClick={() => {
                    if (failedAt === "sync") router.refresh();
                    else if (failedAt === "end") void end();
                    else setPhase("answering");
                  }}
                >
                  {failedAt === "sync" ? "Refresh reading" : "Try again"}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {phase !== "done" &&
        phase !== "ending" &&
        failedAt !== "end" &&
        failedAt !== "sync" &&
        pending && (
          <div className="flex shrink-0 flex-col gap-3 border-t border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-4 sm:p-5">
            <div className="flex items-baseline justify-between gap-3">
              <label
                htmlFor="reading-answer"
                className="text-[length:var(--text-sm)] font-semibold"
              >
                Your response
              </label>
              <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                In your own words
              </span>
            </div>
            <textarea
              id="reading-answer"
              aria-describedby="reading-answer-hint"
              value={draft}
              onChange={(e) => {
                const value = e.target.value;
                setDraft(value);
                if (value) localStorage.setItem(draftKey, value);
                else localStorage.removeItem(draftKey);
              }}
              onPaste={() => {
                pastedRef.current = true;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void submit();
                }
              }}
              placeholder="What do you notice in the text?"
              aria-label="Your answer"
              disabled={phase === "thinking"}
              className="max-h-[30vh] min-h-[120px] w-full resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none disabled:opacity-60 md:text-[length:var(--text-sm)]"
            />
            <p
              id="reading-answer-hint"
              className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
            >
              Point to a passage or page that supports your answer.
            </p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                ⌘ / Ctrl + Enter
              </span>
              <Button
                size="sm"
                onClick={() => void submit()}
                loading={phase === "thinking"}
                disabled={draft.trim().length === 0}
              >
                Send answer →
              </Button>
            </div>
          </div>
        )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={`/courses/${initial.courseId}/read`}
            className="shrink-0 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] underline-offset-4 hover:underline"
          >
            &larr; Readings
          </Link>
          <span aria-hidden="true" className="text-[color:var(--border-soft)]">
            /
          </span>
          <h1
            className="min-w-0 truncate text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]"
            title={initial.fileName}
          >
            {initial.fileName.replace(/\.pdf$/i, "")}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[length:var(--text-2xs)] whitespace-nowrap text-[color:var(--color-ink-subtle)]">
            {phase === "done"
              ? "Reading complete"
              : `${answered} of ${initial.totalQuestions} questions covered`}
          </span>
          <div
            role="progressbar"
            aria-label="Reading progress"
            aria-valuenow={phase === "done" ? 100 : Math.round(progress)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-1.5 w-20 overflow-hidden rounded-full bg-[color:var(--surface-2)] sm:w-28"
          >
            <div
              className="h-full rounded-full bg-[color:var(--mint-500)] transition-[width] duration-500"
              style={{ width: `${phase === "done" ? 100 : progress}%` }}
            />
          </div>
        </div>
      </header>
      <div
        role="group"
        aria-label="Reading view"
        className="mx-4 mb-3 flex shrink-0 items-center gap-1 rounded-xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-1 lg:hidden"
      >
        {(["text", "tutor"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setMobileTab(t)}
            aria-pressed={mobileTab === t}
            className={cn(
              "min-h-10 flex-1 rounded-lg px-3 py-2 text-[length:var(--text-xs)] font-semibold",
              mobileTab === t
                ? "bg-[color:var(--button-bg)] text-[color:var(--button-ink)]"
                : "text-[color:var(--color-ink-subtle)]",
            )}
          >
            {t === "text" ? "Document" : "Questions"}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 gap-4 px-3 pb-3 sm:px-5 sm:pb-5 lg:grid-cols-[minmax(0,1fr)_minmax(360px,38%)]">
        <div
          className={cn(
            "min-h-0 overflow-hidden rounded-2xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]",
            mobileTab === "text" ? "flex" : "hidden",
            "lg:flex",
          )}
        >
          {initial.documentAvailable === false ? (
            <div className="flex w-full flex-col items-center justify-center gap-2 p-8 text-center">
              <p className="font-semibold">Document unavailable</p>
              <p className="max-w-sm text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
                This text is no longer available for Reading. Your completed
                record is preserved here.
              </p>
            </div>
          ) : fileUrl ? (
            <PdfViewer
              ref={viewerRef}
              url={fileUrl}
              fileName={initial.fileName}
              targetPage={targetPage}
              onRetry={() => {
                setFileUrl(null);
                setFileAttempt((n) => n + 1);
              }}
              className="w-full"
            />
          ) : fileError ? (
            <div
              role="alert"
              className="flex w-full flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
                Could not open the document.
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setFileError(false);
                  setFileAttempt((n) => n + 1);
                }}
              >
                Try again
              </Button>
            </div>
          ) : (
            <div className="flex w-full items-center justify-center p-6">
              <Skeleton className="h-full w-full bg-[color:var(--surface-2)]" />
            </div>
          )}
        </div>

        <div
          className={cn(
            "min-h-0 overflow-hidden rounded-2xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]",
            mobileTab === "tutor" ? "flex flex-col" : "hidden",
            "lg:flex lg:flex-col",
          )}
        >
          {tutorPanel}
        </div>
      </div>
    </div>
  );
}

function TurnBlock({
  turn,
  onJump,
}: {
  turn: ReadingTurnItem;
  onJump: (page: number) => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={cn(
        "flex flex-col gap-4 rounded-2xl p-4 sm:p-5",
        turn.answer === null
          ? "border border-t-[3px] border-[color:var(--border-soft)] border-t-[color:var(--lavender-400)] bg-[color:var(--surface-strong)] shadow-sm"
          : "border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--lavender-800)] uppercase">
          {turn.facetLabel}
        </span>
        {turn.mode === "judgment" && turn.move === "open" && (
          <span className="rounded-full bg-[color:var(--lavender-100)] px-2 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]">
            Your view
          </span>
        )}
      </div>

      <Markdown
        className={cn(
          "text-[color:var(--color-ink)]",
          turn.answer === null
            ? "text-[18px] leading-relaxed font-medium sm:text-[20px]"
            : "text-[length:var(--text-sm)]",
        )}
      >
        {turn.prompt}
      </Markdown>

      {turn.citedPages.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {turn.citedPages.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onJump(p)}
              className="rounded-full bg-[color:var(--surface-2)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--lavender-100)] hover:text-[color:var(--lavender-800)]"
            >
              Page {p}
            </button>
          ))}
        </div>
      )}

      {turn.answer !== null && (
        <div className="rounded-[var(--radius-md)] bg-[color:var(--surface-2)] p-2.5">
          <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--mint-700)] uppercase">
            Your response
          </span>
          <p className="text-[length:var(--text-xs)] whitespace-pre-wrap text-[color:var(--color-ink)]">
            {turn.answer}
          </p>
        </div>
      )}

      {turn.interpretation && (
        <div className="border-l-2 border-[color:var(--lavender-400)] pl-3">
          <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
            {turn.interpretation}
          </p>
        </div>
      )}

      {turn.closing && (
        <p className="border-l-2 border-[color:var(--mint-500)] pl-3 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
          {turn.closing}
        </p>
      )}
    </motion.div>
  );
}

const HELD_LABEL: Record<string, string> = {
  revised: "you changed your mind, and said why",
  defended: "you held it and answered the objection",
  repeated: "you restated it without taking on the objection",
  unpressed: "not pressed",
};

function ReportCard({
  courseId,
  materialId,
  report,
  canRestart,
}: {
  canRestart: boolean;
  courseId: string;
  materialId: string;
  report: ReadingReport;
}) {
  const [restarting, setRestarting] = useState(false);
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col gap-5 rounded-2xl border border-[color:var(--border-soft)] bg-[color:var(--surface-strong)] p-5"
      >
        <p className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--mint-700)] uppercase">
          Reading complete
        </p>
        <h2 className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
          What you worked out
        </h2>

        {report.understood.length === 0 &&
          report.misread.length === 0 &&
          report.positions.length === 0 &&
          report.openings.length === 0 && (
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              There was not enough here to write a record from. Open the text
              again and work through a few questions, and this will fill in.
            </p>
          )}

        {report.understood.length > 0 && (
          <Section title="You established">
            {report.understood.map((u, i) => (
              <li key={i}>{u}</li>
            ))}
          </Section>
        )}

        {report.misread.length > 0 && (
          <Section title="Worth re-reading">
            {report.misread.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </Section>
        )}

        {report.positions.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
              Where you took a position
            </span>
            {report.positions.map((p, i) => (
              <div
                key={i}
                className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-[color:var(--surface-2)] p-3"
              >
                <span className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]">
                  {p.on}
                </span>
                <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink)]">
                  {p.stance}
                </span>
                <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                  {HELD_LABEL[p.held] ?? p.held}
                </span>
              </div>
            ))}
          </div>
        )}

        {report.openings.length > 0 && (
          <Section title="Go back to">
            {report.openings.map((o, i) => (
              <li key={i}>{o}</li>
            ))}
          </Section>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-[color:var(--border-soft)] pt-4">
          <Link
            href={`/courses/${courseId}/read`}
            className="text-[length:var(--text-xs)] font-semibold text-[color:var(--lavender-800)] underline-offset-2 hover:underline"
          >
            Back to the reading list
          </Link>
          {canRestart && (
            <Button
              size="sm"
              variant="secondary"
              loading={restarting}
              onClick={() => {
                setRestarting(true);
                void startAgainAction(courseId, materialId)
                  .then((r) => {
                    if (r?.error) {
                      toast.error(r.error);
                      setRestarting(false);
                    }
                  })
                  .catch(() => {
                    toast.error(
                      "Could not start a new reading. Please try again.",
                    );
                    setRestarting(false);
                  });
              }}
              className="ml-auto"
            >
              Read it again
            </Button>
          )}
        </div>
        <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          Reading it again starts a fresh attempt. This record stays in your
          portfolio.
        </p>
      </motion.div>
    </AnimatePresence>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
        {title}
      </span>
      <ul className="flex list-disc flex-col gap-1 pl-4 text-[length:var(--text-xs)] text-[color:var(--color-ink)]">
        {children}
      </ul>
    </div>
  );
}
