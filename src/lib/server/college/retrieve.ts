import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  sourceHref,
  type CollegeSourceType,
  COLLEGE_SOURCE_TYPES,
} from "@/lib/college";
import { errorName, logEvent } from "@/lib/server/audit";
import { embedQuery } from "@/lib/server/rag";

import {
  HIGHLIGHT_START,
  HIGHLIGHT_STOP,
  buildTsQuery,
  fuseRanks,
  parseHeadline,
  plainSnippet,
  type SnippetPart,
} from "./text";

export const LEXICAL_CANDIDATES = 40;
export const VECTOR_CANDIDATES = 24;
export const VECTOR_MAX_DISTANCE = 0.62;

export type CollegeHit = {
  chunkId: string;
  sourceType: CollegeSourceType;
  sourceId: string;
  title: string;
  topic: string;
  locator: string | null;
  page: number | null;
  content: string;
  snippet: SnippetPart[];
  score: number;
  viaVector: boolean;
  viaKeyword: boolean;
};

type Row = {
  id: string;
  source_type: CollegeSourceType;
  source_id: string;
  title: string;
  topic: string;
  locator: string | null;
  page: number | null;
  content: string;
  headline?: string | null;
};

export type RetrieveOptions = {
  topic?: string | null;
  types?: CollegeSourceType[];
  /** Skip the embedding call (keyword only). */
  keywordOnly?: boolean;
  limit?: number;
};

// A document is only searchable once it has finished processing, so a
// half-indexed upload never shows partial results.
const READY_ONLY = sql`(c.source_type <> 'document' or exists (
  select 1 from college_documents d where d.id = c.source_id and d.status = 'ready'
))`;

function filters(opts: RetrieveOptions) {
  const parts = [READY_ONLY];
  if (opts.topic) parts.push(sql`c.topic = ${opts.topic}`);
  const types = (opts.types ?? []).filter((t) =>
    (COLLEGE_SOURCE_TYPES as readonly string[]).includes(t),
  );
  if (types.length > 0) {
    parts.push(
      sql`c.source_type in (${sql.join(
        types.map((t) => sql`${t}`),
        sql`, `,
      )})`,
    );
  }
  return sql.join(parts, sql` and `);
}

async function lexicalRows(query: string, opts: RetrieveOptions) {
  const tsq = buildTsQuery(query);
  if (!tsq) return [];
  try {
    return (await db.execute(sql`
      with q as (select to_tsquery('english', ${tsq}) as query)
      select c.id, c.source_type, c.source_id, c.title, c.topic, c.locator,
             c.page, c.content,
             ts_headline('english', c.content, q.query,
               ${`StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_STOP}, MaxFragments=1, MinWords=12, MaxWords=34`}
             ) as headline
      from college_chunks c, q
      where c.content_tsv @@ q.query and ${filters(opts)}
      order by ts_rank_cd(c.content_tsv, q.query) desc
      limit ${LEXICAL_CANDIDATES}
    `)) as unknown as Row[];
  } catch (err) {
    logEvent("college_keyword_failed", { errorName: errorName(err) });
    return [];
  }
}

async function vectorRows(query: string, opts: RetrieveOptions) {
  let literal: string;
  try {
    literal = `[${(await embedQuery(query)).join(",")}]`;
  } catch (err) {
    // No embedding provider: keyword search still answers the query.
    logEvent("college_query_embed_failed", { errorName: errorName(err) });
    return [];
  }
  try {
    return (await db.execute(sql`
      select c.id, c.source_type, c.source_id, c.title, c.topic, c.locator,
             c.page, c.content
      from college_chunks c
      where c.embedding is not null
        and (c.embedding <=> ${literal}::vector) < ${VECTOR_MAX_DISTANCE}
        and ${filters(opts)}
      order by c.embedding <=> ${literal}::vector
      limit ${VECTOR_CANDIDATES}
    `)) as unknown as Row[];
  } catch (err) {
    logEvent("college_vector_failed", { errorName: errorName(err) });
    return [];
  }
}

/**
 * Hybrid retrieval over every kind of college source: keyword and vector
 * candidates fused by reciprocal rank. Either half can be empty and the other
 * still answers.
 */
export async function retrieveChunks(
  query: string,
  opts: RetrieveOptions = {},
): Promise<CollegeHit[]> {
  const q = query.trim().slice(0, 500);
  if (q.length < 2) return [];

  const keywordPending = lexicalRows(q, opts);
  const vec = opts.keywordOnly ? [] : await vectorRows(q, opts);
  const lex = await keywordPending;

  const scores = fuseRanks([lex.map((r) => r.id), vec.map((r) => r.id)]);
  const lexIds = new Set(lex.map((r) => r.id));
  const vecIds = new Set(vec.map((r) => r.id));

  const rows = new Map<string, Row>();
  for (const r of [...vec, ...lex]) rows.set(r.id, { ...rows.get(r.id), ...r });

  return [...rows.values()]
    .map(
      (r): CollegeHit => ({
        chunkId: r.id,
        sourceType: r.source_type,
        sourceId: r.source_id,
        title: r.title,
        topic: r.topic,
        locator: r.locator,
        page: r.page,
        content: r.content,
        snippet: r.headline
          ? parseHeadline(r.headline)
          : plainSnippet(r.content),
        score: scores.get(r.id) ?? 0,
        viaVector: vecIds.has(r.id),
        viaKeyword: lexIds.has(r.id),
      }),
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 12);
}

// ---------------------------------------------------------------------------
// Universal search: group chunk hits by the source they came from
// ---------------------------------------------------------------------------

export type SearchResult = {
  sourceType: CollegeSourceType;
  sourceId: string;
  title: string;
  topic: string;
  href: string;
  score: number;
  matches: {
    locator: string | null;
    page: number | null;
    snippet: SnippetPart[];
  }[];
};

export function groupHits(hits: CollegeHit[], perSource = 2): SearchResult[] {
  const groups = new Map<string, SearchResult>();
  for (const h of hits) {
    const key = `${h.sourceType}:${h.sourceId}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        sourceType: h.sourceType,
        sourceId: h.sourceId,
        title: h.title,
        topic: h.topic,
        href: sourceHref(h.sourceType, h.sourceId, h.page),
        score: 0,
        matches: [],
      };
      groups.set(key, g);
    }
    g.score += h.score;
    if (g.matches.length < perSource) {
      g.matches.push({ locator: h.locator, page: h.page, snippet: h.snippet });
    }
  }
  return [...groups.values()].sort((a, b) => b.score - a.score);
}

export async function searchCollege(
  query: string,
  opts: RetrieveOptions = {},
): Promise<SearchResult[]> {
  const hits = await retrieveChunks(query, { limit: 30, ...opts });
  return groupHits(hits);
}
