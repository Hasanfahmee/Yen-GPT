"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { Button } from "@/components/ui/button";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { cn } from "@/lib/utils";
import { READING_EXAMPLE } from "./reading-demo-content";

const DURATION = 36;
const CHAPTERS = [
  {
    start: 0,
    label: "Choose a reading",
    caption: "Your instructor prepares the readings. Choose a text to begin.",
  },
  {
    start: 3.5,
    label: "Explain the argument",
    caption: "Read the text and put its argument into your own words.",
  },
  {
    start: 13,
    label: "Return to the passage",
    caption:
      "A page reference takes you back to the text, so you can support your answer.",
  },
  {
    start: 19,
    label: "Make your case",
    caption:
      "Say what you think. Follow-up questions help you examine your reasons.",
  },
  {
    start: 29,
    label: "Keep what you worked out",
    caption: "Finish with a reading record you can return to and reflect on.",
  },
];

const smallLabel =
  "text-[length:var(--text-2xs)] font-semibold uppercase tracking-[0.12em] text-[color:var(--color-ink-subtle)]";

function timestamp(time: number) {
  return `0:${Math.floor(time).toString().padStart(2, "0")}`;
}

function typed(text: string, elapsed: number, duration: number) {
  return text.slice(
    0,
    Math.floor(text.length * Math.max(0, Math.min(1, elapsed / duration))),
  );
}

