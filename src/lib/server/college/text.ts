// Pure text helpers for the college module. No database, no network, so they
// can be tested directly: chunking, search-query building, and the checks
// that stop the assistant from citing a source it was never shown.

export type RawChunk = {
  content: string;
  page: number | null;
  locator: string | null;
};

const CHUNK_TARGET = 1000;
const CHUNK_OVERLAP = 120;
export const MAX_CHUNKS_PER_DOCUMENT = 3000;

const UNSTORABLE = new RegExp(
  "[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f]",
  "g",
);

export function cleanText(raw: string): string {
  return raw
    .replace(UNSTORABLE, " ")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

/** Splits text on paragraph or sentence boundaries into overlapping pieces. */
export function splitText(raw: string): string[] {
  const text = cleanText(raw);
  if (text.length === 0) return [];
  const pieces: string[] = [];
  let start = 0;
  while (start < text.length) {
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
    if (piece.length > 0) pieces.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }
  return pieces;
}

/** PDF: one entry per page, so every chunk keeps its page number. */
export function chunkPdfPages(pages: string[]): RawChunk[] {
  const out: RawChunk[] = [];
  for (let i = 0; i < pages.length; i++) {
    for (const content of splitText(pages[i] ?? "")) {
      if (out.length >= MAX_CHUNKS_PER_DOCUMENT) return out;
      out.push({ content, page: i + 1, locator: null });
    }
  }
  return out;
}

const HEADING = /^(#{1,4})\s+(.+?)\s*#*\s*$/;

/**
 * Markdown and plain text: split on headings so each chunk is labelled with
 * the section it came from, which is what a citation shows for text files.
 */
export function chunkMarkdown(raw: string): RawChunk[] {
  const text = cleanText(raw);
  const out: RawChunk[] = [];
  const stack: string[] = [];
  let body: string[] = [];

  const flush = () => {
    const joined = body.join("\n").trim();
    body = [];
    if (joined.length === 0) return;
    const locator = stack.length > 0 ? stack.join(" > ") : null;
    for (const content of splitText(joined)) {
      if (out.length >= MAX_CHUNKS_PER_DOCUMENT) return;
      out.push({ content, page: null, locator });
    }
  };

  for (const line of text.split("\n")) {
    const m = HEADING.exec(line);
    if (m) {
      flush();
      const level = m[1].length;
      stack.length = Math.min(stack.length, level - 1);
      stack[level - 1] = m[2].trim();
      // Fill any skipped levels so the path never has holes.
      for (let i = 0; i < stack.length; i++) stack[i] ??= "";
    } else {
      body.push(line);
    }
  }
  flush();
  return out;
}

/** The text sent to the embedding model for one chunk. */
export function embeddingInput(
  title: string,
  chunk: { locator: string | null; content: string },
): string {
  return `${title}${chunk.locator ? ` - ${chunk.locator}` : ""}\n${chunk.content}`.slice(
    0,
    6000,
  );
}

// ---------------------------------------------------------------------------
// Search query handling
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "how",
  "i",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "so",
  "that",
  "the",
  "to",
  "was",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "you",
  "your",
  "about",
  "please",
  "tell",
  "much",
  "many",
  "should",
  "would",
  "could",
]);

export function queryTokens(q: string): string[] {
  const tokens = (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (t) => t.length >= 2 && !STOPWORDS.has(t),
  );
  return [...new Set(tokens)].slice(0, 10);
}

/**
 * A recall-friendly Postgres tsquery: any meaningful word, as a prefix. The
 * ranking function then favours chunks that match more of the words. Returns
 * null when the query has no searchable word. Tokens are letters and digits
 * only, so the string is safe to hand to to_tsquery.
 */
export function buildTsQuery(q: string): string | null {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return null;
  return tokens.map((t) => (t.length >= 3 ? `${t}:*` : t)).join(" | ");
}

export const HIGHLIGHT_START = "\u27e6";
export const HIGHLIGHT_STOP = "\u27e7";

export type SnippetPart = { text: string; match: boolean };

/** Turns a ts_headline string into parts a UI can render without HTML. */
export function parseHeadline(headline: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let rest = headline;
  while (rest.length > 0) {
    const s = rest.indexOf(HIGHLIGHT_START);
    if (s === -1) {
      parts.push({ text: rest, match: false });
      break;
    }
    if (s > 0) parts.push({ text: rest.slice(0, s), match: false });
    const e = rest.indexOf(HIGHLIGHT_STOP, s + 1);
    if (e === -1) {
      parts.push({ text: rest.slice(s + 1), match: false });
      break;
    }
    parts.push({ text: rest.slice(s + 1, e), match: true });
    rest = rest.slice(e + 1);
  }
  return parts.filter((p) => p.text.length > 0);
}

export function plainSnippet(content: string, max = 220): SnippetPart[] {
  const flat = content.replace(/\s+/g, " ").trim();
  const text = flat.length > max ? `${flat.slice(0, max).trimEnd()}...` : flat;
  return [{ text, match: false }];
}

/** Reciprocal-rank fusion over several ranked id lists. */
export function fuseRanks(lists: string[][], k = 60): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1));
    });
  }
  return scores;
}

// ---------------------------------------------------------------------------
// Assistant output checks
// ---------------------------------------------------------------------------

export type ModelAnswer = {
  sufficient: boolean;
  answer: string;
  citations: number[];
};

/** Reads the JSON object the model was asked for, tolerating code fences. */
export function parseModelAnswer(raw: string): ModelAnswer | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1)) as Record<
      string,
      unknown
    >;
    if (typeof obj.sufficient !== "boolean") return null;
    const answer = typeof obj.answer === "string" ? obj.answer.trim() : "";
    const citations = Array.isArray(obj.citations)
      ? obj.citations.filter(
          (n): n is number => typeof n === "number" && Number.isInteger(n),
        )
      : [];
    return { sufficient: obj.sufficient, answer, citations };
  } catch {
    return null;
  }
}

/**
 * Keeps only citations that point at a source the model was actually shown,
 * removes bracketed numbers that do not, and merges the inline [n] markers
 * with the declared citation list. A "sufficient" answer with no valid
 * citation is not trusted: the caller treats it as insufficient.
 */
export function checkCitations(
  answer: string,
  declared: number[],
  sourceCount: number,
): { answer: string; cited: number[] } {
  const valid = (n: number) =>
    Number.isInteger(n) && n >= 1 && n <= sourceCount;
  const inline: number[] = [];
  const cleaned = answer.replace(/\[(\d{1,3})\]/g, (whole, digits: string) => {
    const n = Number(digits);
    if (!valid(n)) return "";
    inline.push(n);
    return whole;
  });
  const cited = [...new Set([...inline, ...declared.filter(valid)])].sort(
    (a, b) => a - b,
  );
  return {
    answer: cleaned
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+([.,;:])/g, "$1")
      .trim(),
    cited,
  };
}

/** The assistant never uses long dashes, matching the rest of the product. */
export function plainDashes(text: string): string {
  return text.replace(/[\u2013\u2014]/g, "-");
}

const SAFE_NAME = /[^A-Za-z0-9._-]+/g;

export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const cleaned = base.replace(SAFE_NAME, "_").replace(/^\.+/, "");
  return (cleaned.length > 0 ? cleaned : "file").slice(-120);
}

export function bytesLookLikePdf(bytes: Uint8Array): boolean {
  // %PDF- may follow a few bytes of whitespace or a BOM in the wild.
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 1024));
  return head.includes("%PDF-");
}
