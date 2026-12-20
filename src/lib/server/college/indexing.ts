import { sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { CollegeSourceType } from "@/lib/college";
import { errorName, logEvent } from "@/lib/server/audit";
import { EMBED_BATCH_SIZE, embedTexts } from "@/lib/server/rag";

import { embeddingInput, type RawChunk } from "./text";

export type SourceDescriptor = {
  sourceType: CollegeSourceType;
  sourceId: string;
  title: string;
  topic: string;
};

export type IndexResult = { chunks: number; embedded: number };

function vectorLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}

/**
 * Replaces every chunk of one source. The text is searchable the moment the
 * transaction commits; embeddings are added afterwards, and if the embedding
 * provider is down the source still works for keyword search and can be
 * embedded later from the manage page.
 */
export async function replaceChunks(
  source: SourceDescriptor,
  pieces: RawChunk[],
): Promise<IndexResult> {
  await db.transaction(async (tx) => {
    await tx
      .delete(schema.collegeChunks)
      .where(
        sql`${schema.collegeChunks.sourceType} = ${source.sourceType} and ${schema.collegeChunks.sourceId} = ${source.sourceId}`,
      );
    for (let i = 0; i < pieces.length; i += 200) {
      await tx.insert(schema.collegeChunks).values(
        pieces.slice(i, i + 200).map((p, j) => ({
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          title: source.title,
          topic: source.topic,
          locator: p.locator,
          page: p.page,
          idx: i + j,
          content: p.content,
        })),
      );
    }
  });

  const embedded = await embedMissing(source);
  return { chunks: pieces.length, embedded };
}

/** Embeds this source's chunks that have no embedding yet. */
async function embedMissing(source: SourceDescriptor): Promise<number> {
  const rows = (await db.execute(sql`
    select id, locator, content
    from college_chunks
    where source_type = ${source.sourceType}
      and source_id = ${source.sourceId}
      and embedding is null
    order by idx
  `)) as unknown as { id: string; locator: string | null; content: string }[];
  return embedRows(source.title, rows);
}

async function embedRows(
  title: string,
  rows: { id: string; locator: string | null; content: string }[],
): Promise<number> {
  let done = 0;
  try {
    for (let i = 0; i < rows.length; i += EMBED_BATCH_SIZE) {
      const batch = rows.slice(i, i + EMBED_BATCH_SIZE);
      const { embeddings } = await embedTexts(
        batch.map((r) => embeddingInput(title, r)),
      );
      await db.transaction(async (tx) => {
        for (let k = 0; k < batch.length; k++) {
          await tx.execute(
            sql`update college_chunks set embedding = ${vectorLiteral(embeddings[k])}::vector where id = ${batch[k].id}`,
          );
        }
      });
      done += batch.length;
    }
  } catch (err) {
    logEvent("college_embed_failed", {
      errorName: errorName(err),
      embedded: done,
      total: rows.length,
    });
  }
  return done;
}

/** Embeds every chunk still missing an embedding. Used by the manage page. */
export async function backfillEmbeddings(
  limit = 400,
): Promise<{ embedded: number; remaining: number }> {
  const rows = (await db.execute(sql`
    select id, title, locator, content
    from college_chunks
    where embedding is null
    order by created_at
    limit ${limit}
  `)) as unknown as {
    id: string;
    title: string;
    locator: string | null;
    content: string;
  }[];

  let embedded = 0;
  // Titles differ per chunk, so embed grouped by title to keep batches simple.
  const byTitle = new Map<string, typeof rows>();
  for (const r of rows) {
    byTitle.set(r.title, [...(byTitle.get(r.title) ?? []), r]);
  }
  for (const [title, group] of byTitle) {
    embedded += await embedRows(title, group);
  }
  const [left] = (await db.execute(
    sql`select count(*)::int as n from college_chunks where embedding is null`,
  )) as unknown as { n: number }[];
  return { embedded, remaining: left?.n ?? 0 };
}

export async function deleteChunks(
  sourceType: CollegeSourceType,
  sourceId: string,
): Promise<void> {
  await db
    .delete(schema.collegeChunks)
    .where(
      sql`${schema.collegeChunks.sourceType} = ${sourceType} and ${schema.collegeChunks.sourceId} = ${sourceId}`,
    );
}
