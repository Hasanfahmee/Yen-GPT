"use client";

import { useState } from "react";
import { motion } from "framer-motion";

import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { fadeUp, staggerContainer } from "@/lib/motion";

import { updateDisplayNameAction } from "./actions";
import { DeleteAccountModal } from "./delete-account-modal";

const sectionHeadingClass =
  "text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]";

const explainerClass =
  "leading-relaxed text-[color:var(--color-ink-muted)] text-[length:var(--text-xs)]";

type SettingsViewProps = {
  name: string | null;
  email: string;
  ownedCourseCount?: number;
};

export function SettingsView({
  name,
  email,
  ownedCourseCount = 0,
}: SettingsViewProps) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportReady, setExportReady] = useState(false);
  const [nameValue, setNameValue] = useState(name ?? "");
  const [savedName, setSavedName] = useState(name ?? "");
  const [savingName, setSavingName] = useState(false);
  const [nameSaved, setNameSaved] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  async function onSaveName(e: React.FormEvent) {
    e.preventDefault();
    if (savingName) return;
    setSavingName(true);
    setNameError(null);
    setNameSaved(false);
    try {
      const result = await updateDisplayNameAction(nameValue);
      if (result.ok) {
        setNameValue(result.name ?? "");
        setSavedName(result.name ?? "");
        setNameSaved(true);
      } else {
        setNameError(result.error);
      }
    } catch {
      setNameError("Could not save your name. Please try again.");
    } finally {
      setSavingName(false);
    }
  }

  async function onExportClick() {
    if (exporting) return;
    setExportError(null);
    setExportReady(false);
    setExporting(true);
    try {
      const res = await fetch("/api/account/export");
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not prepare your export.",
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "qualia-export.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setExportReady(true);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Could not prepare your export.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <motion.div
      variants={staggerContainer()}
      initial="hidden"
      animate="visible"
      className="mx-auto flex w-full max-w-[960px] flex-col gap-6"
    >
      <motion.header variants={fadeUp} className="flex flex-col gap-2">
        <div className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
          Account
        </div>
        <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
          Settings
        </h1>
        <p className="max-w-[62ch] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
          Make Yen GPT yours, choose how it looks, and manage the information
          you&apos;ve created here.
        </p>
      </motion.header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,1fr)]">
        <motion.section
          variants={fadeUp}
          aria-labelledby="settings-profile-heading"
          className="glass flex flex-col gap-5 rounded-[var(--radius-lg)] p-5 sm:p-[var(--space-6)]"
        >
          <h2 id="settings-profile-heading" className={sectionHeadingClass}>
            Profile
          </h2>
          <form onSubmit={onSaveName} className="flex flex-col gap-2.5">
            <label
              htmlFor="settings-display-name"
              className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]"
            >
              Display name
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="settings-display-name"
                type="text"
                autoComplete="name"
                maxLength={60}
                value={nameValue}
                disabled={savingName}
                aria-describedby="settings-name-help"
                onChange={(e) => {
                  setNameValue(e.target.value);
                  setNameSaved(false);
                  setNameError(null);
                }}
                placeholder="How should Yen GPT greet you?"
                className="h-11 min-w-0 flex-1 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-white/75 px-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-white focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none"
              />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                loading={savingName}
                disabled={savedName === nameValue.trim()}
                className="min-w-24"
              >
                Save
              </Button>
              {nameSaved && (
                <span
                  role="status"
                  className="text-[length:var(--text-xs)] text-[color:var(--mint-700)]"
                >
                  Saved
                </span>
              )}
            </div>
            <p id="settings-name-help" className={explainerClass}>
              This name appears in your greeting and may identify your activity
              to instructors in your courses.
            </p>
            {nameError && (
              <p
                role="alert"
                className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
              >
                {nameError}
              </p>
            )}
          </form>
          <div className="flex flex-col gap-1.5 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-4 py-3">
            <div className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]">
              Email
            </div>
            <div className="text-[length:var(--text-sm)] break-all text-[color:var(--color-ink)]">
              {email}
            </div>
          </div>
          <p className={explainerClass}>
            Your sign-in email cannot be changed here.
          </p>
        </motion.section>

        <motion.section
          variants={fadeUp}
          aria-labelledby="settings-appearance-heading"
          className="glass flex flex-col gap-5 rounded-[var(--radius-lg)] p-5 sm:p-[var(--space-6)]"
        >
          <h2 id="settings-appearance-heading" className={sectionHeadingClass}>
            Appearance
          </h2>
          <p className={explainerClass}>
            Pick a theme, or let Yen GPT follow your device. The choice is
            remembered on this browser.
          </p>
          <ThemeToggle className="self-start" />
        </motion.section>
      </div>

      <motion.section
        variants={fadeUp}
        aria-labelledby="settings-data-heading"
        className="glass flex flex-col gap-5 rounded-[var(--radius-lg)] p-5 sm:p-[var(--space-6)]"
      >
        <h2 id="settings-data-heading" className={sectionHeadingClass}>
          Your data
        </h2>
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between">
          <p className={`${explainerClass} max-w-[62ch]`}>
            Get a JSON copy of your profile, guided sessions, chats, and links
            to uploaded files. File links remain valid for one hour.
          </p>
          <Button
            type="button"
            variant="secondary"
            onClick={onExportClick}
            loading={exporting}
            className="w-full shrink-0 sm:w-auto"
          >
            {exporting ? "Preparing download" : "Download my data"}
          </Button>
        </div>
        {exportReady && (
          <p
            role="status"
            className="text-[length:var(--text-xs)] text-[color:var(--mint-700)]"
          >
            Your download has started.
          </p>
        )}
        {exportError && (
          <p
            role="alert"
            className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
          >
            {exportError}
          </p>
        )}
      </motion.section>

      <motion.section
        variants={fadeUp}
        aria-labelledby="settings-danger-heading"
        className="glass flex flex-col gap-5 rounded-[var(--radius-lg)] p-5 sm:p-[var(--space-6)]"
        style={{ borderColor: "var(--lavender-300)" }}
      >
        <h2
          id="settings-danger-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--lavender-800)]"
        >
          Danger zone
        </h2>
        <p className={explainerClass}>
          Deleting your account removes every session, chat, message, and
          uploaded file. It happens immediately and cannot be undone. Export
          your data first if you want to keep a copy.
        </p>
        {ownedCourseCount > 0 && (
          <p className={explainerClass}>
            You own {ownedCourseCount}{" "}
            {ownedCourseCount === 1 ? "course" : "courses"}. Deleting your
            account also removes{" "}
            {ownedCourseCount === 1 ? "that course" : "those courses"},
            including materials and students&apos; reading records. Ask an
            administrator to transfer ownership first if the courses should stay
            available.
          </p>
        )}
        <Button
          type="button"
          variant="subtle"
          onClick={() => setDeleteOpen(true)}
          className="w-full sm:w-auto sm:self-start"
        >
          Delete account and all data
        </Button>
      </motion.section>

      <DeleteAccountModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        ownedCourseCount={ownedCourseCount}
      />
    </motion.div>
  );
}
