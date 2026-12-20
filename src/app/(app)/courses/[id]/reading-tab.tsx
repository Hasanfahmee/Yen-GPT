"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  FACETS,
  facetsFor,
  isFacetKey,
  QUESTION_COUNT_OPTIONS,
  selectFacetsForCount,
  type Genre,
} from "@/lib/reading";
import type { CourseReading } from "@/lib/server/courses";
import { cn } from "@/lib/utils";

import {
  CoveragePanel,
  summariseReading,
  type StudentCoverageItem,
} from "./coverage-panel";
import {
  addReadingQuestionAction,
  deleteReadingQuestionAction,
  updateReadingAction,
  updateReadingQuestionAction,
} from "./actions";

export type ReadingQuestionItem = {
  id: string;
  facet: string;
  mode: "comprehension" | "judgment";
  tier: "basic" | "advanced";
  ordinal: number;
  prompt: string;
  origin: "generated" | "instructor";
  enabled: boolean;
  hasAnchors: boolean;
};

export type ReadingMaterialItem = {
  id: string;
  fileName: string;
  status: string;
  genre: Genre | null;
  tradition: string | null;
  questions: ReadingQuestionItem[];
  students: StudentCoverageItem[];
};

const sectionClass =
  "glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]";

const labelClass =
  "font-medium text-[color:var(--color-ink)] text-[length:var(--text-xs)]";

const hintClass =
  "text-[color:var(--color-ink-subtle)] text-[length:var(--text-2xs)]";

const fieldClass =
  "w-full rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-xs)]";

type Phase = string | null;

