"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Skeleton } from "@/components/ui/skeleton";
import {
  accuracyBand,
  FACETS,
  isFacetKey,
  scoreCoverage,
  type ReadingScores,
} from "@/lib/reading";
import { cn } from "@/lib/utils";

export type CoverageEntryItem = {
  facet: string;
  mode: "comprehension" | "judgment";
  turns: number;
  done: boolean;
  verdict?: string | null;
  position?: string | null;
  basis?: string | null;
  pressure?: string | null;
};

export type StudentCoverageItem = {
  sessionId: string;
  // Grouped by user, not name: names are not unique.
  userId: string;
  studentName: string;
  status: string;
  pasted: boolean;
  startedAt: string;
  entries: CoverageEntryItem[];
};

type TurnDetail = {
  turnNum: number;
  move: string;
  prompt: string;
  answer: string | null;
  interpretation: string | null;
  gap: string | null;
  verdict: string | null;
  citedPages: number[];
};

type QuestionDetail = {
  questionId: string;
  facet: string;
  mode: "comprehension" | "judgment";
  question: string;
  turns: TurnDetail[];
  verdict: string | null;
  gap: string | null;
  position: string | null;
  basis: string | null;
  pressure: string | null;
};

const VERDICT_TONE: Record<string, string> = {
  accurate: "bg-[color:var(--mint-100)] text-[color:var(--mint-700)]",
  partial: "bg-[color:var(--surface-2)] text-[color:var(--color-ink-muted)]",
  misread: "bg-[color:var(--lavender-100)] text-[color:var(--lavender-800)]",
};

const PRESSURE_LABEL: Record<string, string> = {
  revised: "changed their mind, with a reason",
  defended: "held it and answered the objection",
  repeated: "restated it without engaging",
  "first-pass": "not pressed yet",
};

const BASIS_LABEL: Record<string, string> = {
  textual: "grounded in the text",
  "prior-belief": "prior belief, not the text",
  value: "a value judgment",
  unclear: "no clear basis",
};

function groupByStudent(students: StudentCoverageItem[]): StudentGroupData[] {
  const byUser = new Map<string, StudentCoverageItem[]>();
  for (const s of students) {
    const list = byUser.get(s.userId);
    if (list) list.push(s);
    else byUser.set(s.userId, [s]);
  }
  return [...byUser.values()].map((attempts) => {
    const sorted = [...attempts].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
    // A half-started re-read must not overwrite a completed record.
    const primary = sorted.find((a) => a.status === "completed") ?? sorted[0];
    return {
      userId: primary.userId,
      studentName: primary.studentName,
      pasted: sorted.some((a) => a.pasted),
      attempts: sorted,
      primary,
    };
  });
}

type StudentGroupData = {
  userId: string;
  studentName: string;
  pasted: boolean;
  attempts: StudentCoverageItem[];
  primary: StudentCoverageItem;
};

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Fixed UTC, not toLocaleDateString: this renders on the server too and a
// locale-dependent string would not survive hydration.
function attemptDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export type ReadingSummary = {
  students: number;
  averageAccuracy: number | null;
  misreadings: number;
  flagged: number;
};

export function summariseReading(
  students: StudentCoverageItem[],
): ReadingSummary {
  const groups = groupByStudent(students);
  const accuracies: number[] = [];
  let misreadings = 0;
  let flagged = 0;
  for (const g of groups) {
    const s = scoreCoverage(g.primary.entries);
    if (s.accuracy !== null) accuracies.push(s.accuracy);
    misreadings += s.misread;
    if (g.pasted) flagged += 1;
  }
  return {
    students: groups.length,
    averageAccuracy:
      accuracies.length === 0
        ? null
        : Math.round(accuracies.reduce((a, b) => a + b, 0) / accuracies.length),
    misreadings,
    flagged,
  };
}

const pillClass =
  "rounded-full px-2.5 py-1 text-[length:var(--text-2xs)] transition-colors";

const pillOn =
  "bg-[color:var(--color-ink)] font-semibold text-[color:var(--color-bg)]";

