import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import {
  COLLEGE_TOPICS,
  isCollegeTopic,
  isNoticeKind,
} from "../../src/lib/college";
import { FIVE_STEPS, INTENTIONS, MOVE_LABEL } from "../../src/lib/guided";
import { chunkMarkdown, queryTokens } from "../../src/lib/server/college/text";

const ROOT = join(process.cwd(), "data/college-sample");
const DOCS = join(ROOT, "documents");

function loadDocs() {
  return readdirSync(DOCS)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const raw = readFileSync(join(DOCS, f), "utf8");
      const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
      assert.ok(m, `${f} needs front matter`);
      const meta = Object.fromEntries(
        m[1]
          .split("\n")
          .map((l) => [
            l.slice(0, l.indexOf(":")).trim(),
            l.slice(l.indexOf(":") + 1).trim(),
          ]),
      );
      return { file: f, meta, body: m[2] };
    });
}

test("sample documents have valid titles and topics", () => {
  const docs = loadDocs();
  assert.ok(docs.length >= 15);
  for (const d of docs) {
    assert.ok(d.meta.title, d.file);
    assert.ok(isCollegeTopic(d.meta.topic), `${d.file}: topic ${d.meta.topic}`);
    assert.ok(chunkMarkdown(d.body).length > 0, d.file);
  }
});

test("sample content.json is consistent", () => {
  const c = JSON.parse(readFileSync(join(ROOT, "content.json"), "utf8"));
  for (const n of c.notices) {
    assert.ok(isCollegeTopic(n.topic) && isNoticeKind(n.kind), n.title);
  }
  for (const f of c.faqs) assert.ok(isCollegeTopic(f.topic), f.question);
  for (const k of c.contacts) assert.ok(isCollegeTopic(k.topic), k.name);
  assert.ok(c.contacts.some((k: { emergency: boolean }) => k.emergency));
});

test("every module topic has examples and a unique slug", () => {
  const slugs = new Set(COLLEGE_TOPICS.map((t) => t.slug));
  assert.equal(slugs.size, COLLEGE_TOPICS.length);
  for (const t of COLLEGE_TOPICS)
    assert.ok(t.examples.length > 0 && t.covers.length > 0, t.slug);
});

// A database-free lexical baseline: score every chunk by how many query words
// it contains, and ask whether the expected document is in the top 5. This
// checks that the sample corpus actually contains the answer to each question
// in the evaluation set. Real hybrid retrieval is measured by `npm run
// eval:college`.
test("lexical baseline finds the expected source for answerable eval questions", () => {
  const docs = loadDocs();
  const chunks = docs.flatMap((d) =>
    chunkMarkdown(d.body).map((c) => ({
      title: d.meta.title,
      text: `${d.meta.title} ${c.locator ?? ""} ${c.content}`.toLowerCase(),
    })),
  );
  const cases = JSON.parse(
    readFileSync(join(process.cwd(), "evals/cases/college.json"), "utf8"),
  ) as {
    id: string;
    question: string;
    kind: string;
    expectedSources: string[];
    expectedFacts: string[];
  }[];
  const answerable = cases.filter((c) => c.kind === "answerable");
  let hits = 0;
  const misses: string[] = [];
  for (const c of answerable) {
    const toks = queryTokens(c.question);
    const top = chunks
      .map((ch) => ({
        title: ch.title,
        score: toks.filter((t) => ch.text.includes(t)).length,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((x) => x.title);
    if (c.expectedSources.some((s) => top.includes(s))) hits++;
    else misses.push(c.id);
    // Every expected fact must exist somewhere in the expected source.
    const body = chunks
      .filter((ch) => c.expectedSources.includes(ch.title))
      .map((ch) => ch.text)
      .join(" ");
    for (const f of c.expectedFacts) {
      if (["no", "not", "library"].includes(f.toLowerCase())) continue;
      assert.ok(
        body.includes(f.toLowerCase()),
        `${c.id}: fact "${f}" missing from ${c.expectedSources.join(", ")}`,
      );
    }
  }
  const rate = hits / answerable.length;
  console.log(
    `lexical baseline hit@5: ${(rate * 100).toFixed(1)}% (${hits}/${answerable.length}) misses: ${misses.join(", ") || "none"}`,
  );
  assert.ok(rate >= 0.85, `baseline too low: ${rate}`);
});

test("unanswerable eval questions have no strong lexical match", () => {
  const docs = loadDocs()
    .map((d) => d.body.toLowerCase())
    .join(" ");
  for (const word of ["swimming", "placement", "gym", "visa"]) {
    assert.ok(!docs.includes(word), `${word} should not appear in the corpus`);
  }
});

test("five-step flow is complete for every intention and labelled", () => {
  assert.equal(FIVE_STEPS.length, 5);
  for (const i of Object.values(INTENTIONS))
    assert.deepEqual(i.moves, [...FIVE_STEPS]);
  assert.deepEqual(
    FIVE_STEPS.map((k) => MOVE_LABEL[k]),
    [
      "What do you know?",
      "Where is it hard?",
      "What could you try?",
      "Find the principle",
      "Teach it back",
    ],
  );
});
