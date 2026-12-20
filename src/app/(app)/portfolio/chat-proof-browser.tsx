"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";

export type ChatProofLibraryEntry = {
  id: string;
  title: string;
  summary: string;
  searchText: string;
  createdAt: string;
  version: number;
  contributionCount: number;
  evidenceCount: number;
};

export function ChatProofBrowser({
  proofs,
}: {
  proofs: ChatProofLibraryEntry[];
}) {
  const searchId = useId();
  const sortId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const search = proofs.length > 3 ? query.trim().toLocaleLowerCase() : "";
  const filtered = proofs
    .filter((proof) => proof.searchText.toLocaleLowerCase().includes(search))
    .sort((a, b) => {
      const newestFirst = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return (
        (sort === "newest" ? newestFirst : -newestFirst) ||
        a.id.localeCompare(b.id)
      );
    });

  function clearSearch() {
    setQuery("");
    searchRef.current?.focus();
  }

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="chat-proofs-heading"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2
            id="chat-proofs-heading"
            className="flex items-center gap-2.5 text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
          >
            Chat proofs
            <span className="rounded-full border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-2.5 py-0.5 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)] tabular-nums">
              {proofs.length}
            </span>
          </h2>
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            Your reasoning, saved with evidence. Only visible to you.
          </p>
        </div>
        {proofs.length > 1 && (
          <div className="flex items-center gap-2">
            <label
              htmlFor={sortId}
              className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]"
            >
              Sort by
            </label>
            <select
              id={sortId}
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="min-h-11 rounded-xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-3 text-[length:var(--text-xs)] text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
            >
              <option value="newest">Newest saved</option>
              <option value="oldest">Oldest saved</option>
            </select>
          </div>
        )}
      </div>
      {proofs.length > 3 && (
        <div className="flex flex-col gap-2">
          <label htmlFor={searchId} className="sr-only">
            Search chat proofs
          </label>
          <div className="flex items-center gap-2 rounded-xl border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-3 focus-within:ring-2 focus-within:ring-[color:var(--mint-500)]">
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              className="shrink-0 text-[color:var(--color-ink-subtle)]"
            >
              <circle
                cx="10.5"
                cy="10.5"
                r="6.5"
                stroke="currentColor"
                strokeWidth="1.7"
              />
              <path
                d="m16 16 4.5 4.5"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
            <input
              ref={searchRef}
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search titles and reasoning…"
              className="min-h-11 min-w-0 flex-1 bg-transparent text-base text-[color:var(--color-ink)] outline-none placeholder:text-[color:var(--color-ink-subtle)] sm:text-[length:var(--text-sm)]"
            />
            {query && (
              <button
                type="button"
                onClick={clearSearch}
                className="min-h-11 shrink-0 rounded px-1 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
              >
                Clear search
              </button>
            )}
          </div>
          <p
            role="status"
            className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
          >
            {search
              ? `${filtered.length} of ${proofs.length} proofs match`
              : `${proofs.length} saved proofs`}
          </p>
        </div>
      )}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-5 py-10 text-center">
          <h3 className="text-[length:var(--text-sm)] font-semibold">
            {search ? "No matching proofs" : "No chat proofs yet"}
          </h3>
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            {search
              ? "Try another word from a title or your reasoning."
              : "Save a proof from a chat to revisit it here."}
          </p>
          {search && (
            <button
              type="button"
              onClick={clearSearch}
              className="mt-1 min-h-11 rounded-full bg-[color:var(--button-bg)] px-4 text-[length:var(--text-xs)] font-semibold text-[color:var(--button-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
            >
              Show all proofs
            </button>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filtered.map((proof) => {
            const { contributionCount, evidenceCount } = proof;
            return (
              <li key={proof.id} className="min-w-0">
                <Link
                  href={`/proof/chat/${proof.id}`}
                  className="glass group flex h-full min-w-0 flex-col gap-4 rounded-[var(--radius-lg)] p-5 transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                    <time dateTime={proof.createdAt}>
                      Saved{" "}
                      {new Date(proof.createdAt).toLocaleDateString("en-AU", {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                        timeZone: "UTC",
                      })}
                    </time>
                    <span className="rounded-full bg-[color:var(--surface-2)] px-2 py-1">
                      Version {proof.version}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col gap-2">
                    <h3 className="line-clamp-2 text-[length:var(--text-base)] leading-snug font-semibold break-words text-[color:var(--color-ink)]">
                      {proof.title}
                    </h3>
                    <p className="line-clamp-2 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                      {proof.summary}
                    </p>
                  </div>
                  <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                    {contributionCount}{" "}
                    {contributionCount === 1 ? "contribution" : "contributions"}{" "}
                    <span aria-hidden="true">·</span> {evidenceCount} evidence{" "}
                    {evidenceCount === 1 ? "excerpt" : "excerpts"}
                  </p>
                  <span className="flex items-center justify-between border-t border-[color:var(--border-soft)] pt-3 text-[length:var(--text-xs)] font-semibold text-[color:var(--mint-700)]">
                    Open proof{" "}
                    <span
                      aria-hidden="true"
                      className="transition-transform group-hover:translate-x-1"
                    >
                      →
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
