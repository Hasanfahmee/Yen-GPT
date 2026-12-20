"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { CourseStats } from "@/lib/server/courses";

import {
  deleteCourseAction,
  regenerateJoinCodeAction,
  setCourseStatusAction,
  setRestrictedAction,
  updateDetailsAction,
} from "./actions";
import type { ManagedCourse } from "./course-manage";

const sectionClass =
  "glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]";

const headingClass =
  "text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]";

const explainerClass =
  "leading-relaxed text-[color:var(--color-ink-muted)] text-[length:var(--text-xs)]";

const inputClass =
  "w-full rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]";

export function OverviewTab({
  course,
  stats,
  isOwner,
}: {
  course: ManagedCourse;
  stats: CourseStats;
  isOwner: boolean;
}) {
  const router = useRouter();

  const [title, setTitle] = useState(course.title);
  const [description, setDescription] = useState(course.description);
  const [savedDetails, setSavedDetails] = useState({
    title: course.title,
    description: course.description,
  });
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsSaved, setDetailsSaved] = useState(false);

  const [joinCode, setJoinCode] = useState(course.joinCode);
  const [joinUrl, setJoinUrl] = useState(`/join/${course.joinCode}`);
  const [copied, setCopied] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);

  const [restricted, setRestricted] = useState(course.restricted);
  const [restricting, setRestricting] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(
      () => setJoinUrl(`${window.location.origin}/join/${joinCode}`),
      0,
    );
    return () => clearTimeout(t);
  }, [joinCode]);

  async function saveDetails(e: React.FormEvent) {
    e.preventDefault();
    if (savingDetails) return;
    const nextDetails = {
      title: title.trim(),
      description: description.trim(),
    };
    setSavingDetails(true);
    setDetailsSaved(false);
    try {
      const result = await updateDetailsAction(course.id, nextDetails);
      if (result.ok) {
        setSavedDetails(nextDetails);
        setTitle(nextDetails.title);
        setDescription(nextDetails.description);
        setDetailsSaved(true);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not save. Please try again.");
    } finally {
      setSavingDetails(false);
    }
  }

  async function copyJoinLink() {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy the link.");
    }
  }

  async function rotateCode() {
    if (rotating) return;
    setRotating(true);
    try {
      const result = await regenerateJoinCodeAction(course.id);
      if (result.ok) {
        setJoinCode(result.joinCode);
        setConfirmRotate(false);
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not rotate the link.");
    } finally {
      setRotating(false);
    }
  }

  async function toggleRestricted() {
    if (restricting) return;
    const next = !restricted;
    setRestricting(true);
    setRestricted(next);
    try {
      const result = await setRestrictedAction(course.id, next);
      if (!result.ok) {
        setRestricted(!next);
        toast.error(result.error);
      }
    } catch {
      setRestricted(!next);
      toast.error("Could not update the setting.");
    } finally {
      setRestricting(false);
    }
  }

  async function deleteForever() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      const result = await deleteCourseAction(course.id);
      if ("error" in result) {
        toast.error(result.error);
        setDeleteBusy(false);
        setConfirmDelete(false);
        return;
      }
      router.push("/courses");
    } catch {
      toast.error("Could not delete the course. Please try again.");
      setDeleteBusy(false);
      setConfirmDelete(false);
    }
  }

  async function changeStatus() {
    if (statusBusy) return;
    setStatusBusy(true);
    const next = course.status === "active" ? "archived" : "active";
    try {
      const result = await setCourseStatusAction(course.id, next);
      if (result.ok) {
        setConfirmStatus(false);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not update the course.");
    } finally {
      setStatusBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="course-stats-heading" className={sectionClass}>
        <h2 id="course-stats-heading" className={headingClass}>
          At a glance
        </h2>
        <p className={explainerClass}>
          See how the class is using the course this week.
        </p>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <StatTile label="Students" value={stats.students} />
          <StatTile
            label="Active this week"
            value={stats.activeStudentsThisWeek}
          />
          <StatTile label="Chats started" value={stats.chats} />
          <StatTile label="Messages this week" value={stats.messagesThisWeek} />
          <StatTile label="Readings finished" value={stats.readingsFinished} />
          <StatTile label="Students reading" value={stats.readingStudents} />
        </dl>
      </section>

      <section
        aria-labelledby="course-details-heading"
        className={sectionClass}
      >
        <h2 id="course-details-heading" className={headingClass}>
          Details
        </h2>
        <form
          onSubmit={(e) => void saveDetails(e)}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-2">
            <label
              htmlFor="course-edit-title"
              className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]"
            >
              Title
            </label>
            <input
              id="course-edit-title"
              value={title}
              disabled={savingDetails}
              onChange={(e) => {
                setTitle(e.target.value);
                setDetailsSaved(false);
              }}
              maxLength={120}
              minLength={3}
              required
              className={inputClass}
            />
          </div>
          <div className="flex flex-col gap-2">
            <label
              htmlFor="course-edit-description"
              className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]"
            >
              Description for students
            </label>
            <textarea
              id="course-edit-description"
              value={description}
              disabled={savingDetails}
              onChange={(e) => {
                setDescription(e.target.value);
                setDetailsSaved(false);
              }}
              maxLength={2000}
              className={`${inputClass} min-h-[90px] resize-y`}
            />
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={savingDetails}
              disabled={
                title.trim().length < 3 ||
                (title.trim() === savedDetails.title &&
                  description.trim() === savedDetails.description)
              }
            >
              Save details
            </Button>
            {detailsSaved && (
              <span
                role="status"
                className="text-[length:var(--text-xs)] text-[color:var(--mint-700)]"
              >
                Saved
              </span>
            )}
          </div>
        </form>
      </section>

      <section aria-labelledby="course-join-heading" className={sectionClass}>
        <h2 id="course-join-heading" className={headingClass}>
          Student access
        </h2>
        <p className={explainerClass}>
          Share this link with your students. Rotating it kills the old link
          without touching anyone who already joined.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 py-2.5 text-[length:var(--text-xs)] text-[color:var(--color-ink)]">
            {joinUrl}
          </code>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void copyJoinLink()}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setConfirmRotate(true)}
          >
            Rotate
          </Button>
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={restricted}
            disabled={restricting}
            onChange={() => void toggleRestricted()}
            className="mt-0.5 h-4 w-4 accent-[color:var(--mint-700)]"
          />
          <span className="flex flex-col gap-0.5">
            <span className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
              Invite-only join link
            </span>
            <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
              When on, the link only works for emails you added on the Students
              tab.
            </span>
          </span>
        </label>
        <span role="status" className="sr-only">
          {restricting ? "Saving student access setting" : ""}
        </span>
      </section>

      <section aria-labelledby="course-danger-heading" className={sectionClass}>
        <h2
          id="course-danger-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--lavender-800)]"
        >
          {course.status === "active" ? "Archive" : "Reactivate"}
        </h2>
        <p className={explainerClass}>
          {course.status === "active"
            ? "Archiving hides the course from students and pauses course chats. Materials and members are kept, and you can reactivate any time."
            : "Reactivating makes the course visible to students again."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => setConfirmStatus(true)}
          >
            {course.status === "active"
              ? "Archive course"
              : "Reactivate course"}
          </Button>
          {course.status === "archived" && isOwner && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmDelete(true)}
            >
              Delete permanently
            </Button>
          )}
        </div>
      </section>

      <ConfirmDialog
        open={confirmRotate}
        title="Rotate the join link?"
        description={
          <p>
            The current link stops working immediately. Students who already
            joined keep their access.
          </p>
        }
        confirmLabel="Rotate link"
        busy={rotating}
        onConfirm={() => void rotateCode()}
        onCancel={() => {
          if (!rotating) setConfirmRotate(false);
        }}
      />

      <ConfirmDialog
        open={confirmStatus}
        title={
          course.status === "active"
            ? "Archive this course?"
            : "Reactivate this course?"
        }
        description={
          course.status === "active" ? (
            <p>
              Students lose access until you reactivate. Nothing is deleted.
            </p>
          ) : (
            <p>The course becomes visible to its students again.</p>
          )
        }
        confirmLabel={
          course.status === "active" ? "Archive course" : "Reactivate"
        }
        busy={statusBusy}
        onConfirm={() => void changeStatus()}
        onCancel={() => {
          if (!statusBusy) setConfirmStatus(false);
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this course permanently?"
        description={
          <p>
            {course.title}, its materials, roster, and invites are removed for
            good and its files are deleted from storage. Students keep their
            chat transcripts, which become regular chats. This cannot be undone.
          </p>
        }
        confirmLabel="Delete course"
        busy={deleteBusy}
        onConfirm={() => void deleteForever()}
        onCancel={() => {
          if (!deleteBusy) setConfirmDelete(false);
        }}
      />
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3 sm:p-4">
      <dt className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]">
        {label}
      </dt>
      <dd className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]">
        {value}
      </dd>
    </div>
  );
}
