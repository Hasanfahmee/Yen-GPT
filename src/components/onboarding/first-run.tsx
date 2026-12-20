"use client";

import { motion } from "framer-motion";

import { LinkButton } from "@/components/ui/button";
import { fadeUp, staggerContainer } from "@/lib/motion";

import { SampleProblemChips } from "./sample-problems";

const LOOP_STEPS = [
  "Choose a topic and goal",
  "Work through focused questions",
  "Keep a proof of your thinking",
];

export function FirstRunPanel() {
  return (
    <motion.section
      variants={staggerContainer(0.08)}
      initial="hidden"
      animate="visible"
      className="glass flex flex-col gap-6 rounded-[var(--radius-lg)] p-[var(--space-6)]"
    >
      <motion.header variants={fadeUp} className="flex flex-col gap-2">
        <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
          Start here
        </div>
        <h2 className="text-[length:var(--text-xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
          Pick a problem. Feel how it works.
        </h2>
        <p
          className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]"
          style={{ maxWidth: "var(--reading-max)" }}
        >
          Grab a sample below or bring your own. Yen GPT asks, you think.
        </p>
      </motion.header>

      <motion.div variants={fadeUp}>
        <SampleProblemChips />
      </motion.div>

      <motion.div variants={fadeUp}>
        <SessionJourney />
      </motion.div>

      <motion.div variants={fadeUp}>
        <LinkButton href="/session/new">
          Start with your own problem
          <ArrowGlyph />
        </LinkButton>
      </motion.div>
    </motion.section>
  );
}

function SessionJourney() {
  return (
    <div className="flex flex-col gap-3">
      <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
        A little structure for your next idea
      </span>
      <ol className="relative flex flex-col gap-3 sm:flex-row sm:gap-3">
        {LOOP_STEPS.map((name) => (
          <li
            key={name}
            className="relative flex items-center gap-3 sm:flex-1 sm:flex-col sm:items-start sm:gap-2"
          >
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--mint-500)]"
            />
            <span className="text-[length:var(--text-2xs)] leading-snug font-medium text-[color:var(--color-ink-muted)]">
              {name}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ArrowGlyph() {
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
