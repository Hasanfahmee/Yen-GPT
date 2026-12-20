"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { COLLEGE_TOPICS, INFO_FIELDS, NOTICE_KINDS } from "@/lib/college";
import { createClient } from "@/lib/supabase/client";

import {
  saveContactAction,
  saveFaqAction,
  saveInfoAction,
  saveNoticeAction,
  type ActionState,
} from "./actions";

const input =
  "w-full rounded-[var(--radius)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 py-2 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]";
const label =
  "text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]";

function Labelled({
  id,
  text,
  children,
  className,
}: {
  id: string;
  text: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className ?? ""}`}>
      <label htmlFor={id} className={label}>
        {text}
      </label>
      {children}
    </div>
  );
}

function TopicSelect({ id = "topic", value }: { id?: string; value?: string }) {
  return (
    <select
      id={id}
      name="topic"
      defaultValue={value ?? "info"}
      className={input}
    >
      {COLLEGE_TOPICS.map((t) => (
        <option key={t.slug} value={t.slug}>
          {t.label}
        </option>
      ))}
    </select>
  );
}

function Status({ state }: { state: ActionState }) {
  if (!state) return null;
  return (
    <p
      role={state.error ? "alert" : "status"}
      className={`text-[length:var(--text-xs)] ${state.error ? "text-[color:var(--lavender-800)]" : "text-[color:var(--mint-700)]"}`}
    >
      {state.error ?? state.ok}
    </p>
  );
}

function useResetOnSuccess(state: ActionState, editing: boolean) {
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) {
      if (!editing) ref.current?.reset();
      router.refresh();
    }
  }, [state, editing, router]);
  return ref;
}

const iso = (d: Date | string | null | undefined) =>
  d ? new Date(d).toISOString().slice(0, 10) : "";

export function NoticeForm({
  edit,
}: {
  edit?: {
    id: string;
    title: string;
    body: string;
    kind: string;
    topic: string;
    department: string | null;
    pinned: boolean;
    eventDate: Date | null;
    deadline: Date | null;
  };
}) {
  const [state, action, pending] = useActionState(saveNoticeAction, null);
  const ref = useResetOnSuccess(state, Boolean(edit));
  return (
    <form
      ref={ref}
      action={action}
      className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
      key={edit?.id ?? "new"}
    >
      <h3 className="text-[length:var(--text-sm)] font-semibold">
        {edit ? "Edit notice" : "Publish a notice"}
      </h3>
      {edit && <input type="hidden" name="id" value={edit.id} />}
      <Labelled id="n-title" text="Title">
        <input
          id="n-title"
          name="title"
          required
          defaultValue={edit?.title}
          className={input}
        />
      </Labelled>
      <Labelled id="n-body" text="Notice text">
        <textarea
          id="n-body"
          name="body"
          required
          rows={5}
          defaultValue={edit?.body}
          className={input}
        />
      </Labelled>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled id="n-kind" text="Type">
          <select
            id="n-kind"
            name="kind"
            defaultValue={edit?.kind ?? "notice"}
            className={input}
          >
            {NOTICE_KINDS.map((k) => (
              <option key={k.slug} value={k.slug}>
                {k.label}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled id="n-topic" text="Topic">
          <TopicSelect id="n-topic" value={edit?.topic} />
        </Labelled>
        <Labelled id="n-dept" text="Department (optional)">
          <input
            id="n-dept"
            name="department"
            defaultValue={edit?.department ?? ""}
            className={input}
          />
        </Labelled>
        <Labelled id="n-event" text="Event date (optional)">
          <input
            id="n-event"
            type="date"
            name="eventDate"
            defaultValue={iso(edit?.eventDate)}
            className={input}
          />
        </Labelled>
        <Labelled id="n-deadline" text="Deadline (optional)">
          <input
            id="n-deadline"
            type="date"
            name="deadline"
            defaultValue={iso(edit?.deadline)}
            className={input}
          />
        </Labelled>
        <label className="flex items-center gap-2 pt-6 text-[length:var(--text-xs)]">
          <input type="checkbox" name="pinned" defaultChecked={edit?.pinned} />{" "}
          Pin to the top
        </label>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" loading={pending}>
          {edit ? "Save changes" : "Publish"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function FaqForm({
  edit,
}: {
  edit?: { id: string; question: string; answer: string; topic: string };
}) {
  const [state, action, pending] = useActionState(saveFaqAction, null);
  const ref = useResetOnSuccess(state, Boolean(edit));
  return (
    <form
      ref={ref}
      action={action}
      className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
      key={edit?.id ?? "new"}
    >
      <h3 className="text-[length:var(--text-sm)] font-semibold">
        {edit ? "Edit FAQ" : "Add a FAQ"}
      </h3>
      {edit && <input type="hidden" name="id" value={edit.id} />}
      <Labelled id="f-q" text="Question">
        <input
          id="f-q"
          name="question"
          required
          defaultValue={edit?.question}
          className={input}
        />
      </Labelled>
      <Labelled id="f-a" text="Answer">
        <textarea
          id="f-a"
          name="answer"
          required
          rows={4}
          defaultValue={edit?.answer}
          className={input}
        />
      </Labelled>
      <Labelled id="f-t" text="Topic">
        <TopicSelect id="f-t" value={edit?.topic ?? "help"} />
      </Labelled>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" loading={pending}>
          {edit ? "Save changes" : "Add FAQ"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function ContactForm({
  edit,
}: {
  edit?: {
    id: string;
    name: string;
    role: string;
    department: string;
    phone: string;
    email: string;
    location: string;
    hours: string;
    topic: string;
    emergency: boolean;
  };
}) {
  const [state, action, pending] = useActionState(saveContactAction, null);
  const ref = useResetOnSuccess(state, Boolean(edit));
  return (
    <form
      ref={ref}
      action={action}
      className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
      key={edit?.id ?? "new"}
    >
      <h3 className="text-[length:var(--text-sm)] font-semibold">
        {edit ? "Edit contact" : "Add a contact"}
      </h3>
      {edit && <input type="hidden" name="id" value={edit.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled id="c-name" text="Name or desk">
          <input
            id="c-name"
            name="name"
            required
            defaultValue={edit?.name}
            className={input}
          />
        </Labelled>
        <Labelled id="c-role" text="Role">
          <input
            id="c-role"
            name="role"
            defaultValue={edit?.role}
            className={input}
          />
        </Labelled>
        <Labelled id="c-dept" text="Department">
          <input
            id="c-dept"
            name="department"
            defaultValue={edit?.department}
            className={input}
          />
        </Labelled>
        <Labelled id="c-topic" text="Topic">
          <TopicSelect id="c-topic" value={edit?.topic ?? "help"} />
        </Labelled>
        <Labelled id="c-phone" text="Phone">
          <input
            id="c-phone"
            name="phone"
            defaultValue={edit?.phone}
            className={input}
          />
        </Labelled>
        <Labelled id="c-email" text="Email">
          <input
            id="c-email"
            name="email"
            type="email"
            defaultValue={edit?.email}
            className={input}
          />
        </Labelled>
        <Labelled id="c-loc" text="Location">
          <input
            id="c-loc"
            name="location"
            defaultValue={edit?.location}
            className={input}
          />
        </Labelled>
        <Labelled id="c-hours" text="Hours">
          <input
            id="c-hours"
            name="hours"
            defaultValue={edit?.hours}
            className={input}
          />
        </Labelled>
      </div>
      <label className="flex items-center gap-2 text-[length:var(--text-xs)]">
        <input
          type="checkbox"
          name="emergency"
          defaultChecked={edit?.emergency}
        />{" "}
        Emergency contact
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" loading={pending}>
          {edit ? "Save changes" : "Add contact"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function InfoForm({ values }: { values: Record<string, string> }) {
  const [state, action, pending] = useActionState(saveInfoAction, null);
  const ref = useResetOnSuccess(state, true);
  return (
    <form
      ref={ref}
      action={action}
      className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
    >
      <h3 className="text-[length:var(--text-sm)] font-semibold">
        College details
      </h3>
      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        Shown on the overview and searchable. Leave a field empty to remove it.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {INFO_FIELDS.map((f) => (
          <Labelled key={f.key} id={`i-${f.key}`} text={f.label}>
            <textarea
              id={`i-${f.key}`}
              name={f.key}
              rows={2}
              defaultValue={values[f.key] ?? ""}
              className={input}
            />
          </Labelled>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" loading={pending}>
          Save details
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function DocumentUploader() {
  const router = useRouter();
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("Choose a file.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setStage("Preparing upload...");
      const createRes = await fetch("/api/college/manage/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: fd.get("title"),
          topic: fd.get("topic"),
          description: fd.get("description") ?? "",
          fileName: file.name,
          mediaType: file.type || "application/octet-stream",
          sizeBytes: file.size,
          effectiveDate: fd.get("effectiveDate") || null,
        }),
      });
      const created = (await createRes.json()) as {
        id?: string;
        path?: string;
        token?: string;
        error?: { message?: string };
      };
      if (!createRes.ok || !created.id || !created.path || !created.token) {
        throw new Error(
          created.error?.message ?? "Could not start the upload.",
        );
      }

      setStage("Uploading...");
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from("college-documents")
        .uploadToSignedUrl(created.path, created.token, file);
      if (upErr) throw new Error("The upload failed. Try again.");

      setStage("Reading and indexing the document...");
      const finRes = await fetch(
        `/api/college/manage/documents/${created.id}/finalize`,
        { method: "POST" },
      );
      if (!finRes.ok) {
        const data = (await finRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(
          data?.error?.message ?? "Could not process the document.",
        );
      }
      formRef.current?.reset();
      setStage("Done. The document is searchable.");
    } catch (err) {
      setStage(null);
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      className="glass flex flex-col gap-3 rounded-[var(--radius-lg)] p-5"
    >
      <h3 className="text-[length:var(--text-sm)] font-semibold">
        Upload a document
      </h3>
      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        PDF, .txt or .md, up to 25 MB. Only upload material the college has
        authorised for students. Scanned PDFs without a text layer cannot be
        read.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled id="d-title" text="Title">
          <input
            id="d-title"
            name="title"
            required
            minLength={3}
            className={input}
          />
        </Labelled>
        <Labelled id="d-topic" text="Topic">
          <TopicSelect id="d-topic" />
        </Labelled>
        <Labelled id="d-eff" text="Effective date (optional)">
          <input
            id="d-eff"
            type="date"
            name="effectiveDate"
            className={input}
          />
        </Labelled>
        <Labelled id="d-file" text="File">
          <input
            id="d-file"
            type="file"
            name="file"
            required
            accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
            className={input}
          />
        </Labelled>
      </div>
      <Labelled id="d-desc" text="Short description (optional)">
        <input
          id="d-desc"
          name="description"
          maxLength={500}
          className={input}
        />
      </Labelled>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" loading={busy}>
          Upload and index
        </Button>
        {stage && (
          <span
            role="status"
            className="text-[length:var(--text-xs)] text-[color:var(--mint-700)]"
          >
            {stage}
          </span>
        )}
        {error && (
          <span
            role="alert"
            className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
          >
            {error}
          </span>
        )}
      </div>
    </form>
  );
}

export function DocumentActions({
  id,
  status,
}: {
  id: string;
  status: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"reindex" | "delete" | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(kind: "reindex" | "delete") {
    if (busy) return;
    if (
      kind === "delete" &&
      !window.confirm("Delete this document and everything indexed from it?")
    )
      return;
    setBusy(kind);
    setMsg(null);
    try {
      const res = await fetch(
        kind === "delete"
          ? `/api/college/manage/documents/${id}`
          : `/api/college/manage/documents/${id}/finalize`,
        { method: kind === "delete" ? "DELETE" : "POST" },
      );
      if (!res.ok && res.status !== 204) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setMsg(data?.error?.message ?? "Failed.");
      }
    } finally {
      setBusy(null);
      router.refresh();
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="ghost"
        loading={busy === "reindex"}
        onClick={() => void run("reindex")}
      >
        {status === "failed" ? "Retry" : "Re-index"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        loading={busy === "delete"}
        onClick={() => void run("delete")}
      >
        Delete
      </Button>
      {msg && (
        <span
          role="alert"
          className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]"
        >
          {msg}
        </span>
      )}
    </span>
  );
}

export function EmbedButton({ remaining }: { remaining: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    try {
      const res = await fetch("/api/college/manage/reindex", {
        method: "POST",
      });
      const data = (await res.json()) as {
        embedded?: number;
        remaining?: number;
      };
      setMsg(`Embedded ${data.embedded ?? 0}. ${data.remaining ?? 0} left.`);
    } catch {
      setMsg("Failed. Check the AI key.");
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  return (
    <span className="flex items-center gap-3">
      <Button
        size="sm"
        variant="secondary"
        loading={busy}
        onClick={() => void go()}
        disabled={remaining === 0}
      >
        Embed {remaining} missing passage{remaining === 1 ? "" : "s"}
      </Button>
      {msg && (
        <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
          {msg}
        </span>
      )}
    </span>
  );
}
