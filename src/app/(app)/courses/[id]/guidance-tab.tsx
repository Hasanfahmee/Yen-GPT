"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { CourseGuidance } from "@/lib/server/courses";
import { cn } from "@/lib/utils";

import { updateGuidanceAction } from "./actions";

const sectionClass =
  "glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]";

const labelClass =
  "font-medium text-[color:var(--color-ink)] text-[length:var(--text-xs)]";

const hintClass =
  "text-[color:var(--color-ink-subtle)] text-[length:var(--text-2xs)]";

const fieldClass =
  "w-full rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]";

const HINT_DEPTHS = [
  {
    value: "socratic" as const,
    label: "Socratic",
    blurb: "Questions first, tiny nudges only.",
  },
  {
    value: "moderate" as const,
    label: "Moderate",
    blurb: "Can name the concept to look at.",
  },
  {
    value: "generous" as const,
    label: "Generous",
    blurb: "Points at the idea, never solves.",
  },
];

export function GuidanceTab({
  courseId,
  initial,
}: {
  courseId: string;
  initial: CourseGuidance;
}) {
  const router = useRouter();
  const [guidance, setGuidance] = useState<CourseGuidance>(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  function patch(next: Partial<CourseGuidance>) {
    setGuidance((g) => ({ ...g, ...next }));
    setSaved(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaved(false);
    try {
      const result = await updateGuidanceAction(courseId, guidance);
      if (result.ok) {
        setSaved(true);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not save the guidance.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-6">
      <section
        aria-labelledby="guidance-share-heading"
        className={sectionClass}
      >
        <h2
          id="guidance-share-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
        >
          What Yen GPT may share
        </h2>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          Loosen or tighten what reference knowledge Yen GPT states from your
          materials. Whatever you pick, it never solves a student&apos;s actual
          problem and never confirms final answers. That line is fixed.
        </p>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={guidance.allowReference}
            onChange={(e) => patch({ allowReference: e.target.checked })}
            className="mt-0.5 h-4 w-4 accent-[color:var(--mint-700)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className={labelClass}>
              State theorems, definitions, and formulas
            </span>
            <span className={hintClass}>
              Yen GPT may quote reference knowledge from your materials, with
              attribution.
            </span>
          </span>
        </label>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={guidance.allowWorkedExamples}
            onChange={(e) => patch({ allowWorkedExamples: e.target.checked })}
            className="mt-0.5 h-4 w-4 accent-[color:var(--mint-700)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className={labelClass}>Walk through analogous examples</span>
            <span className={hintClass}>
              Yen GPT may work a similar example problem, never the
              student&apos;s own.
            </span>
          </span>
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className={labelClass}>Hint depth</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {HINT_DEPTHS.map((d) => (
              <label key={d.value} className="cursor-pointer">
                <input
                  type="radio"
                  name="hint-depth"
                  value={d.value}
                  checked={guidance.hintDepth === d.value}
                  onChange={() => patch({ hintDepth: d.value })}
                  className="peer sr-only"
                />
                <span
                  className={cn(
                    "flex h-full flex-col items-start gap-1 rounded-[var(--radius-md)] border px-3.5 py-3 text-left transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[color:var(--lavender-500)]",
                    guidance.hintDepth === d.value
                      ? "border-[color:var(--mint-500)] bg-[color:var(--mint-100)]"
                      : "border-[color:var(--border-soft)] bg-[color:var(--surface-2)] hover:bg-[color:var(--surface-1)]",
                  )}
                >
                  <span className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
                    {d.label}
                  </span>
                  <span className={hintClass}>{d.blurb}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section
        aria-labelledby="guidance-voice-heading"
        className={sectionClass}
      >
        <h2
          id="guidance-voice-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
        >
          Your voice
        </h2>
        <div className="flex flex-col gap-2">
          <label htmlFor="guidance-tone" className={labelClass}>
            Tone (optional)
          </label>
          <input
            id="guidance-tone"
            value={guidance.tone}
            onChange={(e) => patch({ tone: e.target.value })}
            maxLength={200}
            placeholder="Patient and precise, uses everyday examples"
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="guidance-instructions" className={labelClass}>
            Course instructions (optional)
          </label>
          <textarea
            id="guidance-instructions"
            value={guidance.instructions}
            onChange={(e) => patch({ instructions: e.target.value })}
            maxLength={1500}
            placeholder="Emphasize the epsilon-delta definition before limits shortcuts. Our exam allows a formula sheet, so recalling formulas matters less than knowing when to apply them."
            className={cn(fieldClass, "min-h-[120px] resize-y")}
          />
          <p className={hintClass}>
            Yen GPT treats this as emphasis and style guidance. It cannot
            override the no-answers rule, and students never see it.
          </p>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <Button type="submit" size="md" loading={saving}>
          Save guidance
        </Button>
        {saved && (
          <span
            role="status"
            className="text-[length:var(--text-xs)] text-[color:var(--mint-700)]"
          >
            Saved
          </span>
        )}
      </div>
    </form>
  );
}
