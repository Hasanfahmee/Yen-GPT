import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildTsQuery,
  checkCitations,
  chunkMarkdown,
  chunkPdfPages,
  parseHeadline,
  parseModelAnswer,
  plainDashes,
  safeFileName,
  splitText,
  fuseRanks,
  bytesLookLikePdf,
} from "../../src/lib/server/college/text";

test("splitText keeps short text whole and splits long text with overlap", () => {
  assert.deepEqual(splitText("short text"), ["short text"]);
  const long = Array.from(
    { length: 80 },
    (_, i) => `Sentence number ${i} is here.`,
  ).join(" ");
  const parts = splitText(long);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 1100));
});

test("chunkMarkdown labels chunks with their heading path", () => {
  const md =
    "# Handbook\n\nIntro.\n\n## Fees\n\nPay by the 10th.\n\n### Late fee\n\nRs 100 per week.";
  const chunks = chunkMarkdown(md);
  const late = chunks.find((c) => c.content.includes("Rs 100"));
  assert.equal(late?.locator, "Handbook > Fees > Late fee");
  assert.equal(late?.page, null);
});

test("chunkPdfPages keeps page numbers and skips empty pages", () => {
  const chunks = chunkPdfPages(["page one text", "   ", "page three text"]);
  assert.deepEqual(
    chunks.map((c) => c.page),
    [1, 3],
  );
});

test("buildTsQuery drops stopwords, is prefix based, and is injection safe", () => {
  assert.equal(
    buildTsQuery("fine for losing ID card"),
    "fine:* | losing:* | id | card:*",
  );
  assert.equal(buildTsQuery("the of and"), null);
  const q = buildTsQuery("x'); drop table users; -- & | !");
  assert.ok(q && !/[;'"()&!]/.test(q.replace(/ \| /g, "")));
});

test("parseHeadline turns highlight markers into parts", () => {
  const parts = parseHeadline("pay the \u27e6late\u27e7 fee \u27e6today\u27e7");
  assert.deepEqual(
    parts.filter((p) => p.match).map((p) => p.text),
    ["late", "today"],
  );
  assert.equal(parts.map((p) => p.text).join(""), "pay the late fee today");
});

test("fuseRanks rewards items found by both lists", () => {
  const s = fuseRanks([
    ["a", "b", "c"],
    ["c", "d"],
  ]);
  assert.ok((s.get("c") ?? 0) > (s.get("b") ?? 0));
});

test("parseModelAnswer tolerates fences and rejects junk", () => {
  const ok = parseModelAnswer(
    '```json\n{"sufficient":true,"answer":"Rs 300 [1]","citations":[1]}\n```',
  );
  assert.deepEqual(ok, {
    sufficient: true,
    answer: "Rs 300 [1]",
    citations: [1],
  });
  assert.equal(parseModelAnswer("not json"), null);
  assert.equal(parseModelAnswer('{"answer":"x"}'), null);
});

test("checkCitations removes sources the model was never shown", () => {
  const r = checkCitations("Fee is Rs 300 [1]. Also Rs 5 [9].", [1, 9, 0], 3);
  assert.deepEqual(r.cited, [1]);
  assert.ok(!r.answer.includes("[9]"));
});

test("plainDashes and file name helpers", () => {
  assert.equal(plainDashes("a \u2014 b \u2013 c"), "a - b - c");
  assert.equal(safeFileName("../../etc/pass wd.pdf"), "pass_wd.pdf");
  assert.ok(bytesLookLikePdf(new TextEncoder().encode("%PDF-1.7 ...")));
  assert.ok(!bytesLookLikePdf(new TextEncoder().encode("MZ binary")));
});
