"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { Button, LinkButton } from "@/components/ui/button";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { cn } from "@/lib/utils";
import { READING_EXAMPLE } from "./reading-demo-content";

const STEPS = [
  {
    label: "Choose",
    title: "Start with a course reading",
    description:
      "Open the reading list and choose a text your instructor has prepared. Try this short example to see what happens next.",
  },
  {
    label: "Understand",
    title: "Work out what the text argues",
    description:
      "Keep the text alongside the conversation. Yen GPT asks questions about the reading and helps you explain it in your own words.",
  },
  {
    label: "Take a position",
    title: "Say what you make of it",
    description:
      "You can agree, disagree, or be unsure. Give your reasons, and Yen GPT will ask a follow-up that helps you examine your view.",
  },
  {
    label: "Reflect",
    title: "See what you worked out",
    description:
      "When you finish, your reading record brings together what you understood, where you took a position, and what is worth revisiting.",
  },
];

const ANSWERS = [
  {
    text: READING_EXAMPLE.answer,
    reply: READING_EXAMPLE.followUp,
  },
  {
    text: "The author thinks borrowing books is the only way to learn.",
    reply:
      "Look again at “more than a place to borrow books”. What other ways of learning does the author describe?",
  },
];

const POSITIONS = [
  {
    text: "Online resources could offer the same access.",
    reply:
      "What about someone without a quiet place to study or a reliable connection? How would your view account for them?",
  },
  {
    text: "A shared physical space offers something different.",
    reply: READING_EXAMPLE.positionFollowUp,
  },
];

const eyebrow =
  "text-[length:var(--text-2xs)] font-semibold uppercase tracking-[0.14em] text-[color:var(--color-ink-subtle)]";

