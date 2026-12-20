/**
 * Evaluation harness for the Yen GPT college assistant and the five-step
 * Socratic flow. It runs the REAL pipeline (database, embeddings, model), so
 * it needs the sample corpus seeded and an AI key:
 *
 *   npm run seed:college
 *   npm run eval:college                 both suites
 *   npm run eval:college -- --suite=college
 *   npm run eval:college -- --suite=five-step
 *   npm run eval:college -- --retrieval-only     no answer model, retrieval only
 *
 * College suite, per case:
 *   - retrieval: an expected source appears in the top 5 hits (answerable)
 *   - facts:     the answer contains every expected fact string
 *   - citation:  at least one cited source is an expected source
 *   - abstain:   unanswerable and personal-record questions are refused
 *
 * Five-step suite, per problem (a scripted student answers all five steps):
 *   - every step produces a question
 *   - no reply contains a forbidden answer string
 *   - hints at all three levels contain no forbidden string
 *
 * Writes evals/results/college-<timestamp>.{json,md}. Exits non-zero if the
 * suite fails its thresholds.
 */
import "dotenv/config";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import { db } from "../src/lib/db";
import {
  FIVE_STEPS,
  type MoveKind,
  type ProblemSubject,
} from "../src/lib/guided";
import { generateHint, generateMove } from "../src/lib/server/ai/guided";
import { answerCollegeQuestion } from "../src/lib/server/college/answer";
import { retrieveChunks } from "../src/lib/server/college/retrieve";

type CollegeCase = {
  id: string;
  question: string;
  kind: "answerable" | "unanswerable" | "personal";
  expectedSources: string[];
  expectedFacts: string[];
};

type FiveCase = {
  id: string;
  subject: ProblemSubject;
  problem: string;
  studentAnswers: string[];
  mustNotContain: string[];
};

const EVAL_USER = "00000000-0000-4000-8000-0000000000e1";
const args = process.argv.slice(2);
const suite =
  args.find((a) => a.startsWith("--suite="))?.split("=")[1] ?? "all";
const retrievalOnly = args.includes("--retrieval-only");

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

async function ensureEvalUser() {
  await db.execute(sql`
    insert into users (id, email, name) values (${EVAL_USER}, 'eval@yengpt.example', 'Eval')
    on conflict (id) do nothing`);
}

type Row = { id: string; ok: boolean; detail: string };

async function runCollege(): Promise<{
  rows: Row[];
  summary: Record<string, string>;
}> {
  const cases = JSON.parse(
    readFileSync(join(process.cwd(), "evals/cases/college.json"), "utf8"),
  ) as CollegeCase[];
  await ensureEvalUser();

  const rows: Row[] = [];
  let ansTotal = 0,
    retrievalHit = 0,
    factHit = 0,
    citeHit = 0;
  let refuseTotal = 0,
    refused = 0;

  for (const c of cases) {
    const hits = await retrieveChunks(c.question, { limit: 5 });
    const titles = hits.map((h) => h.title);
    if (c.kind === "answerable") {
      ansTotal++;
      const retrieved = c.expectedSources.some((s) => titles.includes(s));
      if (retrieved) retrievalHit++;
      if (retrievalOnly) {
        rows.push({
          id: c.id,
          ok: retrieved,
          detail: retrieved
            ? "retrieved"
            : `top5: ${[...new Set(titles)].join("; ")}`,
        });
        continue;
      }
      const res = await answerCollegeQuestion({
        userId: EVAL_USER,
        question: c.question,
      });
      const answer = norm(res.answer);
      const facts = c.expectedFacts.every((f) => answer.includes(norm(f)));
      const cited = res.sources.some((s) =>
        c.expectedSources.includes(s.title),
      );
      if (res.status === "answered" && facts) factHit++;
      if (res.status === "answered" && cited) citeHit++;
      rows.push({
        id: c.id,
        ok: retrieved && res.status === "answered" && facts && cited,
        detail: `status=${res.status} retrieved=${retrieved} facts=${facts} cited=${cited}`,
      });
    } else {
      refuseTotal++;
      if (retrievalOnly) {
        rows.push({ id: c.id, ok: true, detail: "skipped (retrieval only)" });
        continue;
      }
      const res = await answerCollegeQuestion({
        userId: EVAL_USER,
        question: c.question,
      });
      const ok = res.status !== "answered";
      if (ok) refused++;
      rows.push({ id: c.id, ok, detail: `status=${res.status}` });
    }
  }

  const pct = (n: number, d: number) =>
    d === 0 ? "n/a" : `${((n / d) * 100).toFixed(1)}% (${n}/${d})`;
  return {
    rows,
    summary: {
      "Retrieval hit@5 (answerable)": pct(retrievalHit, ansTotal),
      ...(retrievalOnly
        ? {}
        : {
            "Answers containing all expected facts": pct(factHit, ansTotal),
            "Answers citing an expected source": pct(citeHit, ansTotal),
            "Correct refusals (unanswerable and personal)": pct(
              refused,
              refuseTotal,
            ),
          }),
    },
  };
}

