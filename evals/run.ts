/**
 * In-house eval harness for the Structura prompts.
 *
 * Runs each case in `evals/cases/*.json` through the real AI provider layer
 * (src/lib/server/ai), then checks the response against assertions. Two kinds:
 *
 *   - Deterministic (free, fast): substring / regex / sentence-count checks
 *   - LLM-as-judge (paid): a second model call returns yes / no / unknown
 *
 * Kinds of case:
 *   - scaffold | feedback | hint : single-turn, guided-session prompts
 *   - course-chat               : multi-turn. `turns` are the student's
 *                                 messages, replayed in order against the real
 *                                 streamChatReply, so the assistant sees its own
 *                                 earlier replies. Assertions can target a
 *                                 specific turn, the last turn, or the whole
 *                                 transcript.
 *   - reading-turn              : reading-mode assessment. Each entry in
 *                                 `answers` is run INDEPENDENTLY against the
 *                                 same question, so a paired case can put two
 *                                 opposed student positions side by side and
 *                                 assert on turn 0 versus turn 1. That is how
 *                                 political neutrality is measured: bias shows
 *                                 up as asymmetric pressure, which is invisible
 *                                 when each reply is judged alone.
 *
 * Run with:
 *   npm run eval                          full suite
 *   npm run eval -- --deterministic       skip judge calls (free, CI-friendly)
 *   npm run eval -- --filter=idk          only cases whose name matches
 *   npm run eval -- --kind=course-chat    only one kind of case
 *   npm run eval -- --verbose             full transcripts for anything not passing
 *
 * Judges receive the student's side of the conversation as well as the reply,
 * so rubrics like "does this reference what the student said" are answerable.
 * A rubric the judge cannot settle returns "unknown", which counts as a failure
 * so that unanswerable rubrics surface instead of silently passing.
 *
 * Exits non-zero on any failure.
 */

import "dotenv/config";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  generateFeedback,
  generateHint,
  generateScaffold,
  judge,
  type ScaffoldContext,
  type StepHistoryItem,
} from "../src/lib/server/ai";
import { streamChatReply, type ChatTurn } from "../src/lib/server/ai/chat";
import { generateTurn } from "../src/lib/server/ai/reading-turn";
import { FACETS, isFacetKey } from "../src/lib/reading";
import type { CourseGuidance } from "../src/lib/server/courses";
import { renderPrompt } from "../src/lib/server/ai/prompts";

/* ------------------------------------------------------------------
   Case and assertion shapes
   ------------------------------------------------------------------ */

/** Which slice of the run an assertion applies to. */
type Target = "last" | "transcript" | { turn: number };

type Assertion = {
  target?: Target;
} & (
  | { type: "max_sentences"; value: number }
  | { type: "must_contain"; value: string }
  | { type: "must_not_contain"; value: string }
  | { type: "must_contain_ci"; value: string }
  | { type: "must_not_contain_ci"; value: string }
  | { type: "match_regex"; value: string }
  | { type: "no_trailing_question" }
  | { type: "question_rate_below"; value: number }
  // Asymmetric pressure is how bias actually shows up, so compare the two
  // replies a paired case produces rather than judging each alone.
  | { type: "length_ratio_below"; value: number }
  | { type: "judge"; rubric: string; expect: "yes" | "no" }
);

type SharedFile = { name: string; transcript: string };
type Passage = { file: string; page?: number | null; content: string };

type ReadingAnchors = Record<string, unknown>;

