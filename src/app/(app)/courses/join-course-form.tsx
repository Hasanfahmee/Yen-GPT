"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";

function extractCode(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.includes("/"))
    return trimmed.length <= 32 ? trimmed.toLowerCase() : "";
  try {
    const url = new URL(trimmed);
    const code =
      url.pathname.match(/\/join\/([^/]+)\/?$/)?.[1]?.toLowerCase() ?? "";
    return code.length <= 32 ? code : "";
  } catch {
    return "";
  }
}

export function JoinCourseForm() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const code = extractCode(value);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!code) {
          setError("Enter a valid join code or course link.");
          return;
        }
        router.push(`/join/${encodeURIComponent(code)}`);
      }}
      className="flex w-full flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-left">
        <label
          htmlFor="course-join-code"
          className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]"
        >
          Join code or link
        </label>
        <input
          id="course-join-code"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError("");
          }}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "course-join-error" : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={256}
          placeholder="Paste the link from your instructor"
          className="h-11 w-full rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:ring-2 focus:ring-[color:var(--lavender-400)] focus:outline-none"
        />
      </div>
      <Button
        type="submit"
        variant="secondary"
        disabled={!value.trim()}
        className="shrink-0"
      >
        View course
      </Button>
      {error && (
        <p
          id="course-join-error"
          role="alert"
          className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)] sm:basis-full"
        >
          {error}
        </p>
      )}
    </form>
  );
}
