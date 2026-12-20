"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";

import type {
  CourseGuidance,
  CourseReading,
  CourseStats,
  PendingInvite,
  RosterEntry,
} from "@/lib/server/courses";
import { subjectLabel } from "@/lib/subjects";
import { cn } from "@/lib/utils";

import type { MaterialItem } from "./materials-tab";
import { OverviewTab } from "./overview-tab";
import type { ReadingMaterialItem } from "./reading-tab";
import { StartChatButton } from "./start-chat-button";

const StudentsTab = dynamic(
  () => import("./students-tab").then((module) => module.StudentsTab),
  {
    loading: () => <TabLoading label="students" />,
  },
);
const MaterialsTab = dynamic(
  () => import("./materials-tab").then((module) => module.MaterialsTab),
  {
    loading: () => <TabLoading label="materials" />,
  },
);
const GuidanceTab = dynamic(
  () => import("./guidance-tab").then((module) => module.GuidanceTab),
  {
    loading: () => <TabLoading label="guidance" />,
  },
);
const ReadingTab = dynamic(
  () => import("./reading-tab").then((module) => module.ReadingTab),
  {
    loading: () => <TabLoading label="readings" />,
  },
);

function TabLoading({ label }: { label: string }) {
  return (
    <p
      role="status"
      className="py-6 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]"
    >
      Loading {label}…
    </p>
  );
}

export type ManagedCourse = {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  subjectSlug: string;
  joinCode: string;
  restricted: boolean;
  status: string;
  guidance: CourseGuidance;
  reading: CourseReading;
};

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "students", label: "Students" },
  { key: "materials", label: "Materials" },
  { key: "guidance", label: "Guidance" },
  { key: "reading", label: "Reading" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export function CourseManage({
  course,
  viewerId,
  roster,
  stats,
  materials,
  readingMaterials,
}: {
  course: ManagedCourse;
  // Gates the controls only the owner may use.
  viewerId: string;
  roster: { members: RosterEntry[]; invites: PendingInvite[] };
  stats: CourseStats;
  materials: MaterialItem[];
  readingMaterials: ReadingMaterialItem[];
}) {
  const [tab, setTab] = useState<TabKey>("overview");
  const [visited, setVisited] = useState<ReadonlySet<TabKey>>(
    () => new Set(["overview"]),
  );
  const isOwner = course.ownerId === viewerId;
  const readyMaterials = materials.filter(
    (material) => material.status === "ready",
  ).length;

  function selectTab(next: TabKey) {
    setVisited((current) => new Set([...current, next]));
    setTab(next);
  }

  function onTabKeyDown(e: React.KeyboardEvent) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const idx = TABS.findIndex((t) => t.key === tab);
    const next =
      e.key === "Home"
        ? TABS[0]
        : e.key === "End"
          ? TABS[TABS.length - 1]
          : TABS[
              (idx + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) %
                TABS.length
            ];
    selectTab(next.key);
    document.getElementById(`course-tabbtn-${next.key}`)?.focus();
  }

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
      <header className="flex flex-col gap-4">
        <Link
          href="/courses"
          className="self-start text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-subtle)] underline-offset-4 hover:text-[color:var(--color-ink)] hover:underline"
        >
          &larr; All courses
        </Link>
        <div className="flex items-center gap-2">
          <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
            {subjectLabel(course.subjectSlug)}
          </span>
          {course.status === "archived" && (
            <span className="rounded-full bg-[color:var(--surface-2)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)]">
              Archived
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em] text-[color:var(--color-ink)]">
            {course.title}
          </h1>
          {course.status === "active" && (
            <StartChatButton courseId={course.id} variant="secondary" size="sm">
              Open course chat
            </StartChatButton>
          )}
        </div>
        {course.description && (
          <p className="max-w-[66ch] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            {course.description}
          </p>
        )}
        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
          {roster.members.length}{" "}
          {roster.members.length === 1 ? "member" : "members"} &middot;{" "}
          {readyMaterials} ready {readyMaterials === 1 ? "file" : "files"}
        </p>
      </header>

      {course.status === "archived" && (
        <div
          role="status"
          className="rounded-[var(--radius-md)] border border-[color:var(--lavender-300)] bg-[color:var(--lavender-100)] px-4 py-3 text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
        >
          This course is archived. Students cannot open it. Use Overview to
          reactivate it when you are ready.
        </div>
      )}

      <div
        role="tablist"
        aria-label="Course sections"
        onKeyDown={onTabKeyDown}
        className="glass-soft flex w-full gap-0.5 overflow-x-auto rounded-[var(--radius-lg)] p-1 sm:w-fit sm:rounded-full"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`course-tabbtn-${t.key}`}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            aria-controls={`course-tab-${t.key}`}
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => selectTab(t.key)}
            className={cn(
              "shrink-0 rounded-full px-3.5 py-2 text-[length:var(--text-xs)] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--lavender-500)]",
              tab === t.key
                ? "bg-[color:var(--surface-strong)] text-[color:var(--color-ink)] shadow-sm"
                : "text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink)]",
            )}
          >
            {t.label}
            {t.key === "students" && (
              <span className="ml-1.5 text-[color:var(--color-ink-subtle)]">
                {roster.members.length}
              </span>
            )}
            {t.key === "materials" && (
              <span className="ml-1.5 text-[color:var(--color-ink-subtle)]">
                {materials.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {TABS.map((t) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`course-tab-${t.key}`}
          aria-labelledby={`course-tabbtn-${t.key}`}
          hidden={tab !== t.key}
          tabIndex={0}
        >
          {t.key === "overview" && visited.has(t.key) && (
            <OverviewTab course={course} stats={stats} isOwner={isOwner} />
          )}
          {t.key === "students" && visited.has(t.key) && (
            <StudentsTab
              courseId={course.id}
              ownerId={course.ownerId}
              isOwner={isOwner}
              members={roster.members}
              invites={roster.invites}
            />
          )}
          {t.key === "materials" && visited.has(t.key) && (
            <MaterialsTab courseId={course.id} materials={materials} />
          )}
          {t.key === "guidance" && visited.has(t.key) && (
            <GuidanceTab courseId={course.id} initial={course.guidance} />
          )}
          {t.key === "reading" && visited.has(t.key) && (
            <ReadingTab
              courseId={course.id}
              initial={course.reading}
              materials={readingMaterials}
              preparingCount={
                materials.filter(
                  (m) => m.kind === "reading" && m.status === "processing",
                ).length
              }
              failedCount={
                materials.filter(
                  (m) => m.kind === "reading" && m.status === "failed",
                ).length
              }
              onOpenMaterials={() => selectTab("materials")}
            />
          )}
        </div>
      ))}
    </div>
  );
}