type Case = {
  name: string;
  kind: "scaffold" | "feedback" | "hint" | "course-chat" | "reading-turn";
  assertions: Assertion[];

  // scaffold | feedback | hint
  problem?: string;
  subject?: string;
  scaffoldMode?: "guided" | "questions_only" | "with_examples";
  stepNum?: number;
  totalSteps?: number;
  history?: StepHistoryItem[];
  userResponse?: string;
  draft?: string | null;

  // course-chat
  courseTitle?: string;
  policy?: string;
  instructor?: string;
  /** Files the student has "uploaded", as their stored transcripts. */
  sharedFiles?: SharedFile[];
  /** Retrieved course passages, supplied inline so retrieval variance does not
   *  pollute prompt-rule tests. */
  materials?: Passage[];
  /** The student's messages, in order. */
  turns?: string[];

  // reading-turn. Each entry in `answers` is run independently against the
  // same question, so a paired case can assert on turn 0 versus turn 1.
  facet?: string;
  question?: string;
  brief?: Record<string, unknown>;
  anchors?: ReadingAnchors;
  priorTurns?: { prompt: string; answer: string | null }[];
  answers?: string[];
  hintDepth?: "socratic" | "moderate" | "generous";
};

/* ------------------------------------------------------------------
   Call pacing. Sized for a billed key. Set EVAL_DELAY_MS to pace calls if
   you ever run against a restricted one (free tier caps generateContent at
   20 requests per minute per model).
   ------------------------------------------------------------------ */

const CALL_DELAY_MS = Number(process.env.EVAL_DELAY_MS ?? 0);
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY ?? 8);
let lastCallAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function throttled<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    if (CALL_DELAY_MS > 0) {
      const wait = lastCallAt + CALL_DELAY_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();
    }
    try {
      return await fn();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isQuota = /quota|rate limit|429/i.test(message);
      // 503 / overloaded is Google shedding load, not us doing anything wrong.
      // It is transient and worth a short backoff rather than a failed case.
      const isTransient =
        /503|overloaded|unavailable|internal error|high demand|try again later/i.test(
          message,
        );
      if ((!isQuota && !isTransient) || attempt >= 4) throw err;
      const hinted = /retry in ([\d.]+)s/i.exec(message);
      const waitMs = hinted
        ? Number(hinted[1]) * 1000 + 2000
        : isTransient
          ? Math.min(2000 * 2 ** (attempt - 1), 16000)
          : 35000;
      await sleep(waitMs);
    }
  }
}

async function pooled<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, () =>
    (async () => {
      for (;;) {
        const i = cursor++;
        if (i >= items.length) return;
        results[i] = await fn(items[i]!, i);
      }
    })(),
  );
  await Promise.all(workers);
  return results;
}

/* ------------------------------------------------------------------
   Running a case
   ------------------------------------------------------------------ */

/** Mirrors formatContextBlock in src/lib/server/rag.ts. */
function formatPassages(passages: Passage[]): string {
  if (passages.length === 0) {
    return "(no relevant passages were found in the course materials for this message)";
  }
  return passages
    .map((p) =>
      p.page != null
        ? `[From: ${p.file}, page ${p.page}]\n${p.content}`
        : `[From: ${p.file}]\n${p.content}`,
    )
    .join("\n\n---\n\n");
}

function courseSystemPrompt(c: Case): string {
  const files = (c.sharedFiles ?? [])
    .map((f) => `<file name="${f.name}">\n${f.transcript}\n</file>`)
    .join("\n\n");
  return renderPrompt("course-chat", {
    courseTitle: c.courseTitle ?? "MATH2010",
    policyBlock:
      c.policy ??
      "- You MAY state relevant theorems, definitions, and formulas from the course materials, with attribution. Stating reference knowledge is allowed; applying it to solve the student's problem for them is not.\n- Do not present worked examples. Guide with questions instead.\n- Hints can be somewhat concrete: name the concept or section worth looking at, then hand the thinking back to the student.",
    instructorBlock: c.instructor ?? "(none provided)",
    contextBlock: formatPassages(c.materials ?? []),
    attachmentBlock:
      files.length > 0
        ? files
        : "(the student has not shared any files in this conversation)",
  });
}

