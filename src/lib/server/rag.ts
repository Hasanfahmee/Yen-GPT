import { google } from "@ai-sdk/google";
import { embed, embedMany } from "ai";
import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { errorName, logEvent } from "@/lib/server/audit";

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMS = 768;
export const EMBED_BATCH_SIZE = 64;
export const RETRIEVAL_TOP_K = 6;
export const RETRIEVAL_MAX_DISTANCE = 0.6;
export const MAX_CHUNKS_PER_MATERIAL = 4000;

const CANDIDATES_PER_METHOD = 12;
const RRF_K = 60;
const CHUNK_TARGET = 1200;
const CHUNK_OVERLAP = 150;
const EMBED_TIMEOUT_MS = 45000;

const UNSTORABLE_CHARS = new RegExp(
  "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]",
  "g",
);

export function chunkText(raw: string): string[] {
  const text = raw
    .replace(UNSTORABLE_CHARS, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  if (text.length === 0) return [];

  const chunks: string[] = [];
  let start = 0;
  while (start < text.length && chunks.length < MAX_CHUNKS_PER_MATERIAL) {
    let end = Math.min(start + CHUNK_TARGET, text.length);
    if (end < text.length) {
      const window = text.slice(start, end);
      const breakAt = Math.max(
        window.lastIndexOf("\n\n"),
        window.lastIndexOf(". "),
        window.lastIndexOf("\n"),
      );
      if (breakAt > CHUNK_TARGET * 0.5) end = start + breakAt + 1;
    }
    const piece = text.slice(start, end).trim();
    if (piece.length > 0) chunks.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }
  return chunks;
}

export type ChunkInput = { content: string; page: number | null };

export function chunkPages(pages: string[]): ChunkInput[] {
  const out: ChunkInput[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (out.length >= MAX_CHUNKS_PER_MATERIAL) break;
    for (const content of chunkText(pages[i] ?? "")) {
      if (out.length >= MAX_CHUNKS_PER_MATERIAL) break;
      out.push({ content, page: i + 1 });
    }
  }
  return out;
}

export function chunkPlainText(raw: string): ChunkInput[] {
  return chunkText(raw).map((content) => ({ content, page: null }));
}

export async function embedTexts(
  texts: string[],
): Promise<{ embeddings: number[][]; tokens: number }> {
  const { embeddings, usage } = await embedMany({
    model: google.textEmbedding(EMBEDDING_MODEL),
    values: texts,
    providerOptions: {
      google: {
        outputDimensionality: EMBEDDING_DIMS,
        taskType: "RETRIEVAL_DOCUMENT",
      },
    },
    abortSignal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
  });
  const tokens = Number.isFinite(usage?.tokens) ? (usage.tokens as number) : 0;
  return { embeddings, tokens };
}

export async function embedQuery(text: string): Promise<number[]> {
  const { embedding } = await embed({
    model: google.textEmbedding(EMBEDDING_MODEL),
    value: text.slice(0, 4000),
    providerOptions: {
      google: {
        outputDimensionality: EMBEDDING_DIMS,
        taskType: "RETRIEVAL_QUERY",
      },
    },
    abortSignal: AbortSignal.timeout(EMBED_TIMEOUT_MS),
  });
  return embedding;
}

export type RetrievedChunk = {
  id: string;
  content: string;
  fileName: string;
  page: number | null;
};

// Course scope searches every ready material in the course; material scope
// pins retrieval to one document, which is what reading mode needs.
export type RetrievalScope = { courseId: string; materialId?: string };

type CandidateRow = {
  id: string;
  content: string;
  file_name: string;
  page: number | null;
};

async function keywordCandidates(
  scope: RetrievalScope,
  keywordQuery: string,
): Promise<CandidateRow[]> {
  const keyword = keywordQuery.trim().slice(0, 500);
  if (keyword.length < 3) return [];
  // Course scope is the chat corpus, which deliberately excludes reading
  // documents: those are worked through one at a time in reading mode, not
  // mixed into course-wide retrieval.
  const materialFilter = scope.materialId
    ? sql`and c.material_id = ${scope.materialId}`
    : sql`and m.kind = 'reference'`;
  try {
    return (await db.execute(sql`
      select c.id as id, c.content as content, m.file_name as file_name,
             c.page as page
      from course_chunks c
      join course_materials m on m.id = c.material_id
      where c.course_id = ${scope.courseId}
        and m.course_id = ${scope.courseId}
        and m.status = 'ready'
        ${materialFilter}
        and c.content_tsv @@ plainto_tsquery('english', ${keyword})
      order by ts_rank(c.content_tsv, plainto_tsquery('english', ${keyword})) desc
      limit ${CANDIDATES_PER_METHOD}
    `)) as unknown as CandidateRow[];
  } catch {
    // Losing the keyword half degrades hybrid search to vector only, which is
    // a better reply than failing the message outright.
    return [];
  }
}

// pgvector 0.8 added iterative index scans, which keep walking the HNSW graph
// until enough rows pass the filter instead of stopping at ef_search and
// handing back whatever survived. Without it, a course that is a small slice
// of a large table silently retrieves almost nothing. Probed once and cached
// because the answer cannot change while the process lives.
let vectorExtVersion: string | null | undefined;

async function iterativeScanAvailable(): Promise<boolean> {
  if (vectorExtVersion === undefined) {
    try {
      const rows = (await db.execute(
        sql`select extversion from pg_extension where extname = 'vector'`,
      )) as unknown as { extversion: string }[];
      vectorExtVersion = rows[0]?.extversion ?? null;
    } catch {
      vectorExtVersion = null;
    }
  }
  if (!vectorExtVersion) return false;
  const [major, minor] = vectorExtVersion.split(".").map((n) => Number(n));
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major > 0 || minor >= 8;
}

// One document is 30 to 80 chunks, so an exact scan over the scoped set is
// sub-millisecond and returns true top-k rather than an approximation. The
// MATERIALIZED CTE is what guarantees that plan: it forces the filter to run
// first, so the distance sort never touches the shared HNSW index.
async function materialVectorCandidates(
  courseId: string,
  materialId: string,
  literal: string,
): Promise<CandidateRow[]> {
  return (await db.execute(sql`
    with scoped as materialized (
      select c.id as id, c.content as content, m.file_name as file_name,
             c.page as page, c.embedding as embedding
      from course_chunks c
      join course_materials m on m.id = c.material_id
      where c.course_id = ${courseId}
        and m.course_id = ${courseId}
        and c.material_id = ${materialId}
        and m.status = 'ready'
        and c.embedding is not null
    )
    select id, content, file_name, page
    from scoped
    where (embedding <=> ${literal}::vector) < ${RETRIEVAL_MAX_DISTANCE}
    order by embedding <=> ${literal}::vector
    limit ${CANDIDATES_PER_METHOD}
  `)) as unknown as CandidateRow[];
}

async function courseVectorCandidates(
  courseId: string,
  literal: string,
): Promise<CandidateRow[]> {
  const query = sql`
    select c.id as id, c.content as content, m.file_name as file_name,
           c.page as page
    from course_chunks c
    join course_materials m on m.id = c.material_id
    where c.course_id = ${courseId}
      and m.course_id = ${courseId}
      and m.status = 'ready'
      and m.kind = 'reference'
      and c.embedding is not null
      and (c.embedding <=> ${literal}::vector) < ${RETRIEVAL_MAX_DISTANCE}
    order by c.embedding <=> ${literal}::vector
    limit ${CANDIDATES_PER_METHOD}
  `;

  if (await iterativeScanAvailable()) {
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`set local hnsw.iterative_scan = 'relaxed_order'`);
        return (await tx.execute(query)) as unknown as CandidateRow[];
      });
    } catch (err) {
      // A failed SET aborts the transaction, so fall back to a plain scan
      // rather than losing the reply. Cache the failure so it is not retried.
      vectorExtVersion = null;
      logEvent("hnsw_iterative_scan_failed", { errorName: errorName(err) });
    }
  }

  return (await db.execute(query)) as unknown as CandidateRow[];
}