export function ReadingAnimationDemo({ courseTitle }: { courseTitle: string }) {
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const reduceMotion = useReducedMotion();
  const id = useId();
  const chapterIndex = CHAPTERS.findLastIndex(
    (chapter) => time >= chapter.start,
  );
  const chapter = CHAPTERS[Math.max(0, chapterIndex)];

  useFocusTrap(dialogRef, {
    active: open,
    initialFocusRef: titleRef,
    onEscape: () => setOpen(false),
  });

  useEffect(() => {
    if (!open || !playing) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setTime((previous) =>
        previous + 0.08 >= DURATION ? 0 : previous + 0.08,
      );
    }, 80);
    return () => window.clearInterval(timer);
  }, [open, playing]);

  function start() {
    setTime(0);
    setPlaying(!reduceMotion);
    setOpen(true);
  }

  function seek(next: number) {
    setTime(next);
    setPlaying(false);
  }

  const reading = chapterIndex > 0 && chapterIndex < 4;
  const takingPosition = chapterIndex === 3;
  const answerStart = takingPosition ? 21 : 6;
  const answerDuration = takingPosition ? 4 : 3;
  const replyStart = takingPosition ? 26 : 10;
  const sampleAnswer = takingPosition
    ? READING_EXAMPLE.position
    : READING_EXAMPLE.answer;
  const citationActive = chapterIndex === 2 && time >= 14.5;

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
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="1.5"
            y="2.5"
            width="13"
            height="11"
            rx="3"
            stroke="currentColor"
            strokeWidth="1.3"
          />
          <path d="m6.5 5.5 4 2.5-4 2.5v-5Z" fill="currentColor" />
        </svg>
        Demo 2
      </Button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-6">
                <motion.div
                  aria-hidden="true"
                  className="absolute inset-0 bg-black/60 backdrop-blur-md"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.2 }}
                  onClick={() => setOpen(false)}
                />
                <motion.div
                  ref={dialogRef}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby={`${id}-title`}
                  aria-describedby={`${id}-description`}
                  initial={{ opacity: 0, y: reduceMotion ? 0 : 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.2 }}
                  className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] text-[color:var(--color-ink)] shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
                >
                  <div className="flex shrink-0 items-center gap-3 border-b border-[color:var(--border-ink)] bg-gradient-to-r from-[color:var(--mint-50)] to-[color:var(--lavender-100)] px-5 py-3 sm:px-7">
                    <span
                      className={cn(
                        smallLabel,
                        "shrink-0 text-[color:var(--lavender-800)]",
                      )}
                    >
                      Demo 2 · Watch Reading
                    </span>
                    <span className="min-w-0 truncate text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                      {courseTitle}
                    </span>
                    <button
                      type="button"
                      aria-label="Close animated reading demo"
                      onClick={() => setOpen(false)}
                      className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[color:var(--color-ink-muted)] hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]"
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

                  <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 sm:px-7 sm:pt-6">
                    <h2
                      ref={titleRef}
                      id={`${id}-title`}
                      tabIndex={-1}
                      className="text-[length:var(--text-xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)] outline-none"
                    >
                      See Reading in action
                    </h2>
                    <p id={`${id}-description`} className="sr-only">
                      From the first question to your final reflection. Watch,
                      pause, or explore any step.
                    </p>

                    <div className="mt-5 overflow-hidden rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--mint-50)]">
                      <div className="flex items-center gap-2 border-b border-[color:var(--border-ink)] px-4 py-2.5">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full bg-[color:var(--mint-500)]"
                        />
                        <span className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-muted)]">
                          {reading
                            ? READING_EXAMPLE.title
                            : chapterIndex === 4
                              ? "Your reading record"
                              : "Course reading list"}
                        </span>
                        <span className="ml-auto text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                          Example
                        </span>
                      </div>

                      <div
                        className="relative h-[300px] overflow-hidden"
                        aria-live="off"
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {chapterIndex === 0 && (
                            <motion.div
                              key="choose"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.2 }}
                              className="absolute inset-0 flex flex-col justify-center p-5 sm:px-12"
                            >
                              <div className={smallLabel}>
                                Ready when you are
                              </div>
                              <h3 className="mt-2 text-[length:var(--text-lg)] font-semibold">
                                Pick a text. Start a conversation.
                              </h3>
                              <motion.div
                                animate={{
                                  scale: !reduceMotion && time > 2 ? 0.985 : 1,
                                }}
                                className={cn(
                                  "mt-5 flex items-center gap-4 rounded-[var(--radius)] border bg-[color:var(--surface-strong)] p-5 shadow-sm transition-colors",
                                  time > 1.5
                                    ? "border-[color:var(--mint-500)]"
                                    : "border-[color:var(--border-ink)]",
                                )}
                              >
                                <span
                                  aria-hidden="true"
                                  className="flex h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-[color:var(--lavender-100)] text-[color:var(--lavender-800)]"
                                >
                                  <svg
                                    width="22"
                                    height="26"
                                    viewBox="0 0 22 26"
                                    fill="none"
                                  >
                                    <path
                                      d="M5 6h12M5 12h12M5 18h7"
                                      stroke="currentColor"
                                      strokeWidth="1.5"
                                      strokeLinecap="round"
                                    />
                                  </svg>
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[length:var(--text-sm)] font-semibold">
                                    {READING_EXAMPLE.title}
                                  </div>
                                  <div className="mt-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                                    2 questions · Ready to read
                                  </div>
                                </div>
                                <span className="text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)]">
                                  Start →
                                </span>
                              </motion.div>
                            </motion.div>
                          )}

                          {reading && (
                            <motion.div
                              key="reading"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.2 }}
                              className="absolute inset-0 grid sm:grid-cols-[0.85fr_1.15fr]"
                            >
                              <div
                                className={cn(
                                  "overflow-y-auto border-r border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] p-5",
                                  chapterIndex !== 2 && "hidden sm:block",
                                )}
                              >
                                <div className="flex justify-between gap-3">
                                  <span className={smallLabel}>The text</span>
                                  <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                                    Page 1
                                  </span>
                                </div>
                                <h3 className="mt-5 font-serif text-[length:var(--text-lg)] font-semibold">
                                  {READING_EXAMPLE.title}
                                </h3>
                                <p
                                  className={cn(
                                    "mt-3 rounded-lg p-2 font-serif text-[length:var(--text-xs)] leading-[1.85] transition-colors",
                                    citationActive &&
                                      "bg-[color:var(--lavender-100)] ring-1 ring-[color:var(--lavender-400)]",
                                  )}
                                >
                                  {READING_EXAMPLE.passage}
                                </p>
                              </div>
                              <div
                                className={cn(
                                  "overflow-y-auto p-3 sm:p-5",
                                  chapterIndex === 2 && "hidden sm:block",
                                )}
                              >
                                <div
                                  className={cn(
                                    smallLabel,
                                    "text-[color:var(--lavender-800)]",
                                  )}
                                >
                                  {takingPosition
                                    ? "Your view"
                                    : "Yen GPT asks"}
                                </div>
                                <p className="mt-2 text-[length:var(--text-sm)] leading-relaxed font-medium">
                                  {takingPosition
                                    ? READING_EXAMPLE.positionQuestion
                                    : READING_EXAMPLE.question}
                                </p>
                                {time >= answerStart && (
                                  <motion.div
                                    key={takingPosition ? "position" : "answer"}
                                    initial={{
                                      opacity: 0,
                                      y: reduceMotion ? 0 : 5,
                                    }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{
                                      duration: reduceMotion ? 0 : 0.2,
                                    }}
                                    className="mt-3 rounded-[var(--radius-sm)] border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] p-3"
                                  >
                                    <span
                                      className={cn(
                                        smallLabel,
                                        "text-[color:var(--mint-700)]",
                                      )}
                                    >
                                      You
                                    </span>
                                    <p className="mt-1 min-h-5 text-[length:var(--text-xs)] leading-relaxed">
                                      {typed(
                                        sampleAnswer,
                                        time - answerStart,
                                        answerDuration,
                                      )}
                                      {time < answerStart + answerDuration && (
                                        <span
                                          aria-hidden="true"
                                          className="ml-0.5 inline-block h-3 w-px bg-[color:var(--mint-500)]"
                                        />
                                      )}
                                    </p>
                                  </motion.div>
                                )}
                                {time >= replyStart && (
                                  <motion.div
                                    key={
                                      takingPosition
                                        ? "position-reply"
                                        : "reply"
                                    }
                                    initial={{
                                      opacity: 0,
                                      y: reduceMotion ? 0 : 5,
                                    }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{
                                      duration: reduceMotion ? 0 : 0.2,
                                    }}
                                    className="mt-3 rounded-r-[var(--radius-sm)] border-l-2 border-[color:var(--lavender-400)] bg-[color:var(--lavender-100)] p-3"
                                  >
                                    <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                                      {takingPosition
                                        ? READING_EXAMPLE.positionFollowUp
                                        : READING_EXAMPLE.followUp}
                                    </p>
                                    {!takingPosition && (
                                      <span
                                        className={cn(
                                          "mt-2 inline-flex rounded-full px-2.5 py-1 text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]",
                                          citationActive
                                            ? "bg-[color:var(--surface-strong)] ring-2 ring-[color:var(--lavender-400)]"
                                            : "bg-[color:var(--surface-2)]",
                                        )}
                                      >
                                        Page 1 ↗
                                      </span>
                                    )}
                                  </motion.div>
                                )}
                              </div>
                            </motion.div>
                          )}

                          {chapterIndex === 4 && (
                            <motion.div
                              key="record"
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.2 }}
                              className="absolute inset-0 overflow-y-auto p-3 sm:p-7"
                            >
                              <h3 className="text-[length:var(--text-lg)] font-semibold">
                                What you worked out
                              </h3>
                              <div className="mt-3 grid gap-2 sm:grid-cols-3 sm:gap-3">
                                {[
                                  [
                                    "You established",
                                    "The author values both access to information and a shared space to use it.",
                                  ],
                                  [
                                    "You took a position",
                                    "A physical space can make it easier to exchange ideas and ask for help.",
                                  ],
                                  [
                                    "Go back to",
                                    "What does a shared space offer that might be harder to find online?",
                                  ],
                                ].map(([label, description], index) => (
                                  <motion.div
                                    key={label}
                                    initial={{
                                      opacity: reduceMotion ? 1 : 0,
                                      y: reduceMotion ? 0 : 6,
                                    }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{
                                      duration: reduceMotion ? 0 : 0.3,
                                      delay: reduceMotion ? 0 : index * 0.2,
                                    }}
                                    className="rounded-[var(--radius)] border border-[color:var(--border-ink)] bg-[color:var(--surface-strong)] p-2 sm:p-4"
                                  >
                                    <div
                                      className={cn(
                                        smallLabel,
                                        index === 1
                                          ? "text-[color:var(--lavender-800)]"
                                          : "text-[color:var(--mint-700)]",
                                      )}
                                    >
                                      {label}
                                    </div>
                                    <p className="mt-1 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                                      {description}
                                    </p>
                                  </motion.div>
                                ))}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    <div className="flex min-h-[76px] items-start gap-3 py-4">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[color:var(--lavender-100)] text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]"
                      >
                        {chapterIndex + 1}
                      </span>
                      <div>
                        <h3 className="text-[length:var(--text-sm)] font-semibold">
                          {chapter.label}
                        </h3>
                        <p className="mt-1 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                          {chapter.caption}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 border-t border-[color:var(--border-ink)] bg-[color:var(--surface-soft)] px-5 py-4 sm:px-7">
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setPlaying((value) => !value)}
                        aria-label={
                          playing ? "Pause animation" : "Play animation"
                        }
                      >
                        {playing ? "Pause" : "Play"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setTime(0);
                          setPlaying(true);
                        }}
                      >
                        Replay
                      </Button>
                      <span className="ml-auto font-mono text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] tabular-nums">
                        {timestamp(time)} / {timestamp(DURATION)}
                      </span>
                    </div>
                    <nav
                      aria-label="Animation chapters"
                      className="mt-3 grid grid-cols-5 gap-2"
                    >
                      {CHAPTERS.map((item, index) => (
                        <button
                          type="button"
                          key={item.label}
                          onClick={() => seek(item.start)}
                          aria-label={item.label}
                          aria-current={
                            index === chapterIndex ? "step" : undefined
                          }
                          className={cn(
                            "rounded-full px-1 py-1.5 text-[length:var(--text-2xs)] transition-colors focus-visible:outline-2 focus-visible:outline-[color:var(--lavender-400)]",
                            index === chapterIndex
                              ? "bg-[color:var(--lavender-100)] font-semibold text-[color:var(--lavender-800)]"
                              : "text-[color:var(--color-ink-subtle)] hover:bg-[color:var(--surface-2)]",
                          )}
                        >
                          <span className="sm:hidden">{index + 1}</span>
                          <span className="hidden sm:inline">
                            {
                              [
                                "Choose",
                                "Respond",
                                "Revisit",
                                "Your view",
                                "Reflect",
                              ][index]
                            }
                          </span>
                        </button>
                      ))}
                    </nav>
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
