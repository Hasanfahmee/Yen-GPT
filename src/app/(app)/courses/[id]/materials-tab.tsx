"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export type MaterialKind = "reference" | "reading";

export type MaterialItem = {
  id: string;
  fileName: string;
  mediaType: string;
  sizeBytes: number;
  kind: MaterialKind;
  status: string;
  error: string | null;
  chunkCount: number;
};

type PumpProgress = {
  status: "processing" | "ready" | "failed";
  embedded: number;
  total: number;
  // Set while reading-mode generation runs after embedding, so the pill can
  // say what is happening instead of sitting on a stale chunk count.
  phase?: string;
  error?: string | null;
  retryAfterMs?: number;
};

const PHASE_LABEL: Record<string, string> = {
  brief: "Reading the document",
  "questions-comprehension": "Writing questions",
  "questions-judgment": "Writing discussion questions",
  busy: "Processing",
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function inferMediaType(file: File): string | null {
  if (file.type === "application/pdf") return "application/pdf";
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".md") || name.endsWith(".markdown")) {
    return "text/markdown";
  }
  if (name.endsWith(".txt") || file.type === "text/plain") return "text/plain";
  if (file.type === "text/markdown") return "text/markdown";
  return null;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return data?.error?.message ?? fallback;
}

async function hashFile(file: File): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await file.arrayBuffer(),
    );
    return [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

type TestResult = { file: string; page: number | null; snippet: string };

export function MaterialsTab({
  courseId,
  materials,
}: {
  courseId: string;
  materials: MaterialItem[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const readingInputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [progressById, setProgressById] = useState<
    Record<string, PumpProgress>
  >({});
  const [pumpingIds, setPumpingIds] = useState<ReadonlySet<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<MaterialItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testQuery, setTestQuery] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState<TestResult[] | null>(null);
  const autoResumedRef = useRef(false);
  const readyReferences = materials.filter(
    (m) => m.kind === "reference" && m.status === "ready",
  ).length;
  const processingCount = materials.filter(
    (m) => m.status === "processing",
  ).length;

  useEffect(() => {
    if (autoResumedRef.current) return;
    autoResumedRef.current = true;
    const stuck = materials.filter((m) => m.status === "processing");
    if (stuck.length === 0) return;
    const t = setTimeout(() => {
      for (const m of stuck) void pump(m.id);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setPumping(id: string, on: boolean) {
    setPumpingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function pump(materialId: string) {
    setPumping(materialId, true);
    try {
      for (let i = 0; i < 400; i++) {
        const res = await fetch(
          `/api/course/${courseId}/material/${materialId}/process`,
          { method: "POST" },
        );
        if (!res.ok) {
          toast.error(
            await readError(res, "Processing hit a snag. You can retry."),
          );
          return;
        }
        const p = (await res.json()) as PumpProgress;
        setProgressById((prev) => ({ ...prev, [materialId]: p }));
        if (p.status !== "processing") {
          if (p.status === "failed" && p.error) toast.error(p.error);
          return;
        }
        if (p.retryAfterMs) {
          await new Promise((resolve) => setTimeout(resolve, p.retryAfterMs));
        }
      }
      toast.error("This file is very large. Press Resume to keep going.");
    } catch {
      toast.error(
        "Could not continue processing this file. Check your connection and press Resume.",
      );
    } finally {
      setPumping(materialId, false);
      router.refresh();
    }
  }

  // Returns the new material id so the caller can queue processing, or null if
  // this file did not make it into storage.
  async function uploadOne(
    file: File,
    kind: MaterialKind,
  ): Promise<string | null> {
    const mediaType = inferMediaType(file);
    if (!mediaType) {
      toast.error(
        `${file.name}: only PDF, plain text, and Markdown work here.`,
      );
      return null;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error(`${file.name}: files can be up to 50 MB each.`);
      return null;
    }

    setUploading(file.name);
    const contentHash = await hashFile(file);
    const signRes = await fetch(`/api/course/${courseId}/material`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fileName: file.name,
        mediaType,
        sizeBytes: file.size,
        kind,
        ...(contentHash ? { contentHash } : {}),
      }),
    });
    if (!signRes.ok) {
      toast.error(await readError(signRes, `Could not start ${file.name}.`));
      return null;
    }
    const { materialId, path, token } = (await signRes.json()) as {
      materialId: string;
      path: string;
      token: string;
    };

    const supabase = createClient();
    const uploadBody =
      file.type === mediaType ? file : new Blob([file], { type: mediaType });
    const { error } = await supabase.storage
      .from("course-materials")
      .uploadToSignedUrl(path, token, uploadBody);
    if (error) {
      // Turn the failed attempt into a server-side tombstone so its still-live
      // token remains quota-accounted until cleanup.
      await fetch(`/api/course/${courseId}/material/${materialId}/finalize`, {
        method: "POST",
      }).catch(() => null);
      toast.error(`${file.name} failed to upload. Check your connection.`);
      return null;
    }
    let finalizeRes: Response | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      finalizeRes = await fetch(
        `/api/course/${courseId}/material/${materialId}/finalize`,
        { method: "POST" },
      );
      if (finalizeRes.status !== 503) break;
      await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
    }
    if (!finalizeRes || !finalizeRes.ok) {
      toast.error(
        finalizeRes
          ? await readError(finalizeRes, `${file.name} could not be verified.`)
          : `${file.name} could not be verified.`,
      );
      return null;
    }
    return materialId;
  }

  async function handleFiles(
    list: FileList | null | undefined,
    kind: MaterialKind,
  ) {
    const files = list ? Array.from(list) : [];
    if (files.length === 0 || uploading) return;

    // Finalize each direct-to-storage upload before signing the next one. This
    // reconciles its worst-case quota reservation to the trusted object size.
    const queued: string[] = [];
    try {
      for (const file of files) {
        const id = await uploadOne(file, kind);
        if (id) queued.push(id);
      }
    } catch {
      toast.error("The upload failed. Please try again.");
    } finally {
      setUploading(null);
    }

    if (queued.length === 0) return;
    router.refresh();
    for (const id of queued) {
      await pump(id);
    }
  }

  async function runRetrievalTest(e: React.FormEvent) {
    e.preventDefault();
    if (testing || testQuery.trim().length < 3) return;
    setTesting(true);
    setTestResults(null);
    try {
      const res = await fetch(`/api/course/${courseId}/retrieval-test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: testQuery.trim() }),
      });
      if (!res.ok) {
        toast.error(await readError(res, "Retrieval test failed."));
        return;
      }
      const data = (await res.json()) as { results: TestResult[] };
      setTestResults(data.results);
    } catch {
      toast.error("Retrieval test failed.");
    } finally {
      setTesting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/course/${courseId}/material/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        toast.error(await readError(res, "Could not delete that file."));
        return;
      }
      setDeleteTarget(null);
      router.refresh();
    } catch {
      toast.error("Could not delete that file.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="materials-upload-heading"
        className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]"
      >
        <h2
          id="materials-upload-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
        >
          Upload materials
        </h2>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          Choose where each file belongs. Reference files ground course chats;
          reading files become individual sessions with questions.
        </p>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] p-4">
            <div className="flex flex-col gap-1">
              <span className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
                Reference material
              </span>
              <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                Textbooks, lecture notes, problem set guides. Yen GPT reads
                these once and grounds every course chat in the most relevant
                passages.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              className="hidden"
              onChange={(e) => {
                void handleFiles(e.target.files, "reference");
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={uploading !== null}
              onClick={() => fileInputRef.current?.click()}
              className="self-start"
            >
              {uploading ? `Uploading ${uploading}` : "Add reference material"}
            </Button>
          </div>

          <div className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[color:var(--lavender-300)] bg-[color:var(--lavender-100)]/40 p-4">
            <div className="flex flex-col gap-1">
              <span className="text-[length:var(--text-sm)] font-semibold text-[color:var(--color-ink)]">
                Reading
              </span>
              <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
                One article or case study a student works through on its own.
                Yen GPT reads it and writes questions for that specific text.
                These are kept out of course chat, so a reading is discussed in
                reading mode rather than answered in passing.
              </p>
            </div>
            <input
              ref={readingInputRef}
              type="file"
              multiple
              accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
              className="hidden"
              onChange={(e) => {
                void handleFiles(e.target.files, "reading");
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={uploading !== null}
              onClick={() => readingInputRef.current?.click()}
              className="self-start"
            >
              {uploading ? `Uploading ${uploading}` : "Add readings"}
            </Button>
          </div>
        </div>

        <p className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          PDF, plain text, or Markdown, up to 50 MB each. Scanned image PDFs
          without a text layer are not supported yet.
        </p>
      </section>

      <section
        aria-labelledby="materials-list-heading"
        className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]"
      >
        <h2
          id="materials-list-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
        >
          Files ({materials.length})
        </h2>
        {processingCount > 0 && (
          <p
            role="status"
            className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]"
          >
            {processingCount} {processingCount === 1 ? "file is" : "files are"}{" "}
            still processing. This page will update as they become ready.
          </p>
        )}
        {materials.length === 0 ? (
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            Nothing uploaded yet. Course chats work without materials, but they
            cannot cite your content until you add some.
          </p>
        ) : (
          <ul className="flex flex-col gap-2" aria-live="polite">
            {materials.map((m) => {
              const live = progressById[m.id];
              const status = live?.status ?? m.status;
              const embedded = live?.embedded ?? null;
              const total = live?.total ?? m.chunkCount;
              const pumping = pumpingIds.has(m.id);
              return (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] px-3 py-2"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]">
                      {m.fileName}
                    </span>
                    <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                      {formatBytes(m.sizeBytes)}
                      {status === "ready" && total > 0 && (
                        <> &middot; {total} passages</>
                      )}
                    </span>
                    {status === "failed" && (live?.error ?? m.error) && (
                      <span className="text-[length:var(--text-2xs)] text-[color:var(--lavender-800)]">
                        {live?.error ?? m.error}
                      </span>
                    )}
                  </span>

                  {m.kind === "reading" && (
                    <span className="shrink-0 rounded-full bg-[color:var(--lavender-100)] px-2 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]">
                      Reading
                    </span>
                  )}

                  <StatusPill
                    status={status}
                    embedded={embedded}
                    total={total}
                    pumping={pumping}
                    phase={live?.phase}
                  />

                  {status === "processing" && !pumping && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void pump(m.id)}
                    >
                      Resume
                    </Button>
                  )}
                  {status === "failed" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void pump(m.id)}
                    >
                      Retry
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setDeleteTarget(m)}
                  >
                    Delete
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="materials-test-heading"
        className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]"
      >
        <h2
          id="materials-test-heading"
          className="text-[length:var(--text-base)] font-semibold text-[color:var(--color-ink)]"
        >
          Test a question
        </h2>
        <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
          See exactly which passages Yen GPT would pull from your materials for
          a given question. Students never see this.
        </p>
        {readyReferences === 0 && (
          <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
            Add a reference file and wait for it to finish processing before
            testing a question.
          </p>
        )}
        <form
          onSubmit={(e) => void runRetrievalTest(e)}
          className="flex flex-wrap items-center gap-2"
        >
          <label htmlFor="materials-test-query" className="sr-only">
            Test question
          </label>
          <input
            id="materials-test-query"
            value={testQuery}
            onChange={(e) => setTestQuery(e.target.value)}
            maxLength={500}
            placeholder="How do I find equilibrium points?"
            className="h-11 min-w-0 flex-1 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-4 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:bg-[color:var(--surface-strong)] focus:ring-2 focus:ring-[color:var(--lavender-400)]/60 focus:outline-none md:text-[length:var(--text-sm)]"
          />
          <Button
            type="submit"
            variant="secondary"
            size="md"
            loading={testing}
            disabled={testQuery.trim().length < 3 || readyReferences === 0}
          >
            Test retrieval
          </Button>
        </form>
        {testResults !== null &&
          (testResults.length === 0 ? (
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
              No passages matched. Either the materials do not cover this, or
              the files are still processing.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {testResults.map((r, i) => (
                <li
                  key={i}
                  className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-3"
                >
                  <span className="text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]">
                    {r.file}
                    {r.page !== null && <> &middot; page {r.page}</>}
                  </span>
                  <span className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
                    {r.snippet}
                  </span>
                </li>
              ))}
            </ul>
          ))}
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this file?"
        description={
          <p>
            {deleteTarget?.fileName} and everything Yen GPT learned from it are
            permanently removed from the course. This cannot be undone.
          </p>
        }
        confirmLabel="Delete file"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}

function StatusPill({
  status,
  embedded,
  total,
  pumping,
  phase,
}: {
  status: string;
  embedded: number | null;
  total: number;
  pumping: boolean;
  phase?: string;
}) {
  if (status === "ready") {
    return (
      <span className="rounded-full bg-[color:var(--mint-100)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--mint-700)]">
        Ready
      </span>
    );
  }
  if (status === "failed") {
    return (
      <span className="rounded-full bg-[color:var(--lavender-100)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--lavender-800)]">
        Failed
      </span>
    );
  }
  if (status === "archived") {
    return (
      <span className="rounded-full bg-[color:var(--surface-soft)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)] ring-1 ring-[color:var(--border-soft)]">
        Archived
      </span>
    );
  }
  return (
    <span
      className={cn(
        "rounded-full bg-[color:var(--surface-2)] px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold text-[color:var(--color-ink-subtle)]",
        pumping && "animate-pulse",
      )}
    >
      {phase && PHASE_LABEL[phase]
        ? PHASE_LABEL[phase]
        : embedded !== null && total > 0
          ? `Reading ${Math.min(
              100,
              Math.round((embedded / Math.max(total, 1)) * 100),
            )}%`
          : "Processing"}
    </span>
  );
}
