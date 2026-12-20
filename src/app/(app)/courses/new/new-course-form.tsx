"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { SUBJECTS, type SubjectSlug } from "@/lib/subjects";
import { cn } from "@/lib/utils";

import { createCourseAction } from "./actions";

const labelClass =
  "text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]";

const fieldClass =
  "w-full rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]";

export function NewCourseForm() {
  const [state, formAction, pending] = useActionState(createCourseAction, null);
  const [subject, setSubject] = useState<SubjectSlug>("other");

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="course-title" className={labelClass}>
          Course title
        </label>
        <input
          id="course-title"
          name="title"
          type="text"
          required
          minLength={3}
          maxLength={120}
          placeholder="Calculus II, Fall semester"
          className={cn(fieldClass, "h-12 py-0")}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className={labelClass}>Subject</legend>
        <div className="flex flex-wrap gap-2">
          {SUBJECTS.map((s) => (
            <label key={s.slug} className="cursor-pointer">
              <input
                type="radio"
                name="subject"
                value={s.slug}
                checked={subject === s.slug}
                onChange={() => setSubject(s.slug)}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "inline-flex rounded-full border px-3.5 py-1.5 text-[length:var(--text-xs)] font-medium transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[color:var(--lavender-500)]",
                  subject === s.slug
                    ? "border-[color:var(--mint-500)] bg-[color:var(--mint-100)] text-[color:var(--mint-700)]"
                    : "border-[color:var(--border-soft)] bg-[color:var(--surface-2)] text-[color:var(--color-ink-muted)] hover:text-[color:var(--color-ink)]",
                )}
              >
                {s.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <label htmlFor="course-description" className={labelClass}>
          Description for students (optional)
        </label>
        <textarea
          id="course-description"
          name="description"
          maxLength={2000}
          placeholder="What this course covers and how Yen GPT should be used in it."
          className={cn(fieldClass, "min-h-[100px] resize-y")}
        />
      </div>

      {state?.error && (
        <p
          role="alert"
          className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
        >
          {state.error}
        </p>
      )}

      <Button type="submit" size="lg" loading={pending} className="self-start">
        Create course
      </Button>
    </form>
  );
}
