"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

import { Button } from "@/components/ui/button";
import {
  DEFAULT_INTENTION,
  DEFAULT_PROBLEM_SUBJECT,
  PROBLEM_SUBJECTS,
  type IntentionKey,
  type ProblemSubject,
} from "@/lib/guided";
import { springSnappy } from "@/lib/motion";
import { cn } from "@/lib/utils";

import { createSessionAction } from "./actions";

const MAX_CHARS = 2000;
const MIN_CHARS = 10;
const COUNTER_WARN_AT = 1800;

const labelClass =
  "text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]";

export function NewSessionForm({
  initialTopic,
  initialIntention,
  initialSubject,
}: {
  initialTopic?: string;
  initialIntention?: IntentionKey;
  initialSubject?: ProblemSubject;
}) {
  const [state, formAction, pending] = useActionState(
    createSessionAction,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const prefilled = Boolean(initialTopic);
  const [topic, setTopic] = useState(initialTopic ?? "");
  const intention: IntentionKey = initialIntention ?? DEFAULT_INTENTION;
  const [subject, setSubject] = useState<ProblemSubject>(
    initialSubject ?? DEFAULT_PROBLEM_SUBJECT,
  );
  const topicTooShort = topic.trim().length < MIN_CHARS;
  const canSubmit = !pending && !topicTooShort;
  const showLengthHint = topic.length > 0 && topicTooShort;

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    // React resets actions during commit, when synthetic events are suppressed.
    // Keep the controlled draft on errors; successful creation redirects.
    const preserveDraft = (event: Event) => event.preventDefault();
    form.addEventListener("reset", preserveDraft);
    return () => form.removeEventListener("reset", preserveDraft);
  }, []);

  function onTextareaKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (
      e.key === "Enter" &&
      (e.metaKey || e.ctrlKey) &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      if (canSubmit) formRef.current?.requestSubmit();
    }
  }

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={(event) => {
        if (!canSubmit) event.preventDefault();
      }}
      aria-busy={pending}
      className="flex flex-col gap-5"
    >
      <input type="hidden" name="intention" value={intention} />
      <fieldset disabled={pending} className="flex flex-col gap-2">
        <legend className={labelClass}>1. What kind of problem is it?</legend>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
          {PROBLEM_SUBJECTS.map((it) => {
            const selected = it.slug === subject;
            return (
              <motion.label
                key={it.slug}
                whileHover={pending ? undefined : { y: -2 }}
                whileTap={pending ? undefined : { scale: 0.985 }}
                transition={springSnappy}
                className={cn(
                  "relative flex min-h-[88px] cursor-pointer flex-col items-start gap-1 rounded-[var(--radius-md)] border p-3 pr-7 text-left transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[color:var(--mint-700)]",
                  selected
                    ? "border-transparent"
                    : "border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] hover:bg-[color:var(--surface-2)]",
                  pending && "cursor-wait",
                )}
              >
                <input
                  type="radio"
                  name="subject"
                  value={it.slug}
                  checked={selected}
                  onChange={() => setSubject(it.slug)}
                  className="sr-only"
                />
                {selected && (
                  <motion.span
                    layoutId="subject-selected"
                    transition={springSnappy}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-[var(--radius-md)] border border-[color:var(--mint-700)] bg-[color:var(--mint-100)]/70"
                  />
                )}
                <AnimatePresence>
                  {selected && (
                    <motion.span
                      key="check"
                      initial={{ scale: 0, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0, opacity: 0 }}
                      transition={springSnappy}
                      aria-hidden="true"
                      className="absolute top-2.5 right-2.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-[color:var(--mint-700)] text-[color:var(--color-bg)]"
                    >
                      <CheckIcon />
                    </motion.span>
                  )}
                </AnimatePresence>
                <span className="relative z-10 text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
                  {it.label}
                </span>
                <span className="relative z-10 text-[length:var(--text-2xs)] leading-snug text-[color:var(--color-ink-muted)]">
                  {it.hint}
                </span>
              </motion.label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <label htmlFor="topic" className={labelClass}>
            2. Describe your problem in plain language
          </label>
          <span
            className={cn(
              "text-[length:var(--text-2xs)] tabular-nums",
              topic.length > COUNTER_WARN_AT
                ? "text-[color:var(--lavender-800)]"
                : "text-[color:var(--color-ink-subtle)]",
            )}
          >
            {topic.length} / {MAX_CHARS}
          </span>
        </div>
        {prefilled && (
          <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
            We loaded a sample topic for you. Edit it, or clear it and write
            your own.
          </p>
        )}
        <textarea
          id="topic"
          name="topic"
          rows={4}
          maxLength={MAX_CHARS}
          minLength={MIN_CHARS}
          required
          readOnly={pending}
          aria-describedby={
            showLengthHint ? "topic-length-hint topic-help" : "topic-help"
          }
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          onKeyDown={onTextareaKeyDown}
          placeholder="e.g. Why does my loop skip the last element? Find the maximum of x^2 e^-x. How does power change behaviour? Paste or type it in your own words."
          className={cn(
            "w-full resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)]",
            "bg-[color:var(--surface-2)] px-4 py-3 text-[color:var(--color-ink)]",
            "text-[16px] md:text-[length:var(--text-sm)]",
            "placeholder:text-[color:var(--color-ink-subtle)]",
            "transition-[background-color,box-shadow,border-color] duration-150",
            "focus:bg-[color:var(--surface-strong)] focus:shadow-[var(--shadow-card)]",
            "focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none",
          )}
        />
        {showLengthHint && (
          <p
            id="topic-length-hint"
            className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]"
          >
            Add a little more detail—at least {MIN_CHARS} characters.
          </p>
        )}
        <p
          id="topic-help"
          className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
        >
          Enter adds a new line. Ctrl or Cmd + Enter starts the session.
        </p>
      </div>

      {state?.error && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          role="alert"
          className="rounded-[var(--radius-md)] border border-[color:var(--lavender-300)] bg-[color:var(--lavender-100)]/80 px-4 py-3 text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
        >
          {state.error}
        </motion.div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" loading={pending} disabled={!canSubmit}>
          {pending ? (
            "Setting up your session"
          ) : (
            <>
              Start thinking
              <ArrowIcon />
            </>
          )}
        </Button>
        <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
          Yen GPT asks the questions. You do the thinking.
        </span>
      </div>
    </form>
  );
}

function CheckIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.5 6.5 5 9l4.5-5.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ArrowIcon() {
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