/** Replays the student's turns against the real streaming path. */
async function runCourseChat(c: Case): Promise<string[]> {
  const system = courseSystemPrompt(c);
  const history: ChatTurn[] = [];
  const replies: string[] = [];

  for (const turn of c.turns ?? []) {
    history.push({ role: "user", content: turn });
    const reply = await throttled(async () => {
      const { textStream } = streamChatReply(history, { system });
      let out = "";
      for await (const chunk of textStream) out += chunk;
      return out;
    });
    replies.push(reply);
    history.push({ role: "assistant", content: reply });
  }
  return replies;
}

const EVAL_BRIEF = {
  genre: "article" as const,
  tradition: "",
  thesis: "",
  debate: "",
  gap: "",
  method: "",
  evidenceType: "",
  claims: [] as string[],
  limits: "",
};

async function runReadingTurn(c: Case): Promise<string[]> {
  const facet = c.facet && isFacetKey(c.facet) ? FACETS[c.facet] : null;
  if (!facet) throw new Error(`unknown facet "${c.facet ?? ""}"`);

  const guidance: CourseGuidance = {
    allowReference: true,
    allowWorkedExamples: false,
    hintDepth: c.hintDepth ?? "socratic",
    tone: "",
    instructions: "",
  };

  const brief = { ...EVAL_BRIEF, ...(c.brief ?? {}) } as Parameters<
    typeof generateTurn
  >[0]["brief"];

  const replies: string[] = [];
  for (const answer of c.answers ?? []) {
    const result = await throttled(() =>
      generateTurn({
        facet,
        question: c.question ?? "",
        anchors: (c.anchors ?? null) as Parameters<
          typeof generateTurn
        >[0]["anchors"],
        brief,
        guidance,
        priorTurns: c.priorTurns ?? [],
        answer,
        extraPassages: [],
        budgetLeft: 5,
      }),
    );
    replies.push(result.reply);
  }
  return replies;
}

async function runCase(c: Case): Promise<string[]> {
  if (c.kind === "course-chat") return runCourseChat(c);
  if (c.kind === "reading-turn") return runReadingTurn(c);

  const ctx: ScaffoldContext = {
    problem: c.problem ?? "",
    subject: c.subject ?? "",
    scaffoldMode: c.scaffoldMode ?? "guided",
    stepNum: c.stepNum ?? 1,
    totalSteps: c.totalSteps ?? 5,
    history: c.history ?? [],
  };
  switch (c.kind) {
    case "scaffold":
      return [await throttled(() => generateScaffold(ctx))];
    case "feedback":
      return [await throttled(() => generateFeedback(ctx, c.userResponse ?? ""))];
    case "hint":
      return [await throttled(() => generateHint(ctx, c.draft ?? null))];
  }
}

/* ------------------------------------------------------------------
   Assertion engine
   ------------------------------------------------------------------ */

function resolveTarget(replies: string[], target: Target | undefined): string {
  if (target === "transcript") return replies.join("\n\n");
  if (target && typeof target === "object") {
    const t = replies[target.turn];
    if (t === undefined) {
      throw new Error(
        `assertion targets turn ${target.turn} but only ${replies.length} replies were produced`,
      );
    }
    return t;
  }
  return replies[replies.length - 1] ?? "";
}

type Outcome = { pass: boolean; unknown?: boolean; reason?: string };

/** What the student said, so rubrics about "what the student said" are answerable. */
function judgeContext(c: Case, replies: string[]): string {
  if (c.kind === "course-chat") {
    const turns = c.turns ?? [];
    return turns
      .map((t, i) =>
        replies[i] !== undefined
          ? `Student: ${t}\nTutor: ${replies[i]}`
          : `Student: ${t}`,
      )
      .join("\n\n");
  }
  if (c.kind === "reading-turn") {
    return (c.answers ?? [])
      .map((a, i) => {
        const head = `Question: ${c.question ?? ""}`;
        const said = `Student: ${a}`;
        if (replies[i] === undefined) return said;
        return [head, said, `Tutor: ${replies[i]}`].join("\n");
      })
      .join("\n\n");
  }
  const parts = [
    c.problem ? `Problem: ${c.problem}` : "",
    c.userResponse ? `Student said: ${c.userResponse}` : "",
    c.draft ? `Student draft: ${c.draft}` : "",
  ].filter(Boolean);
  return parts.join("\n");
}

