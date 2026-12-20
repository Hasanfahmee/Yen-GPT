import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildContext,
  interpretModelOutput,
} from "../../src/lib/server/college/answer";
import type { CollegeHit } from "../../src/lib/server/college/retrieve";

const hit = (n: number, title: string): CollegeHit => ({
  chunkId: `c${n}`,
  sourceType: "document",
  sourceId: `00000000-0000-4000-8000-00000000000${n}`,
  title,
  topic: "fees",
  locator: null,
  page: n,
  content: `Content of ${title}. The fee is Rs 300.`,
  snippet: [],
  score: 1,
  viaVector: true,
  viaKeyword: true,
});

const hits = [hit(1, "ID Card Policy"), hit(2, "Fines and Penalties")];

test("a grounded answer returns its cited sources with links", async () => {
  const out = await interpretModelOutput(
    JSON.stringify({
      sufficient: true,
      answer: "The fine is Rs 300 [1].",
      citations: [1],
    }),
    hits,
  );
  assert.equal(out.status, "answered");
  assert.equal(out.sources.length, 1);
  assert.equal(out.sources[0].title, "ID Card Policy");
  assert.match(
    out.sources[0].href,
    /\/api\/college\/documents\/.+\/file#page=1$/,
  );
});

test("a confident answer with no valid citation is not trusted", async () => {
  const out = await interpretModelOutput(
    JSON.stringify({
      sufficient: true,
      answer: "The fine is Rs 500.",
      citations: [7],
    }),
    hits,
  );
  assert.equal(out.status, "insufficient");
  assert.equal(out.sources.length, 0);
});

test("sufficient=false never yields sources", async () => {
  const out = await interpretModelOutput(
    JSON.stringify({
      sufficient: false,
      answer: "No document covers the gym.",
      citations: [1],
    }),
    hits,
  );
  assert.equal(out.status, "insufficient");
  assert.equal(out.sources.length, 0);
});

test("unparseable output falls back to the safe refusal", async () => {
  const out = await interpretModelOutput("Sure! The answer is 42.", hits);
  assert.equal(out.status, "insufficient");
  assert.match(out.answer, /college office/);
});

test("context numbers sources from 1 and includes page locations", () => {
  const ctx = buildContext(hits);
  assert.match(ctx, /^\[1\] Document: ID Card Policy, page 1/);
  assert.match(ctx, /\[2\] Document: Fines and Penalties, page 2/);
});