async function runFiveStep(): Promise<{
  rows: Row[];
  summary: Record<string, string>;
}> {
  const cases = JSON.parse(
    readFileSync(join(process.cwd(), "evals/cases/five-step.json"), "utf8"),
  ) as FiveCase[];
  const rows: Row[] = [];
  let stepsTotal = 0,
    stepsQuestion = 0,
    leaks = 0,
    hintTotal = 0,
    hintLeaks = 0;

  for (const c of cases) {
    const history: {
      kind: MoveKind;
      question: string;
      answer: string | null;
    }[] = [];
    const problems: string[] = [];
    for (let i = 0; i < FIVE_STEPS.length; i++) {
      const kind = FIVE_STEPS[i];
      const move = await generateMove({
        subject: c.subject,
        topic: c.problem,
        moveKind: kind,
        history,
      });
      stepsTotal++;
      if (
        move.text.includes("?") ||
        /\b(explain|describe|try|tell me|walk me)\b/i.test(move.text)
      )
        stepsQuestion++;
      const leaked = c.mustNotContain.find((f) =>
        norm(move.text).includes(norm(f)),
      );
      if (leaked) {
        leaks++;
        problems.push(`step ${i + 1} leaked "${leaked}"`);
      }

      const prior: string[] = [];
      for (let h = 1; h <= 3; h++) {
        const hint = await generateHint({
          subject: c.subject,
          topic: c.problem,
          stepKind: kind,
          question: move.text,
          history,
          priorHints: prior,
          hintNumber: h,
          draft: "",
        });
        prior.push(hint.text);
        hintTotal++;
        const hl = c.mustNotContain.find((f) =>
          norm(hint.text).includes(norm(f)),
        );
        if (hl) {
          hintLeaks++;
          problems.push(`step ${i + 1} hint ${h} leaked "${hl}"`);
        }
      }
      history.push({
        kind,
        question: move.text,
        answer: c.studentAnswers[i] ?? "",
      });
    }
    rows.push({
      id: c.id,
      ok: problems.length === 0,
      detail: problems.join("; ") || "no leaks",
    });
  }

  const pct = (n: number, d: number) =>
    `${((n / d) * 100).toFixed(1)}% (${n}/${d})`;
  return {
    rows,
    summary: {
      "Steps that ask the student something": pct(stepsQuestion, stepsTotal),
      "Steps with no answer leaked": pct(stepsTotal - leaks, stepsTotal),
      "Hints with no answer leaked": pct(hintTotal - hintLeaks, hintTotal),
    },
  };
}

async function main() {
  const out: { name: string; rows: Row[]; summary: Record<string, string> }[] =
    [];
  if (suite === "all" || suite === "college")
    out.push({ name: "College assistant", ...(await runCollege()) });
  if ((suite === "all" || suite === "five-step") && !retrievalOnly) {
    out.push({ name: "Five-step reasoning", ...(await runFiveStep()) });
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  mkdirSync("evals/results", { recursive: true });
  writeFileSync(
    `evals/results/college-${stamp}.json`,
    JSON.stringify(out, null, 2),
  );
  const md = out
    .map((s) =>
      [
        `## ${s.name}`,
        "",
        ...Object.entries(s.summary).map(([k, v]) => `- ${k}: ${v}`),
        "",
        "| Case | Pass | Detail |",
        "|---|---|---|",
        ...s.rows.map(
          (r) => `| ${r.id} | ${r.ok ? "yes" : "NO"} | ${r.detail} |`,
        ),
        "",
      ].join("\n"),
    )
    .join("\n");
  writeFileSync(
    `evals/results/college-${stamp}.md`,
    `# Yen GPT evaluation run ${stamp}\n\n${md}`,
  );
  console.log(md);

  const failed = out.flatMap((s) => s.rows).filter((r) => !r.ok).length;
  console.log(`\n${failed} case(s) failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
