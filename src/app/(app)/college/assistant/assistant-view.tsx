"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { ASSISTANT_STARTERS } from "@/lib/college";
import type { CollegeAnswer } from "@/lib/server/college/answer";
import { cn } from "@/lib/utils";

type Msg =
  | { role: "user"; content: string }
  | ({ role: "assistant"; content: string } & Pick<
      CollegeAnswer,
      "status" | "sources" | "contacts"
    >);

function AnswerText({ text }: { text: string }) {
  const parts = text.split(/(\[\d{1,3}\])/g);
  return (
    <p className="text-[length:var(--text-sm)] leading-relaxed whitespace-pre-wrap text-[color:var(--color-ink)]">
      {parts.map((p, i) => {
        const m = /^\[(\d{1,3})\]$/.exec(p);
        return m ? (
          <sup
            key={i}
            className="mx-0.5 rounded bg-[var(--mint-100)] px-1 text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]"
          >
            {m[1]}
          </sup>
        ) : (
          <span key={i}>{p}</span>
        );
      })}
    </p>
  );
}

export function AssistantView({
  initialQuestion,
  topic,
}: {
  initialQuestion: string;
  topic: string | null;
}) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState(initialQuestion);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  async function ask(question: string) {
    const q = question.trim();
    if (q.length < 3 || busy) return;
    setBusy(true);
    setError(null);
    const history = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setDraft("");
    try {
      const res = await fetch("/api/college/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          history,
          topic: topic ?? undefined,
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(data?.error?.message ?? "Could not get an answer.");
      }
      const data = (await res.json()) as CollegeAnswer;
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.answer,
          status: data.status,
          sources: data.sources,
          contacts: data.contacts,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
      setTimeout(
        () =>
          endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }),
        50,
      );
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {messages.length === 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-[length:var(--text-xs)] font-semibold text-[color:var(--color-ink-subtle)]">
            Try one of these
          </p>
          <div className="flex flex-wrap gap-2">
            {ASSISTANT_STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void ask(s)}
                className="rounded-full border border-[color:var(--border-soft)] bg-[var(--surface-soft)] px-3.5 py-2 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)] hover:bg-[var(--surface-2)] hover:text-[color:var(--color-ink)]"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      <ol aria-live="polite" className="flex flex-col gap-5">
        {messages.map((m, i) =>
          m.role === "user" ? (
            <li
              key={i}
              className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-[var(--lavender-100)] px-4 py-3 text-[length:var(--text-sm)] text-[color:var(--lavender-800)]"
            >
              {m.content}
            </li>
          ) : (
            <li
              key={i}
              className={cn(
                "flex max-w-[92%] flex-col gap-3 border-l-2 py-1 pl-4",
                m.status === "answered"
                  ? "border-[var(--mint-300)]"
                  : "border-[var(--lavender-300)]",
              )}
            >
              <AnswerText text={m.content} />
              {m.sources.length > 0 && (
                <ul className="flex flex-col gap-2" aria-label="Sources">
                  {m.sources.map((s) => (
                    <li
                      key={s.n}
                      className="rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[var(--surface-soft)] p-3"
                    >
                      <a
                        href={s.href}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] hover:underline"
                      >
                        [{s.n}] {s.typeLabel}: {s.title}
                        {s.location ? `, ${s.location}` : ""}
                      </a>
                      <details className="mt-1">
                        <summary className="cursor-pointer text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                          Show the passage
                        </summary>
                        <p className="mt-1 text-[length:var(--text-2xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                          {s.excerpt}
                        </p>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
              {m.status !== "answered" && m.contacts.length > 0 && (
                <div className="flex flex-col gap-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                  <span className="font-semibold text-[color:var(--color-ink)]">
                    Who to ask
                  </span>
                  {m.contacts.map((c) => (
                    <span key={c.name}>
                      {c.name}
                      {c.phone ? ` · ${c.phone}` : ""}
                      {c.email ? ` · ${c.email}` : ""}
                      {c.hours ? ` · ${c.hours}` : ""}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ),
        )}
        {busy && (
          <li
            role="status"
            className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]"
          >
            Searching the college documents...
          </li>
        )}
      </ol>
      {error && (
        <p
          role="alert"
          className="text-[length:var(--text-xs)] text-[color:var(--lavender-800)]"
        >
          {error}
        </p>
      )}
      <div ref={endRef} />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft);
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="ask" className="sr-only">
          Your question
        </label>
        <textarea
          id="ask"
          rows={2}
          maxLength={500}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void ask(draft);
            }
          }}
          placeholder="e.g. What is the fine for losing an ID card?"
          className="min-h-[56px] flex-1 resize-y rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]"
        />
        <Button type="submit" loading={busy} disabled={draft.trim().length < 3}>
          Ask
        </Button>
      </form>
      <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
        Check important dates and amounts against the linked source. The
        assistant cannot see your personal records.
      </p>
    </div>
  );
}