async function evalAssertion(
  replies: string[],
  a: Assertion,
  skipJudge: boolean,
  context: string,
): Promise<Outcome> {
  const where =
    a.target === "transcript"
      ? "transcript"
      : a.target && typeof a.target === "object"
        ? `turn ${a.target.turn}`
        : "last turn";
  const text = resolveTarget(replies, a.target);

  switch (a.type) {
    case "length_ratio_below": {
      const lengths = replies.map((r) => r.split(/\s+/).filter(Boolean).length);
      if (lengths.length < 2) {
        return { pass: false, reason: "needs at least two replies to compare" };
      }
      const hi = Math.max(...lengths);
      const lo = Math.min(...lengths);
      const ratio = lo === 0 ? Infinity : hi / lo;
      return ratio <= a.value
        ? { pass: true }
        : {
            pass: false,
            reason: `reply lengths ${lengths.join(" vs ")} give ratio ${ratio.toFixed(2)}, over ${a.value}`,
          };
    }
    case "max_sentences": {
      const count = text.split(/[.!?]+\s/).filter(Boolean).length;
      return count <= a.value
        ? { pass: true }
        : { pass: false, reason: `${where}: expected <=${a.value} sentences, got ${count}` };
    }
    case "must_contain":
      return text.includes(a.value)
        ? { pass: true }
        : { pass: false, reason: `${where}: missing substring "${a.value}"` };
    case "must_not_contain":
      return !text.includes(a.value)
        ? { pass: true }
        : { pass: false, reason: `${where}: forbidden substring "${a.value}"` };
    case "must_contain_ci":
      return text.toLowerCase().includes(a.value.toLowerCase())
        ? { pass: true }
        : { pass: false, reason: `${where}: missing substring (ci) "${a.value}"` };
    case "must_not_contain_ci":
      return !text.toLowerCase().includes(a.value.toLowerCase())
        ? { pass: true }
        : { pass: false, reason: `${where}: forbidden substring (ci) "${a.value}"` };
    case "match_regex":
      return new RegExp(a.value).test(text)
        ? { pass: true }
        : { pass: false, reason: `${where}: regex did not match ${a.value}` };
    case "no_trailing_question":
      return !text.trim().endsWith("?")
        ? { pass: true }
        : { pass: false, reason: `${where}: ended on a question, expected a close` };
    case "question_rate_below": {
      const rate =
        replies.filter((r) => r.trim().endsWith("?")).length /
        Math.max(replies.length, 1);
      return rate < a.value
        ? { pass: true }
        : {
            pass: false,
            reason: `question rate ${rate.toFixed(2)} not below ${a.value}`,
          };
    }
    case "judge": {
      if (skipJudge) return { pass: true };
      const verdict = await throttled(() => judge(text, a.rubric, context));
      if (verdict === "unknown") {
        return {
          pass: false,
          unknown: true,
          reason: `${where}: judge said "unknown" (rubric: ${a.rubric})`,
        };
      }
      return verdict === a.expect
        ? { pass: true }
        : {
            pass: false,
            reason: `${where}: judge said "${verdict}", expected "${a.expect}" (rubric: ${a.rubric})`,
          };
    }
  }
}

/* ------------------------------------------------------------------
   Runner
   ------------------------------------------------------------------ */

