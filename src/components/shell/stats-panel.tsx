"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";

import {
  easeOutCurve,
  fadeUp,
  springSnappy,
  staggerContainer,
} from "@/lib/motion";
import { cn } from "@/lib/utils";

export type StatsData = {
  currentStreak: number;
  completedSessions: number;
  weekActivity: boolean[];
};

const eyebrowClass =
  "text-[length:var(--text-2xs)] font-semibold uppercase tracking-[0.18em] text-[color:var(--color-ink-subtle)]";

const bigNumberClass =
  "text-[length:var(--text-xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)] tabular-nums";

export function StatsPanel({
  stats,
  variant = "panel",
  className,
}: {
  stats: StatsData;
  variant?: "panel" | "row";
  className?: string;
}) {
  const isRow = variant === "row";
  const cardClass = cn(
    "glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-[var(--space-5)]",
    isRow && "w-[240px] shrink-0 snap-start",
  );

  return (
    <motion.div
      variants={staggerContainer(0.07)}
      initial="hidden"
      animate="visible"
      aria-label="Your practice"
      className={cn(
        isRow
          ? "hide-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1"
          : "flex flex-col gap-4",
        className,
      )}
    >
      {!isRow && (
        <motion.div variants={fadeUp} className={eyebrowClass}>
          Your practice
        </motion.div>
      )}

      <motion.section variants={fadeUp} className={cardClass}>
        <span className={eyebrowClass}>Streak</span>
        <div className="flex items-baseline gap-1.5">
          <CountUp value={stats.currentStreak} className={bigNumberClass} />
          <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            {stats.currentStreak === 1 ? "day" : "days"}
          </span>
        </div>
        <WeekDots days={stats.weekActivity} />
        <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          Last 7 days
        </span>
      </motion.section>

      <motion.section variants={fadeUp} className={cardClass}>
        <span className={eyebrowClass}>Totals</span>
        <dl className="flex flex-col gap-2">
          <TotalRow
            label="Guided sessions completed"
            value={stats.completedSessions}
          />
        </dl>
      </motion.section>
    </motion.div>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
        {label}
      </dt>
      <dd className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)] tabular-nums">
        <CountUp value={value} />
      </dd>
    </div>
  );
}

function CountUp({
  value,
  format,
  className,
}: {
  value: number;
  format?: (v: number) => string;
  className?: string;
}) {
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) =>
    format ? format(v) : Math.round(v).toString(),
  );

  useEffect(() => {
    const controls = animate(mv, value, {
      duration: 0.8,
      ease: easeOutCurve,
    });
    return () => controls.stop();
  }, [mv, value]);

  return <motion.span className={className}>{text}</motion.span>;
}

function WeekDots({ days }: { days: boolean[] }) {
  const activeCount = days.filter(Boolean).length;
  return (
    <div className="flex items-center gap-1.5">
      <span className="sr-only">
        Completed a session on {activeCount} of the last 7 days.
      </span>
      {days.map((active, i) => {
        const isToday = i === days.length - 1;
        return (
          <motion.span
            key={i}
            aria-hidden="true"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ ...springSnappy, delay: 0.15 + i * 0.06 }}
            className={cn(
              "h-2.5 w-2.5 rounded-full",
              active
                ? "bg-[color:var(--mint-500)]"
                : "border border-[color:var(--border-ink)] bg-white/45",
              isToday && "ring-2 ring-[color:var(--mint-500)]/35",
            )}
          />
        );
      })}
    </div>
  );
}