const pillOff =
  "bg-[color:var(--surface-1)] text-[color:var(--color-ink-muted)] hover:bg-[color:var(--surface-1)] hover:text-[color:var(--color-ink)]";

type SortKey = "recent" | "concern" | "name" | "accuracy";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "Most recent" },
  { key: "concern", label: "Needs attention" },
  { key: "name", label: "Name (A to Z)" },
  { key: "accuracy", label: "Lowest accuracy" },
];

function isSortKey(v: string): v is SortKey {
  return SORTS.some((s) => s.key === v);
}

type Concern = {
  score: number;
  signals: string[];
};

function concernOf(group: StudentGroupData): Concern {
  const s = scoreCoverage(group.primary.entries);
  const signals: string[] = [];
  let score = 0;

  if (s.misread > 0) {
    signals.push(`${s.misread} misread`);
    score += s.misread * 3;
  }
  if (s.unmoved > 0) {
    signals.push(`${s.unmoved} unmoved`);
    score += s.unmoved * 2;
  }
  // Ranks near a misreading: the clearest sign the reading did not happen.
  if (s.unanswered > 0) {
    signals.push(`${s.unanswered} unanswered`);
    score += s.unanswered * 2.5;
  }
  if (group.pasted) {
    signals.push("pasted from elsewhere");
    score += 4;
  }
  if (group.primary.status !== "completed") {
    signals.push(
      group.primary.status === "abandoned" ? "abandoned" : "unfinished",
    );
    score += 2;
  }
  if (s.accuracy !== null && s.accuracy < 65) {
    score += (65 - s.accuracy) / 10;
  }

  return { score, signals };
}

function sortGroups(
  groups: StudentGroupData[],
  sort: SortKey,
): StudentGroupData[] {
  if (sort === "recent") return groups;
  const out = [...groups];
  if (sort === "name") {
    out.sort((a, b) => a.studentName.localeCompare(b.studentName));
  } else if (sort === "concern") {
    out.sort((a, b) => concernOf(b).score - concernOf(a).score);
  } else {
    out.sort((a, b) => {
      // Nothing answered yet sorts last: an empty attempt is not evidence that
      // the reading was hard.
      const av = scoreCoverage(a.primary.entries).accuracy ?? 101;
      const bv = scoreCoverage(b.primary.entries).accuracy ?? 101;
      return av - bv;
    });
  }
  return out;
}