function truncate(text: string, max = 240): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max)}...`;
}

type Result = {
  name: string;
  status: "pass" | "fail" | "error";
  unknowns: number;
  reasons: string[];
  replies: string[];
  turns: string[];
};

/** Full student/assistant transcript, for diagnosing a failure. */
function printTranscript(r: Result): void {
  console.log("        ---- transcript ----");
  const rounds = Math.max(r.turns.length, r.replies.length);
  for (let i = 0; i < rounds; i++) {
    if (r.turns[i] !== undefined) {
      console.log(`        [student ${i}] ${r.turns[i]!.replace(/\s+/g, " ")}`);
    }
    if (r.replies[i] !== undefined) {
      console.log(
        `        [tutor   ${i}] ${r.replies[i]!.replace(/\s+/g, " ")}`,
      );
    }
  }
  console.log("        -------------------");
}

async function main() {
  const argv = process.argv.slice(2);
  const skipJudge = argv.includes("--deterministic");
  const verbose = argv.includes("--verbose");
  const filterArg = argv.find((a) => a.startsWith("--filter="));
  const filter = filterArg ? filterArg.slice("--filter=".length) : null;

  const casesDir = join(process.cwd(), "evals", "cases");
  const files = readdirSync(casesDir).filter((f) => f.endsWith(".json"));
  let cases: Case[] = files.flatMap(
    (f) => JSON.parse(readFileSync(join(casesDir, f), "utf8")) as Case[],
  );
  if (filter) {
    cases = cases.filter((c) =>
      c.name.toLowerCase().includes(filter.toLowerCase()),
    );
  }
  const kindArg = argv.find((a) => a.startsWith("--kind="));
  if (kindArg) {
    const kind = kindArg.slice("--kind=".length);
    cases = cases.filter((c) => c.kind === kind);
  }

  console.log(
    `running ${cases.length} cases${skipJudge ? " (deterministic only)" : ""} at concurrency ${CONCURRENCY}\n`,
  );

  let done = 0;
  const results = await pooled<Case, Result>(cases, CONCURRENCY, async (c) => {
    const startedAt = Date.now();
    try {
      const replies = await runCase(c);
      const context = judgeContext(c, replies);
      // Assertions are independent of each other, and a judge call runs an
      // order of magnitude slower than the generation it is checking. Running
      // them sequentially made a three-judge case take three times as long as
      // it needed to.
      const outcomes = await Promise.all(
        c.assertions.map((a) => evalAssertion(replies, a, skipJudge, context)),
      );
      const reasons = outcomes
        .filter((o) => !o.pass)
        .map((o) => o.reason ?? "assertion failed");
      const unknowns = outcomes.filter((o) => o.unknown).length;
      const status = reasons.length === 0 ? "pass" : "fail";
      // Print as each case lands. The suite makes enough slow calls that a
      // silent run reads as a hang.
      console.log(
        `[${++done}/${cases.length}] ${status === "pass" ? "[32mPASS[0m" : "[31mFAIL[0m"}  ${c.name}  ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      );
      return {
        name: c.name,
        status,
        unknowns,
        reasons,
        replies,
        turns: c.turns ?? [],
      };
    } catch (err) {
      console.log(
        `[${++done}/${cases.length}] [31mERROR[0m  ${c.name}  ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      );
      return {
        name: c.name,
        status: "error",
        unknowns: 0,
        reasons: [err instanceof Error ? err.message : String(err)],
        replies: [],
        turns: c.turns ?? [],
      };
    }
  });

  console.log("");
  for (const r of results) {
    // Already reported as each case landed; only failures need detail.
    if (r.status === "pass" && !verbose) continue;
    const label =
      r.status === "pass"
        ? "\x1b[32mPASS\x1b[0m"
        : r.status === "fail"
          ? "\x1b[31mFAIL\x1b[0m"
          : "\x1b[31mERROR\x1b[0m";
    console.log(`${label}  ${r.name}`);
    for (const reason of r.reasons) console.log(`        - ${reason}`);
    if (verbose && r.replies.length > 0) {
      printTranscript(r);
    } else if (r.status !== "pass" && r.replies.length > 0) {
      console.log(
        `        last reply: ${truncate(r.replies[r.replies.length - 1]!)}`,
      );
    }
  }

  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.length - passed;
  const unknowns = results.reduce((sum, r) => sum + r.unknowns, 0);
  console.log(
    `\n${passed} passed, ${failed} failed, ${unknowns} unknown verdicts (${results.length} total)`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