export async function retrieveCourseChunks(
  scope: RetrievalScope,
  vectorQuery: string,
  keywordQuery: string,
): Promise<RetrievedChunk[]> {
  // Material-scoped retrieval is used for reading sessions and the instructor
  // retrieval tester. Check the relationship before starting the paid embed
  // call: a guessed material id from another course must not be a probe for
  // its contents, or spend the current user's embedding allowance.
  if (scope.materialId) {
    const material = (await db.execute(sql`
      select id
      from course_materials
      where id = ${scope.materialId}
        and course_id = ${scope.courseId}
      limit 1
    `)) as unknown as { id: string }[];
    if (material.length === 0) return [];
  }

  // The keyword half needs no embedding, so start it now and let it run during
  // the embedding round trip rather than queueing behind it.
  const keywordPending = keywordCandidates(scope, keywordQuery);

  const vec = await embedQuery(vectorQuery);
  const literal = `[${vec.join(",")}]`;

  const vectorRows = scope.materialId
    ? await materialVectorCandidates(scope.courseId, scope.materialId, literal)
    : await courseVectorCandidates(scope.courseId, literal);

  const keywordRows = await keywordPending;

  const scores = new Map<string, { row: CandidateRow; score: number }>();
  for (const [rankList, rows] of [
    ["vector", vectorRows],
    ["keyword", keywordRows],
  ] as const) {
    void rankList;
    rows.forEach((row, rank) => {
      const entry = scores.get(row.id) ?? { row, score: 0 };
      entry.score += 1 / (RRF_K + rank + 1);
      scores.set(row.id, entry);
    });
  }

  const hits = [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, RETRIEVAL_TOP_K)
    .map(({ row }) => ({
      id: row.id,
      content: row.content,
      fileName: row.file_name,
      page: row.page,
    }));

  // Thin retrieval is the failure mode that never raises: the tutor just goes
  // vague. Logging the count makes a slow slide from 6 to 2 visible before
  // anyone reports it as a prompt regression.
  if (hits.length < RETRIEVAL_TOP_K) {
    logEvent("course_retrieval_thin", {
      courseId: scope.courseId,
      materialId: scope.materialId ?? null,
      returned: hits.length,
      vectorCandidates: vectorRows.length,
      keywordCandidates: keywordRows.length,
    });
  }

  return hits;
}

export function formatContextBlock(chunks: RetrievedChunk[]): string {
  if (chunks.length === 0) {
    return "(no relevant passages were found in the course materials for this message)";
  }
  return chunks
    .map((c) =>
      c.page !== null
        ? `[From: ${c.fileName}, page ${c.page}]\n${c.content}`
        : `[From: ${c.fileName}]\n${c.content}`,
    )
    .join("\n\n---\n\n");
}

export type SourceRef = { file: string; pages: number[] };

export function buildSources(chunks: RetrievedChunk[]): SourceRef[] {
  const byFile = new Map<string, Set<number>>();
  for (const c of chunks) {
    const pages = byFile.get(c.fileName) ?? new Set<number>();
    if (c.page !== null) pages.add(c.page);
    byFile.set(c.fileName, pages);
  }
  return [...byFile.entries()].map(([file, pages]) => ({
    file,
    pages: [...pages].sort((a, b) => a - b),
  }));
}
