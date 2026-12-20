"use client";

import { useId, useState } from "react";
import type { AdminUsageSnapshot } from "@/lib/server/admin";
import { cn } from "@/lib/utils";

type Metric = "aiRequests" | "tokens" | "activeUsers" | "messages";
const METRICS: { key: Metric; label: string; description: string }[] = [
  {
    key: "aiRequests",
    label: "AI requests",
    description: "Includes attempted AI requests and embeddings.",
  },
  {
    key: "tokens",
    label: "Tokens",
    description: "Recorded input and output tokens across AI requests.",
  },
  {
    key: "activeUsers",
    label: "Active users",
    description:
      "Distinct users with AI activity. Daily counts do not add up to the weekly total.",
  },
  {
    key: "messages",
    label: "Chat messages",
    description: "Saved user and assistant messages.",
  },
];
const fullNumber = new Intl.NumberFormat("en-AU");
const compactNumber = new Intl.NumberFormat("en-AU", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const dayName = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  timeZone: "UTC",
});
const dateName = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const longDate = new Intl.DateTimeFormat("en-AU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const updatedTime = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});
function comparison(current: number, previous: number) {
  if (previous === 0)
    return current === 0
      ? "No change · both periods 0"
      : `+${fullNumber.format(current)} · previously 0`;
  const change = current - previous;
  if (change === 0) return "No change";
  const percent = Math.abs((change / previous) * 100);
  return `${change > 0 ? "↑" : "↓"} ${percent < 0.1 ? "<0.1" : fullNumber.format(Math.round(percent * 10) / 10)}% vs prior week`;
}
function bytes(value: number) {
  if (value < 1024) return `${fullNumber.format(value)} B`;
  if (value < 1024 ** 2) return `${compactNumber.format(value / 1024)} KB`;
  if (value < 1024 ** 3) return `${compactNumber.format(value / 1024 ** 2)} MB`;
  return `${compactNumber.format(value / 1024 ** 3)} GB`;
}

export function AdminOverview({ usage }: { usage: AdminUsageSnapshot }) {
  const id = useId();
  const [metric, setMetric] = useState<Metric>("aiRequests");
  const availableDays = usage.week.days.filter((day) => !day.isFuture);
  const [selectedDate, setSelectedDate] = useState<string | null>(
    availableDays.at(-1)?.date ?? null,
  );
  const selected =
    availableDays.find((day) => day.date === selectedDate) ??
    availableDays.at(-1);
  const selectedMetric = METRICS.find((entry) => entry.key === metric)!;
  const max = Math.max(1, ...availableDays.map((day) => day[metric]));
  const todayDate = usage.generatedAt.slice(0, 10);
  const today = [
    usage.aiCallsToday,
    usage.tokensToday,
    usage.activeUsersToday,
    usage.messagesToday,
  ];
  const totals = [
    {
      label: "Registered users",
      value: fullNumber.format(usage.totalUsers),
      note: `${fullNumber.format(usage.newUsersThisWeek)} joined this week`,
    },
    {
      label: "Chats",
      value: fullNumber.format(usage.totalChats),
      note: `${fullNumber.format(usage.courseChats)} course chats`,
    },
    {
      label: "Guided sessions",
      value: fullNumber.format(usage.totalSessions),
      note: `${fullNumber.format(usage.completedSessions)} completed`,
    },
    {
      label: "Active courses",
      value: fullNumber.format(usage.activeCourses),
      note: `${fullNumber.format(usage.courseMembers)} memberships`,
    },
    {
      label: "Course materials",
      value: bytes(usage.courseStorageBytes),
      note: "Stored files",
    },
    {
      label: "Chat uploads",
      value: bytes(usage.chatStorageBytes),
      note: "Stored files",
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby={`${id}-today`}
        className="rounded-[var(--radius-lg)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-5 sm:p-6"
      >
        <h2
          id={`${id}-today`}
          className="mb-4 text-[length:var(--text-sm)] font-semibold"
        >
          Today{" "}
          <span className="ml-1 font-normal text-[color:var(--color-ink-subtle)]">
            · since midnight UTC
          </span>
        </h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
          {METRICS.map((entry, index) => (
            <div key={entry.key}>
              <dt className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                {entry.label}
              </dt>
              <dd
                className="mt-1 text-[length:var(--text-lg)] font-semibold tabular-nums"
                title={fullNumber.format(today[index])}
              >
                {compactNumber.format(today[index])}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section
        aria-labelledby={`${id}-week`}
        className="overflow-hidden rounded-[var(--radius-lg)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
          <div className="flex flex-col gap-1">
            <h2
              id={`${id}-week`}
              className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]"
            >
              This week at a glance
            </h2>
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
              Week of {dateName.format(new Date(usage.week.start))} ·
              Monday–Sunday · UTC
            </p>
          </div>
          <span className="rounded-full border border-[color:var(--border-soft)] px-3 py-1 text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
            Week to date
          </span>
        </div>
        <div
          role="group"
          aria-label="Weekly metric"
          className="grid grid-cols-2 gap-2 p-4 sm:gap-3 sm:p-6 lg:grid-cols-4"
        >
          {METRICS.map((entry) => (
            <button
              key={entry.key}
              type="button"
              aria-pressed={metric === entry.key}
              aria-label={`Show ${entry.label.toLowerCase()} trend`}
              aria-describedby={`${id}-metric-${entry.key}`}
              onClick={() => setMetric(entry.key)}
              className={cn(
                "flex min-w-0 flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)] sm:p-4",
                metric === entry.key
                  ? "border-transparent bg-[color:var(--button-bg)] text-[color:var(--button-ink)]"
                  : "border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] text-[color:var(--color-ink)] hover:bg-[color:var(--surface-2)]",
              )}
            >
              <span className="text-[length:var(--text-xs)] font-medium">
                {entry.label}
              </span>
              <span id={`${id}-metric-${entry.key}`} className="sr-only">
                This week: {fullNumber.format(usage.week.current[entry.key])}.
                Previous comparable period:{" "}
                {fullNumber.format(usage.week.previous[entry.key])}.
              </span>
              <span
                className="text-[26px] leading-none font-semibold tracking-tight tabular-nums sm:text-[30px]"
                title={fullNumber.format(usage.week.current[entry.key])}
              >
                {compactNumber.format(usage.week.current[entry.key])}
              </span>
              <span
                className={cn(
                  "text-[11px] leading-relaxed tabular-nums",
                  metric === entry.key
                    ? "opacity-85"
                    : "text-[color:var(--color-ink-subtle)]",
                )}
              >
                {comparison(
                  usage.week.current[entry.key],
                  usage.week.previous[entry.key],
                )}
              </span>
            </button>
          ))}
        </div>
        <div className="px-5 pb-5 sm:px-6 sm:pb-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[length:var(--text-sm)] font-semibold">
              {selectedMetric.label} by day
            </h3>
            <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              Select a day for its exact count
            </span>
          </div>
          <div
            role="group"
            aria-label={`${selectedMetric.label} by day`}
            className="grid grid-cols-7 gap-1 rounded-xl border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] px-2 pt-4 pb-2 sm:gap-3 sm:px-4"
          >
            {usage.week.days.map((day) => {
              const active = day.date === selected?.date;
              const label = `${longDate.format(new Date(day.date))}: ${day.isFuture ? "upcoming" : `${fullNumber.format(day[metric])} ${metric === "aiRequests" ? "AI requests" : selectedMetric.label.toLowerCase()}`}`;
              return (
                <button
                  key={day.date}
                  type="button"
                  disabled={day.isFuture}
                  aria-label={label}
                  aria-pressed={active && !day.isFuture}
                  aria-describedby={`${id}-day-detail`}
                  onClick={() => setSelectedDate(day.date)}
                  onFocus={() => setSelectedDate(day.date)}
                  onKeyDown={(event) => {
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        event.key,
                      )
                    )
                      return;
                    event.preventDefault();
                    const buttons = Array.from(
                      event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                        "button:not(:disabled)",
                      ),
                    );
                    const index = buttons.indexOf(event.currentTarget);
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? buttons.length - 1
                          : Math.max(
                              0,
                              Math.min(
                                buttons.length - 1,
                                index + (event.key === "ArrowLeft" ? -1 : 1),
                              ),
                            );
                    buttons[next]?.focus();
                  }}
                  className={cn(
                    "flex min-w-0 flex-col items-center gap-2 rounded-lg px-1 pb-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]",
                    day.isFuture
                      ? "cursor-default"
                      : "cursor-pointer hover:bg-[color:var(--surface-2)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "text-[10px] tabular-nums sm:text-[length:var(--text-2xs)]",
                      active
                        ? "font-semibold text-[color:var(--color-ink)]"
                        : "text-[color:var(--color-ink-subtle)]",
                    )}
                  >
                    {day.isFuture ? "—" : compactNumber.format(day[metric])}
                  </span>
                  <span
                    aria-hidden="true"
                    className="relative flex h-32 w-full items-end justify-center border-b border-[color:var(--border-soft)] sm:h-40"
                  >
                    {day.isFuture ? (
                      <span className="h-full w-1/2 rounded-t-md border border-dashed border-[color:var(--border-soft)]" />
                    ) : (
                      <span
                        style={{
                          height:
                            day[metric] === 0
                              ? 2
                              : `${Math.max(2, (day[metric] / max) * 100)}%`,
                        }}
                        className={cn(
                          "w-3/4 max-w-14 rounded-t-md transition-[height,background-color] duration-200 motion-reduce:transition-none",
                          active
                            ? "bg-[color:var(--mint-700)]"
                            : "bg-[color:var(--mint-500)]",
                        )}
                      />
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "text-[11px] sm:text-[length:var(--text-xs)]",
                      active
                        ? "font-semibold text-[color:var(--color-ink)]"
                        : "text-[color:var(--color-ink-subtle)]",
                    )}
                  >
                    {dayName.format(new Date(day.date))}
                    {day.date === todayDate && (
                      <span className="mx-auto mt-1 block h-1 w-1 rounded-full bg-[color:var(--mint-500)]" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            id={`${id}-day-detail`}
            role="status"
            aria-atomic="true"
            className="mt-3 flex min-h-10 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[length:var(--text-xs)]"
          >
            <span className="text-[color:var(--color-ink-muted)]">
              {selected
                ? longDate.format(new Date(selected.date))
                : "No recorded days yet"}
              {selected?.date === todayDate && " · today so far"}
            </span>
            {selected && (
              <span className="font-semibold tabular-nums">
                {fullNumber.format(selected[metric])}{" "}
                {metric === "aiRequests"
                  ? "AI requests"
                  : selectedMetric.label.toLowerCase()}
              </span>
            )}
          </div>
          <p className="text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
            {selectedMetric.description} Comparison uses the same elapsed part
            of the previous week. Dashed days are upcoming.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--border-soft)] px-5 py-3 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] sm:px-6">
          <span>All dates and times are UTC.</span>
          <span>
            Updated{" "}
            <time dateTime={usage.generatedAt}>
              {updatedTime.format(new Date(usage.generatedAt))} UTC
            </time>
          </span>
        </div>
      </section>

      <section
        aria-labelledby={`${id}-totals`}
        className="rounded-[var(--radius-lg)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-5 sm:p-6"
      >
        <h2
          id={`${id}-totals`}
          className="mb-4 text-[length:var(--text-sm)] font-semibold"
        >
          All time
        </h2>
        <dl className="grid grid-cols-2 gap-x-5 gap-y-5 sm:grid-cols-3">
          {totals.map((item) => (
            <div key={item.label}>
              <dt className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                {item.label}
              </dt>
              <dd className="mt-1 text-[length:var(--text-lg)] font-semibold tabular-nums">
                {item.value}
              </dd>
              <dd className="mt-0.5 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                {item.note}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