export function ReadingTab({
  courseId,
  initial,
  materials,
  preparingCount,
  failedCount,
  onOpenMaterials,
}: {
  courseId: string;
  initial: CourseReading;
  materials: ReadingMaterialItem[];
  preparingCount: number;
  failedCount: number;
  onOpenMaterials: () => void;
}) {
  const router = useRouter();
  const [config, setConfig] = useState<CourseReading>(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // One reading open at a time, like the accordion in session-view.
  const [openReading, setOpenReading] = useState<string | null>(null);

  function patch(next: Partial<CourseReading>) {
    setConfig((c) => ({ ...c, ...next }));
    setSaved(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaved(false);
    try {
      const result = await updateReadingAction(courseId, config);
      if (result.ok) {
        setSaved(true);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not save reading settings. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={save} className={sectionClass}>
        <div className="flex flex-col gap-1">
          <h2 className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]">
            Reading mode
          </h2>
          <p className={hintClass}>
            Students open a document beside a tutor that has read it, and work
            through questions written for that specific text. Add texts under
            Materials with &quot;Add a reading&quot;. Reference material stays
            with course chat and never appears here.
          </p>
        </div>

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
            className="mt-0.5 h-4 w-4 accent-[color:var(--lavender-600)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className={labelClass}>Turn reading mode on</span>
            <span className={hintClass}>
              Without this, readings are still prepared but students cannot open
              them.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={config.requireBasicBeforeAdvanced}
            onChange={(e) =>
              patch({ requireBasicBeforeAdvanced: e.target.checked })
            }
            className="mt-0.5 h-4 w-4 accent-[color:var(--lavender-600)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className={labelClass}>
              Cover the basics before the advanced questions
            </span>
            <span className={hintClass}>
              Advanced questions unlock once{" "}
              {Math.round(config.targetCoverage * 100)}% of the basic ones are
              covered.
            </span>
          </span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className={labelClass}>Questions per reading</span>
          <span className={hintClass}>
            Each one can be followed up on, so a set of twenty is a long
            sitting. Smaller sets keep the questions that matter: the ones with
            no right answer are chosen first, and the comprehension questions
            they depend on come along with them.
          </span>
          <select
            value={config.questionCount}
            onChange={(e) => patch({ questionCount: Number(e.target.value) })}
            className={cn(fieldClass, "field-select")}
          >
            {QUESTION_COUNT_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n === 0
                  ? `Every question (${facetsFor("article").length})`
                  : `${n} questions`}
              </option>
            ))}
          </select>
          <span className={hintClass}>
            {(() => {
              const picked = selectFacetsForCount(
                "article",
                config.questionCount,
              );
              const judgment = picked.filter(
                (f) => f.mode === "judgment",
              ).length;
              return `An article gets about ${picked.length}, ${judgment} of them open questions with no right answer.`;
            })()}
          </span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          {/* h-full with mt-auto: grid items stretch, so the inputs line up
              even when the hints wrap to different heights. */}
          <label className="flex h-full flex-col gap-1.5">
            <span className={labelClass}>
              Follow-ups per comprehension question
            </span>
            <span className={hintClass}>
              How often the tutor may push on a vague or wrong reading. 0
              accepts the first answer and moves on.
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={5}
              value={config.probeBudget}
              onChange={(e) =>
                patch({ probeBudget: Number(e.target.value) || 0 })
              }
              className={cn(fieldClass, "mt-auto")}
            />
          </label>

          <label className="flex h-full flex-col gap-1.5">
            <span className={labelClass}>
              Follow-ups per discussion question
            </span>
            <span className={hintClass}>
              The same count, after their first answer. A good disagreement runs
              longer than a comprehension check, so allow more here.
            </span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={12}
              value={config.judgmentTurnBudget}
              onChange={(e) =>
                patch({ judgmentTurnBudget: Number(e.target.value) || 0 })
              }
              className={cn(fieldClass, "mt-auto")}
            />
          </label>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" loading={saving}>
            Save settings
          </Button>
          {saved && (
            <span
              role="status"
              className="text-[length:var(--text-2xs)] text-[color:var(--mint-700)]"
            >
              Saved
            </span>
          )}
        </div>
      </form>

      {!config.enabled && (
        <p className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
          Reading is currently off for students. You can prepare texts and
          questions below, then turn it on when they are ready.
        </p>
      )}
      {(preparingCount > 0 || failedCount > 0) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4"
        >
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            {preparingCount > 0 &&
              `${preparingCount} ${preparingCount === 1 ? "reading is" : "readings are"} processing.`}
            {preparingCount > 0 && failedCount > 0 && " "}
            {failedCount > 0 &&
              `${failedCount} ${failedCount === 1 ? "reading needs" : "readings need"} attention.`}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenMaterials}
          >
            View files
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-4">
        {materials.length === 0 ? (
          <div className={sectionClass}>
            <h3 className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
              No reading files yet
            </h3>
            <p className={hintClass}>
              Add a reading file under Materials. Its questions will appear here
              once processing finishes.
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onOpenMaterials}
              className="self-start"
            >
              Open Materials
            </Button>
          </div>
        ) : (
          materials.map((m) => (
            <MaterialQuestions
              key={m.id}
              courseId={courseId}
              material={m}
              open={openReading === m.id}
              onToggle={() =>
                setOpenReading(openReading === m.id ? null : m.id)
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

const PANES = [
  { key: "questions", label: "Questions" },
  { key: "students", label: "Students" },
] as const;

type PaneKey = (typeof PANES)[number]["key"];

function genreLabel(m: ReadingMaterialItem): string {
  if (m.genre === null) return "Not analysed yet";
  return m.genre === "article" ? "Article" : "Policy case";
}

function summaryLine(m: ReadingMaterialItem): string {
  const s = summariseReading(m.students);
  const parts = [genreLabel(m), `${m.questions.length} questions`];
  if (s.students > 0) {
    parts.push(`${s.students} ${s.students === 1 ? "student" : "students"}`);
    if (s.averageAccuracy !== null) {
      parts.push(`${s.averageAccuracy}% average`);
    }
    if (s.misreadings > 0) {
      parts.push(
        `${s.misreadings} ${s.misreadings === 1 ? "misreading" : "misreadings"}`,
      );
    }
    if (s.flagged > 0) parts.push(`${s.flagged} flagged`);
  } else {
    parts.push("nobody has read it yet");
  }
  return parts.join(" · ");
}

function MaterialQuestions({
  courseId,
  material,
  open,
  onToggle,
}: {
  courseId: string;
  material: ReadingMaterialItem;
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>(null);
  const [adding, setAdding] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  // Students is the weekly task; before anyone attempts it there is nothing
  // to look at but the questions.
  const [pane, setPane] = useState<PaneKey>(
    material.students.length > 0 ? "students" : "questions",
  );

  // With a roving tabIndex the arrow keys are the only way to the other tab.
  function onPaneKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const idx = PANES.findIndex((p) => p.key === pane);
    const delta = e.key === "ArrowRight" ? 1 : -1;
    const next = PANES[(idx + delta + PANES.length) % PANES.length];
    setPane(next.key);
    document.getElementById(`${material.id}-tabbtn-${next.key}`)?.focus();
  }

  // One generation step per call, so a long document cannot blow the request
  // budget. Mirrors the upload pump in the Materials tab.
  async function generate(opts: {
    regenerate?: boolean;
    resetBrief?: boolean;
  }) {
    if (busy) return;
    setBusy(true);
    try {
      let completedSteps = 0;
      let busyRetries = 0;
      let firstRequest = true;
      while (completedSteps < 12) {
        const res = await fetch(
          `/api/course/${courseId}/material/${material.id}/questions`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(firstRequest ? opts : {}),
          },
        );
        firstRequest = false;
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          toast.error(data?.error?.message ?? "Could not write questions.");
          return;
        }
        const data = (await res.json()) as {
          done: boolean;
          phase: Phase;
          retryAfterMs?: number;
        };
        setPhase(data.phase);
        if (data.done) {
          toast.success("Questions are ready.");
          return;
        }
        if (data.phase === "busy") {
          busyRetries++;
          if (busyRetries >= 120) {
            toast.error(
              "Questions are still being generated. Try again in a moment.",
            );
            return;
          }
          await new Promise((resolve) =>
            setTimeout(resolve, data.retryAfterMs ?? 2500),
          );
          continue;
        }
        completedSteps++;
      }
      toast.error("Question generation paused. Try again.");
    } catch {
      toast.error(
        "Could not continue writing questions. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
      setPhase(null);
      router.refresh();
    }
  }

  const basic = material.questions.filter((q) => q.tier === "basic");
  const advanced = material.questions.filter((q) => q.tier === "advanced");
  const missing = material.questions.length === 0;

  return (
    <div className={sectionClass}>
      {missing ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="truncate text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
              {material.fileName}
            </h3>
            <p className={hintClass}>{summaryLine(material)}</p>
          </div>
          <Button
            size="sm"
            onClick={() => void generate({})}
            loading={busy}
            disabled={material.status !== "ready"}
            className="self-start sm:shrink-0"
          >
            Write questions
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={`reading-pane-${material.id}`}
          className="group flex w-full items-center justify-between gap-3 text-left"
        >
          <span className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
              {material.fileName}
            </span>
            <span className={hintClass}>{summaryLine(material)}</span>
          </span>
          <span className="shrink-0 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] transition-colors group-hover:text-[color:var(--color-ink)]">
            {open ? "Hide" : "Open"}
          </span>
        </button>
      )}

      {busy && phase && (
        <p className={cn(hintClass, "animate-pulse")}>
          {phase === "busy"
            ? "Waiting for the current generation..."
            : phase === "brief"
              ? "Reading the document..."
              : phase === "questions-comprehension"
                ? "Writing comprehension questions..."
                : "Writing discussion questions..."}
        </p>
      )}

      {!missing && open && (
        <div
          id={`reading-pane-${material.id}`}
          className="flex flex-col gap-4 border-t border-[color:var(--border-soft)] pt-4"
        >
          <div
            role="tablist"
            aria-label={`${material.fileName} sections`}
            onKeyDown={onPaneKeyDown}
            className="glass-soft flex w-fit max-w-full flex-wrap gap-0.5 rounded-full p-0.5"
          >
            {PANES.map((p) => (
              <button
                key={p.key}
                id={`${material.id}-tabbtn-${p.key}`}
                type="button"
                role="tab"
                aria-selected={pane === p.key}
                aria-controls={`${material.id}-tab-${p.key}`}
                tabIndex={pane === p.key ? 0 : -1}
                onClick={() => setPane(p.key)}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium transition-colors",
                  pane === p.key
                    ? "bg-[color:var(--surface-strong)] text-[color:var(--color-ink)]"
                    : "text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          {pane === "students" ? (
            <div
              role="tabpanel"
              id={`${material.id}-tab-students`}
              aria-labelledby={`${material.id}-tabbtn-students`}
            >
              <CoveragePanel courseId={courseId} students={material.students} />
            </div>
          ) : (
            <div
              role="tabpanel"
              id={`${material.id}-tab-questions`}
              aria-labelledby={`${material.id}-tabbtn-questions`}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className={hintClass}>
                  {material.tradition
                    ? `Written for a ${material.tradition} reading.`
                    : "Questions the tutor asks about this document."}
                </p>
                <div className="flex shrink-0 items-center gap-2 self-start sm:self-auto">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void generate({ regenerate: true })}
                    loading={busy}
                  >
                    Regenerate
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmReset(true)}
                    disabled={busy}
                  >
                    Re-analyse
                  </Button>
                </div>
              </div>

              <QuestionGroup
                courseId={courseId}
                title="Basic"
                questions={basic}
              />
              <QuestionGroup
                courseId={courseId}
                title="Advanced"
                questions={advanced}
              />

              {adding ? (
                <AddQuestion
                  courseId={courseId}
                  material={material}
                  onDone={() => setAdding(false)}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="self-start text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
                >
                  Add your own question
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmReset}
        title="Re-analyse this document?"
        description="This re-reads the document from scratch, which can change the detected type, and rewrites every generated question. Questions you wrote or edited are kept."
        confirmLabel="Re-analyse"
        busy={busy}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          void generate({ resetBrief: true });
        }}
      />
    </div>
  );
}

function QuestionGroup({
  courseId,
  title,
  questions,
}: {
  courseId: string;
  title: string;
  questions: ReadingQuestionItem[];
}) {
  if (questions.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--color-ink-subtle)] uppercase">
        {title}
      </span>
      {questions.map((q) => (
        <QuestionRow key={q.id} courseId={courseId} question={q} />
      ))}
    </div>
  );
}

function QuestionRow({
  courseId,
  question,
}: {
  courseId: string;
  question: ReadingQuestionItem;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(question.prompt);
  const [busy, setBusy] = useState(false);

  const facet = isFacetKey(question.facet) ? FACETS[question.facet] : null;

  async function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await fn();
      if (result.ok) {
        setEditing(false);
        router.refresh();
      } else {
        toast.error(result.error ?? "That did not work.");
      }
    } catch {
      toast.error("Could not update this question. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3",
        !question.enabled && "opacity-55",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[length:var(--text-2xs)] font-semibold tracking-widest text-[color:var(--lavender-800)] uppercase">
          {facet?.label ?? question.facet}
        </span>
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-[length:var(--text-2xs)] font-semibold",
            question.mode === "judgment"
              ? "bg-[color:var(--lavender-100)] text-[color:var(--lavender-800)]"
              : "bg-[color:var(--mint-100)] text-[color:var(--mint-700)]",
          )}
        >
          {question.mode === "judgment" ? "No right answer" : "Comprehension"}
        </span>
        {question.origin === "instructor" && (
          <span className="rounded-full bg-[color:var(--surface-2)] px-2 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)]">
            Yours
          </span>
        )}
        {!question.hasAnchors && question.origin === "instructor" && (
          <span className={hintClass}>
            Tutor will look passages up as needed
          </span>
        )}
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            aria-label="Question wording"
            className={fieldClass}
          />
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              loading={busy}
              disabled={draft.trim().length < 10}
              onClick={() =>
                void run(() =>
                  updateReadingQuestionAction(courseId, {
                    questionId: question.id,
                    prompt: draft.trim(),
                  }),
                )
              }
            >
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(question.prompt);
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink)]">
          {question.prompt}
        </p>
      )}

      {!editing && (
        <div className="flex flex-wrap items-center gap-3 text-[length:var(--text-2xs)]">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
          >
            Reword
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(() =>
                updateReadingQuestionAction(courseId, {
                  questionId: question.id,
                  enabled: !question.enabled,
                }),
              )
            }
            className="font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
          >
            {question.enabled ? "Turn off" : "Turn on"}
          </button>
          {question.origin === "instructor" && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  deleteReadingQuestionAction(courseId, question.id),
                )
              }
              className="font-semibold text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--lavender-800)]"
            >
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AddQuestion({
  courseId,
  material,
  onDone,
}: {
  courseId: string;
  material: ReadingMaterialItem;
  onDone: () => void;
}) {
  const router = useRouter();
  const facets = facetsFor(material.genre ?? "article");
  const [facet, setFacet] = useState<string>(facets[0]?.key ?? "");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy || prompt.trim().length < 10) return;
    setBusy(true);
    try {
      const result = await addReadingQuestionAction(courseId, {
        materialId: material.id,
        facet,
        prompt: prompt.trim(),
      });
      if (result.ok) {
        setPrompt("");
        onDone();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not add the question. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-dashed border-[color:var(--border-soft)] p-3">
      <label className="flex flex-col gap-1.5">
        <span className={labelClass}>What is this question getting at?</span>
        <select
          value={facet}
          onChange={(e) => setFacet(e.target.value)}
          className={fieldClass}
        >
          {facets.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label} (
              {f.mode === "judgment" ? "no right answer" : "comprehension"})
            </option>
          ))}
        </select>
      </label>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        placeholder="Ask something only a student who read this document could answer."
        aria-label="Your question"
        className={fieldClass}
      />
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          loading={busy}
          disabled={prompt.trim().length < 10}
          onClick={() => void submit()}
        >
          Add question
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
