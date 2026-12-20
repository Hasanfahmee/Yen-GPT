"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import type {
  CourseRole,
  PendingInvite,
  RosterEntry,
} from "@/lib/server/courses";

import {
  addInvitesAction,
  removeInstructorAction,
  removeInviteAction,
  removeStudentAction,
  setMemberRoleAction,
} from "./actions";

const sectionClass =
  "glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]";

const headingClass =
  "text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]";

export function StudentsTab({
  courseId,
  ownerId,
  isOwner,
  members,
  invites,
}: {
  courseId: string;
  ownerId: string;
  // Who instructs is the owner's call, so co-instructors never see these.
  isOwner: boolean;
  members: RosterEntry[];
  invites: PendingInvite[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<RosterEntry | null>(null);
  const [removing, setRemoving] = useState(false);
  const [roleTarget, setRoleTarget] = useState<RosterEntry | null>(null);
  const [roleBusy, setRoleBusy] = useState(false);

  // Teaching team first, then the class, each newest first.
  const ordered = [...members].sort((a, b) => {
    if (a.userId === ownerId) return -1;
    if (b.userId === ownerId) return 1;
    if (a.role === b.role) return 0;
    return a.role === "instructor" ? -1 : 1;
  });
  const instructorCount = members.filter((m) => m.role === "instructor").length;
  const studentCount = members.filter((m) => m.role === "student").length;

  async function addEmails(e: React.FormEvent) {
    e.preventDefault();
    if (adding || draft.trim().length === 0) return;
    setAdding(true);
    try {
      const result = await addInvitesAction(courseId, draft);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setDraft("");
      const parts = [
        `Invited ${result.added} ${result.added === 1 ? "email" : "emails"}.`,
      ];
      if (result.invalid > 0) parts.push(`${result.invalid} looked invalid.`);
      if (result.overflow)
        parts.push("Some were dropped: this course is full.");
      toast.success(parts.join(" "));
      router.refresh();
    } catch {
      toast.error("Could not add those emails.");
    } finally {
      setAdding(false);
    }
  }

  async function confirmRemove() {
    if (!removeTarget || removing) return;
    const wasInstructor = removeTarget.role === "instructor";
    setRemoving(true);
    try {
      const result = wasInstructor
        ? await removeInstructorAction(courseId, removeTarget.id)
        : await removeStudentAction(courseId, removeTarget.id);
      if (result.ok) {
        setRemoveTarget(null);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error(
        wasInstructor
          ? "Could not remove that instructor."
          : "Could not remove that student.",
      );
    } finally {
      setRemoving(false);
    }
  }

  async function confirmRoleChange() {
    if (!roleTarget || roleBusy) return;
    const next: CourseRole =
      roleTarget.role === "instructor" ? "student" : "instructor";
    setRoleBusy(true);
    try {
      const result = await setMemberRoleAction(courseId, roleTarget.id, next);
      if (result.ok) {
        setRoleTarget(null);
        toast.success(
          next === "instructor"
            ? "They can now manage this course."
            : "They are back to being a student here.",
        );
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Could not change that role.");
    } finally {
      setRoleBusy(false);
    }
  }

  async function dropInvite(invite: PendingInvite) {
    try {
      const result = await removeInviteAction(courseId, invite.id);
      if (result.ok) router.refresh();
      else toast.error(result.error);
    } catch {
      toast.error("Could not remove that invite.");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="students-add-heading" className={sectionClass}>
        <h2 id="students-add-heading" className={headingClass}>
          Invite students
        </h2>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          Paste emails separated by commas, spaces, or new lines. Invited
          students join automatically the next time they sign in, or instantly
          through your join link.
        </p>
        {isOwner && (
          <p className="text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-subtle)]">
            Adding a colleague to teach with you? Invite them here first, then
            make them an instructor from the members list below.
          </p>
        )}
        <form
          onSubmit={(e) => void addEmails(e)}
          className="flex flex-col gap-3"
        >
          <label htmlFor="students-add-emails" className="sr-only">
            Student emails
          </label>
          <textarea
            id="students-add-emails"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={"maria@university.edu\njonas@university.edu"}
            className="min-h-[90px] w-full resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            loading={adding}
            disabled={draft.trim().length === 0}
            className="self-start"
          >
            Add to course
          </Button>
        </form>
      </section>

      {invites.length > 0 && (
        <section
          aria-labelledby="students-pending-heading"
          className={sectionClass}
        >
          <h2 id="students-pending-heading" className={headingClass}>
            Waiting to join ({invites.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {invites.map((i) => (
              <li
                key={i.id}
                className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] py-2 pr-2 pl-3"
              >
                <span className="min-w-0 flex-1 truncate text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                  {i.email}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void dropInvite(i)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        aria-labelledby="students-roster-heading"
        className={sectionClass}
      >
        <h2 id="students-roster-heading" className={headingClass}>
          Members ({members.length})
        </h2>
        <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
          {studentCount} {studentCount === 1 ? "student" : "students"} &middot;{" "}
          {instructorCount}{" "}
          {instructorCount === 1 ? "instructor" : "instructors"}
        </p>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          {isOwner
            ? "Instructors see everything you see: materials, readings, guidance, and how the class is doing. Only you can delete the course or change who instructs it."
            : `You are one of ${instructorCount} ${
                instructorCount === 1 ? "instructor" : "instructors"
              } here. The course owner decides who else instructs.`}
        </p>
        {studentCount === 0 && (
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            No students have joined yet. Invite them above or share the course
            link from Overview.
          </p>
        )}
        {members.length > 0 && (
          <ul className="flex flex-col gap-2">
            {ordered.map((m) => {
              const owner = m.userId === ownerId;
              return (
                <li
                  key={m.id}
                  className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 py-2 sm:flex-row sm:items-center"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
                      {m.displayName ?? m.email}
                    </span>
                    {m.displayName && (
                      <span className="truncate text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                        {m.email}
                      </span>
                    )}
                  </span>
                  {/* Badge and actions travel together, so a narrow screen
                      drops them below the name as one block instead of
                      scattering them around it. */}
                  <span className="flex shrink-0 flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold",
                        m.role === "instructor"
                          ? "bg-[color:var(--mint-100)] text-[color:var(--mint-700)]"
                          : "bg-[color:var(--surface-2)] text-[color:var(--color-ink-muted)]",
                      )}
                    >
                      {owner
                        ? "Owner"
                        : m.role === "instructor"
                          ? "Instructor"
                          : "Student"}
                    </span>
                    {/* The owner's own row carries no controls: demoting or
                        removing them would leave a course whose owner cannot
                        be recognised on the roster. */}
                    {!owner && isOwner && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setRoleTarget(m)}
                      >
                        {m.role === "instructor"
                          ? "Make student"
                          : "Make instructor"}
                      </Button>
                    )}
                    {!owner && (m.role === "student" || isOwner) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setRemoveTarget(m)}
                      >
                        Remove
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={removeTarget !== null}
        title={
          removeTarget?.role === "instructor"
            ? "Remove this instructor?"
            : "Remove this student?"
        }
        description={
          removeTarget?.role === "instructor" ? (
            <p>
              {removeTarget?.email} loses access to the course and everything in
              it. Materials they uploaded and questions they wrote stay.
            </p>
          ) : (
            <p>
              {removeTarget?.email} loses access to the course and its chat
              grounding. Their existing chats stay theirs, but stop using course
              materials.
            </p>
          )
        }
        confirmLabel={
          removeTarget?.role === "instructor"
            ? "Remove instructor"
            : "Remove student"
        }
        busy={removing}
        onConfirm={() => void confirmRemove()}
        onCancel={() => {
          if (!removing) setRemoveTarget(null);
        }}
      />

      <ConfirmDialog
        open={roleTarget !== null}
        title={
          roleTarget?.role === "instructor"
            ? "Make them a student again?"
            : "Make them an instructor?"
        }
        description={
          roleTarget?.role === "instructor" ? (
            <p>
              {roleTarget?.email} keeps access to the course but loses the
              management tabs. Anything they set up stays as it is.
            </p>
          ) : (
            <p>
              {roleTarget?.email} will be able to edit materials, readings, and
              guidance, and to see how every student is doing. They will not be
              able to delete the course or change who else instructs it.
            </p>
          )
        }
        confirmLabel={
          roleTarget?.role === "instructor" ? "Make student" : "Make instructor"
        }
        busy={roleBusy}
        onConfirm={() => void confirmRoleChange()}
        onCancel={() => {
          if (!roleBusy) setRoleTarget(null);
        }}
      />
    </div>
  );
}