export function CoveragePanel({
  courseId,
  students,
}: {
  courseId: string;
  students: StudentCoverageItem[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>("recent");
  const [filter, setFilter] = useState("");
  const sortKey = `qualia-coverage-sort-${courseId}`;

  // After hydration, like the draft restore in session-view: the server has no
  // localStorage and a disagreeing first render is a hydration mismatch.
  useEffect(() => {
    const t = setTimeout(() => {
      const saved = localStorage.getItem(sortKey);
      if (saved && isSortKey(saved)) setSort(saved);
    }, 0);
    return () => clearTimeout(t);
  }, [sortKey]);

  const groups = useMemo(() => groupByStudent(students), [students]);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const matched =
      q.length === 0
        ? groups
        : groups.filter((g) => g.studentName.toLowerCase().includes(q));
    return sortGroups(matched, sort);
  }, [groups, filter, sort]);

  function pickSort(key: SortKey) {
    setSort(key);
    localStorage.setItem(sortKey, key);
  }

  if (students.length === 0) {
    return (
      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        No one has opened this text yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
          Students ({groups.length})
        </span>
        <input
          type="search"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a student"
          aria-label="Filter students by name"
          className="w-full min-w-0 rounded-full border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-3 py-1.5 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none sm:w-48 sm:py-1 sm:text-[length:var(--text-2xs)]"
        />
      </div>

      {/* Scrolls rather than wrapping onto two ragged lines on a narrow screen. */}
      <div
        role="group"
        aria-label="Sort students"
        className="hide-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
      >
        {SORTS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => pickSort(s.key)}
            aria-pressed={sort === s.key}
            className={cn(
              pillClass,
              "shrink-0",
              sort === s.key ? pillOn : pillOff,
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      {shown.length === 0 && (
        <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          No student here matches that name.
        </p>
      )}

      {shown.map((g) => (
        <StudentGroup
          key={g.userId}
          group={g}
          open={open === g.userId}
          onToggle={() => setOpen(open === g.userId ? null : g.userId)}
        />
      ))}
    </div>
  );
}

function StudentGroup({
  group,
  open,
  onToggle,
}: {
  group: StudentGroupData;
  open: boolean;
  onToggle: () => void;
}) {
  // Cached per student: the body unmounts on collapse but this does not, so
  // reopening does not refetch.
  const [details, setDetails] = useState<Record<string, QuestionDetail[]>>({});
  const [loading, setLoading] = useState<string | null>(null);
  const [shown, setShown] = useState(group.primary.sessionId);

  const attempt =
    group.attempts.find((a) => a.sessionId === shown) ?? group.primary;
  const scores = scoreCoverage(attempt.entries);
  const detail = details[attempt.sessionId];

  async function load(sessionId: string) {
    if (details[sessionId] !== undefined || loading === sessionId) return;
    setLoading(sessionId);
    try {
      const res = await fetch(`/api/reading/${sessionId}/detail`);
      if (!res.ok) throw new Error("detail");
      const data = (await res.json()) as { questions: QuestionDetail[] };
      setDetails((d) => ({ ...d, [sessionId]: data.questions }));
    } catch {
      toast.error("Could not open that attempt.");
    } finally {
      setLoading(null);
    }
  }

  function toggle() {
    onToggle();
    if (!open) void load(shown);
  }

  function show(sessionId: string) {
    setShown(sessionId);
    void load(sessionId);
  }

  return (
    <div className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] transition-colors hover:bg-[color:var(--surface-1)]">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-3 text-left"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
              {group.studentName}
            </span>
            {group.attempts.length > 1 && (
              <span className="shrink-0 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                {group.attempts.length} attempts
              </span>
            )}
          </span>
          <ScoreLine scores={scoreCoverage(group.primary.entries)} />
          <ConcernLine group={group} />
        </span>
        <span className="shrink-0 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          {open ? "Hide" : "Open"}
        </span>
      </button>

      {open && (
        <div className="flex flex-col gap-4 border-t border-[color:var(--border-soft)] p-3">
          {group.attempts.length > 1 && (
            <div
              role="group"
              aria-label="Attempts"
              className="hide-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
            >
              {group.attempts.map((a, i) => (
                <button
                  key={a.sessionId}
                  type="button"
                  onClick={() => show(a.sessionId)}
                  aria-pressed={a.sessionId === attempt.sessionId}
                  className={cn(
                    pillClass,
                    "shrink-0 whitespace-nowrap",
                    a.sessionId === attempt.sessionId ? pillOn : pillOff,
                  )}
                >
                  Attempt {group.attempts.length - i}
                  <span className="pl-1.5 opacity-70">
                    {attemptDate(a.startedAt)}
                  </span>
                  {a.sessionId === group.primary.sessionId && (
                    <span className="pl-1.5 opacity-70">summarised</span>
                  )}
                </button>
              ))}
            </div>
          )}
          <ScoreSummary scores={scores} />
          {loading === attempt.sessionId && (
            <Skeleton className="h-24 w-full bg-[color:var(--surface-2)]" />
          )}
          {detail !== undefined && detail.length === 0 && (
            <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              Started but has not answered anything yet.
            </p>
          )}
          {detail?.map((q) => (
            <QuestionBlock key={q.questionId} q={q} />
          ))}
        </div>
      )}
    </div>
  );
}

function ScoreLine({ scores }: { scores: ReadingScores }) {
  return (
    <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
      {scores.accuracy !== null && (
        <>
          <span className="font-semibold text-[color:var(--color-ink-muted)]">
            {scores.accuracy}% accurate
          </span>
          <span aria-hidden="true" className="px-1">
            &middot;
          </span>
        </>
      )}
      {/* "Answered", not "covered": a question is closed when its follow-ups
          run out, whether or not the student ever answered it. */}
      {scores.comprehensionTotal + scores.judgmentTotal - scores.unanswered} of{" "}
      {scores.comprehensionTotal + scores.judgmentTotal} answered
    </span>
  );
}

function ConcernLine({ group }: { group: StudentGroupData }) {
  const { signals } = concernOf(group);
  if (signals.length === 0) return null;
  return (
    <span
      title={
        group.pasted
          ? "At least one answer was pasted in and contained nothing quoted from this document, so the wording came from somewhere else. Quoting the text is not flagged."
          : undefined
      }
      className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]"
    >
      {signals.join(" · ")}
    </span>
  );
}

function ScoreSummary({ scores }: { scores: ReadingScores }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-[color:var(--surface-2)] p-3">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
          Reading accuracy
        </span>
        <span className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
          {scores.accuracy === null ? "-" : `${scores.accuracy}%`}
        </span>
        <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
          {accuracyBand(scores.accuracy)}
        </span>
        <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          {scores.accurate} accurate, {scores.partial} partial, {scores.misread}{" "}
          misread
          {scores.unanswered > 0 && `, ${scores.unanswered} never answered`}
        </span>
      </div>

      <div className="flex flex-col gap-1 rounded-[var(--radius-md)] bg-[color:var(--surface-2)] p-3">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
          How they argued
        </span>
        <span className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
          {scores.judgmentTotal === 0
            ? "-"
            : `${scores.engaged}/${scores.judgmentTotal}`}
        </span>
        <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
          engaged the objection
        </span>
        <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          {scores.grounded} grounded in the text
          {scores.unmoved > 0 && `, ${scores.unmoved} restated unchanged`}
        </span>
      </div>

      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] sm:col-span-2">
        Only reading accuracy is scored. Questions with no right answer are
        reported by how the position was argued, never by which position it was.
      </p>
    </div>
  );
}