export function ReadingDemo({
  courseId,
  courseTitle,
}: {
  courseId: string;
  courseTitle: string;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [answer, setAnswer] = useState<number | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [showPassage, setShowPassage] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<"text" | "tutor">("tutor");
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const passageRef = useRef<HTMLParagraphElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const replyRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const reduceMotion = useReducedMotion();

  useFocusTrap(dialogRef, {
    active: open,
    initialFocusRef: titleRef,
    onEscape: () => setOpen(false),
  });

  useEffect(() => {
    if (!open) return;
    titleRef.current?.focus({ preventScroll: true });
    bodyRef.current?.scrollTo({ top: 0 });
  }, [open, step]);

  useEffect(() => {
    if (answer === null && position === null) return;
    replyRef.current?.scrollIntoView({
      behavior: reduceMotion ? "instant" : "smooth",
      block: "nearest",
    });
  }, [answer, position, reduceMotion]);

  useEffect(() => {
    if (!showPassage || mobilePanel !== "text") return;
    passageRef.current?.scrollIntoView({
      behavior: reduceMotion ? "instant" : "smooth",
      block: "nearest",
    });
    passageRef.current?.focus({ preventScroll: true });
  }, [showPassage, mobilePanel, reduceMotion]);

  function start() {
    setStep(0);
    setAnswer(null);
    setPosition(null);
    setShowPassage(false);
    setMobilePanel("tutor");
    setOpen(true);
  }

  function visit(next: number) {
    setShowPassage(false);
    setMobilePanel("tutor");
    setStep(next);
  }

  function showReference() {
    setShowPassage(true);
    setMobilePanel("text");
  }

  const current = STEPS[step];

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={start}
        aria-haspopup="dialog"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m5 3 6 4-6 4V3Z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        Demo
      </Button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6">
                <motion.div
                  aria-hidden="true"
                  className="absolute inset-0 bg-black/50 backdrop-blur-sm"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.15 }}
                  onClick={() => setOpen(false)}
                />
                <motion.div
                  ref={dialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby={`${id}-title`}
                  aria-describedby={`${id}-description`}
                  className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] text-[color:var(--color-ink)] shadow-[var(--shadow-card)] sm:max-h-[calc(100dvh-3rem)]"
                  initial={{ opacity: 0, y: reduceMotion ? 0 : 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.2 }}
                >
                  <div className="flex shrink-0 items-center gap-3 border-b border-[color:var(--border-ink)] bg-gradient-to-r from-[color:var(--mint-50)] to-[color:var(--lavender-100)] px-5 py-3 sm:px-7">
                    <span
                      className={cn(
                        eyebrow,
                        "shrink-0 text-[color:var(--lavender-800)]",
                      )}
                    >
                      Reading demo
                    </span>
                    <span className="min-w-0 truncate text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                      {courseTitle}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close reading demo"
                      className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="m4 4 8 8M12 4l-8 8"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </div>

                  <div
                    ref={bodyRef}
                    className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6"
                  >
                    <ol
                      aria-label="Demo progress"
                      className="mb-6 grid grid-cols-4 gap-2"
                    >
                      {STEPS.map((item, index) => (
                        <li
                          key={item.label}
                          aria-current={index === step ? "step" : undefined}
                        >
                          <div
                            aria-hidden="true"
                            className={cn(
                              "mb-2 h-1 rounded-full",
                              index <= step
                                ? "bg-[color:var(--mint-500)]"
                                : "bg-[color:var(--border-soft)]",
                            )}
                          />
                          <span
                            className={cn(
                              "sr-only text-[length:var(--text-2xs)] sm:not-sr-only",
                              index === step
                                ? "font-semibold text-[color:var(--color-ink)]"
                                : "text-[color:var(--color-ink-subtle)]",
                            )}
                          >
                            {item.label}
                          </span>
                        </li>
                      ))}
                    </ol>

                    <h2
                      ref={titleRef}
                      id={`${id}-title`}
                      tabIndex={-1}
                      className="text-[length:var(--text-xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)] outline-none sm:text-[length:var(--text-2xl)]"
                    >
                      {current.title}
                    </h2>
                    <p
                      id={`${id}-description`}
                      className="mt-2 max-w-[60ch] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]"
                    >
                      {current.description}
                    </p>

                    <motion.div
                      key={step}
                      initial={{ opacity: reduceMotion ? 1 : 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.2 }}
                      className="mt-5"
                    >
                      {step === 0 && (
                        <div className="rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--mint-50)] p-4 sm:p-5">
                          <div className={eyebrow}>Example reading list</div>
                          <button
                            type="button"
                            onClick={() => visit(1)}
                            className="mt-3 flex w-full items-center gap-4 rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] p-4 text-left transition-colors hover:bg-[color:var(--surface-1)] focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] text-[color:var(--lavender-800)]"
                            >
                              <svg
                                width="18"
                                height="20"
                                viewBox="0 0 18 20"
                                fill="none"
                              >
                                <path
                                  d="M4 5h10M4 10h10M4 15h6"
                                  stroke="currentColor"
                                  strokeWidth="1.5"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[length:var(--text-sm)] font-medium">
                                {READING_EXAMPLE.title}
                              </span>
                              <span className="mt-1 block text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                                A short sample · 2 questions
                              </span>
                            </span>
                            <span className="text-[length:var(--text-xs)] font-semibold text-[color:var(--lavender-800)]">
                              Open →
                            </span>
                          </button>
                          <p className="mt-4 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
                            In your course, each reading shows Start, Continue,
                            or Review so you can pick up where you left off.
                          </p>
                        </div>
                      )}

                      {(step === 1 || step === 2) && (
                        <div className="grid gap-4 sm:grid-cols-[0.9fr_1.1fr]">
                          <div
                            aria-label="Reading panels"
                            className="flex rounded-full border border-[color:var(--border-ink)] bg-[color:var(--surface-soft)] p-1 sm:hidden"
                          >
                            {(["text", "tutor"] as const).map((panel) => (
                              <button
                                key={panel}
                                type="button"
                                aria-pressed={mobilePanel === panel}
                                onClick={() => setMobilePanel(panel)}
                                className={cn(
                                  "flex-1 rounded-full px-4 py-2 text-[length:var(--text-sm)] font-medium focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]",
                                  mobilePanel === panel
                                    ? "bg-[color:var(--surface-strong)] text-[color:var(--color-ink)] shadow-sm"
                                    : "text-[color:var(--color-ink-subtle)]",
                                )}
                              >
                                {panel === "text" ? "Text" : "Tutor"}
                              </button>
                            ))}
                          </div>
                          <div
                            className={cn(
                              "self-start rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--mint-50)] p-4",
                              mobilePanel !== "text" && "hidden sm:block",
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className={eyebrow}>The text</span>
                              <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                                Page 1
                              </span>
                            </div>
                            <h3 className="mt-4 text-[length:var(--text-sm)] font-semibold">
                              {READING_EXAMPLE.title}
                            </h3>
                            <p
                              ref={passageRef}
                              tabIndex={-1}
                              aria-label="Referenced passage, page 1"
                              className={cn(
                                "mt-3 rounded-md p-2 font-serif text-[length:var(--text-base)] leading-[1.8] transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]",
                                showPassage &&
                                  "bg-[color:var(--lavender-100)] ring-1 ring-[color:var(--lavender-400)]",
                              )}
                            >
                              {READING_EXAMPLE.passage}
                            </p>
                            <button
                              type="button"
                              onClick={() => setMobilePanel("tutor")}
                              className="mt-3 rounded-full px-2 py-2 text-[length:var(--text-xs)] font-semibold text-[color:var(--lavender-800)] focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)] sm:hidden"
                            >
                              Back to the conversation →
                            </button>
                          </div>

                          <div
                            className={cn(
                              "flex-col gap-3 rounded-[var(--radius)] border border-[color:var(--border-ink)] p-4",
                              mobilePanel === "tutor"
                                ? "flex"
                                : "hidden sm:flex",
                            )}
                          >
                            <span
                              className={cn(
                                eyebrow,
                                "text-[color:var(--lavender-800)]",
                              )}
                            >
                              {step === 1
                                ? "Understanding the argument"
                                : "Your view"}
                            </span>
                            <h3 className="text-[length:var(--text-base)] leading-relaxed font-medium">
                              {step === 1
                                ? READING_EXAMPLE.question
                                : READING_EXAMPLE.positionQuestion}
                            </h3>
                            <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                              Choose a sample response. In Reading, you write
                              your own:
                            </p>
                            {(step === 1 ? ANSWERS : POSITIONS).map(
                              (option, index) => {
                                const selected =
                                  (step === 1 ? answer : position) === index;
                                return (
                                  <button
                                    key={option.text}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() =>
                                      step === 1
                                        ? setAnswer(index)
                                        : setPosition(index)
                                    }
                                    className={cn(
                                      "rounded-[var(--radius)] border p-3 text-left text-[length:var(--text-sm)] leading-relaxed transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]",
                                      selected
                                        ? "border-[color:var(--mint-500)] bg-[color:var(--mint-50)] ring-1 ring-[color:var(--mint-500)]"
                                        : "border-[color:var(--border-ink)] hover:bg-[color:var(--surface-soft)]",
                                    )}
                                  >
                                    {option.text}
                                  </button>
                                );
                              },
                            )}
                            <div aria-live="polite" aria-atomic="true">
                              {(step === 1 ? answer : position) !== null && (
                                <div
                                  ref={replyRef}
                                  className="mt-1 rounded-r-[var(--radius-sm)] border-l-2 border-[color:var(--lavender-400)] bg-[color:var(--lavender-100)] p-3"
                                >
                                  <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                                    {step === 1
                                      ? ANSWERS[answer!].reply
                                      : POSITIONS[position!].reply}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={showReference}
                                    className="mt-3 rounded-full bg-[color:var(--surface-2)] px-3 py-1 text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)] hover:bg-[color:var(--lavender-100)] focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]"
                                  >
                                    Page 1 ↗
                                  </button>
                                  <p className="mt-2 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                                    Click a page reference to return to the
                                    passage.
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {step === 3 && (
                        <div className="rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--mint-50)] p-4 sm:p-5">
                          <div className={eyebrow}>Example reading record</div>
                          <h3 className="mt-2 text-[length:var(--text-base)] font-semibold">
                            What you worked out
                          </h3>
                          <div className="mt-4 flex flex-col gap-4 text-[length:var(--text-xs)]">
                            <div>
                              <div className="font-semibold text-[color:var(--mint-700)]">
                                The argument you explored
                              </div>
                              <p className="mt-1 leading-relaxed text-[color:var(--color-ink-muted)]">
                                The author values both access to information and
                                a shared place to use it.
                              </p>
                            </div>
                            <div>
                              <div className="font-semibold text-[color:var(--lavender-800)]">
                                Where you took a position
                              </div>
                              <p className="mt-1 leading-relaxed text-[color:var(--color-ink-muted)]">
                                {position === null
                                  ? "Your record captures the views you explored and how you supported them."
                                  : POSITIONS[position].text}
                              </p>
                            </div>
                            <div>
                              <div className="font-semibold text-[color:var(--color-ink)]">
                                Go back to
                              </div>
                              <p className="mt-1 leading-relaxed text-[color:var(--color-ink-muted)]">
                                What does a shared space add beyond access to
                                information?
                              </p>
                            </div>
                          </div>
                          <p className="mt-5 border-t border-[color:var(--border-ink)] pt-4 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
                            In a real reading, write your own responses. You can
                            return to an unfinished reading, or review a
                            finished record from the reading list.
                          </p>
                        </div>
                      )}
                    </motion.div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[color:var(--border-ink)] px-5 py-4 sm:px-7">
                    <span className="mr-auto text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                      {step + 1} of {STEPS.length}
                    </span>
                    {step > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => visit(step - 1)}
                      >
                        Back
                      </Button>
                    )}
                    {step < STEPS.length - 1 ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => visit(step + 1)}
                      >
                        {step === 0 ? "Try the example" : "Next"}
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setOpen(false)}
                        >
                          Done
                        </Button>
                        <LinkButton
                          href={`/courses/${courseId}/read`}
                          size="sm"
                          className="w-full sm:w-auto"
                          prefetch={false}
                        >
                          Open the reading list
                        </LinkButton>
                      </>
                    )}
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