function QuestionBlock({ q }: { q: QuestionDetail }) {
  const label = isFacetKey(q.facet) ? FACETS[q.facet].label : q.facet;
  const answers = q.turns.filter((t) => t.answer !== null);

  return (
    <div className="flex flex-col gap-2 border-l-2 border-[color:var(--border-soft)] pl-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink)]">
          {label}
        </span>
        {q.mode === "comprehension" && q.verdict && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[length:var(--text-2xs)] font-semibold",
              VERDICT_TONE[q.verdict] ??
                "bg-[color:var(--surface-2)] text-[color:var(--color-ink-muted)]",
            )}
          >
            {q.verdict}
          </span>
        )}
        {answers.length > 1 && (
          <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
            {answers.length} attempts
          </span>
        )}
      </div>

      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)] italic">
        {q.question}
      </p>

      {answers.map((t, i) => (
        <div key={t.turnNum} className="flex flex-col gap-1">
          {answers.length > 1 && (
            <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
              Attempt {i + 1}
            </span>
          )}
          <p className="rounded-[var(--radius-sm)] bg-[color:var(--surface-1)] p-2 text-[length:var(--text-2xs)] whitespace-pre-wrap text-[color:var(--color-ink)]">
            {t.answer}
          </p>
        </div>
      ))}

      {q.gap && (
        <p className="rounded-[var(--radius-sm)] bg-[color:var(--lavender-100)]/60 p-2 text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]">
          <span className="font-semibold">Could improve: </span>
          {q.gap}
        </p>
      )}

      {q.mode === "judgment" && (
        <div className="flex flex-col gap-0.5">
          {q.position && (
            <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink)]">
              <span className="font-semibold">Position: </span>
              {q.position}
            </span>
          )}
          <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
            {q.basis ? (BASIS_LABEL[q.basis] ?? q.basis) : "basis unclear"}
            {q.pressure ? ` · ${PRESSURE_LABEL[q.pressure] ?? q.pressure}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
