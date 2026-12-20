import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { fixture, loadServer } from "./harness";

type Usage = typeof import("../../src/lib/server/usage");
type ChatAi = typeof import("../../src/lib/server/ai/chat");
type Reading = typeof import("../../src/lib/server/reading");

const originalBudget = process.env.AI_DAILY_CALL_BUDGET;

afterEach(() => {
  if (originalBudget === undefined) delete process.env.AI_DAILY_CALL_BUDGET;
  else process.env.AI_DAILY_CALL_BUDGET = originalBudget;
});

async function usageFixture() {
  const base = await fixture();
  await base.pg.exec(`alter type usage_kind add value 'embed'`);
  await base.pg.exec(`
    create table usage_events (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users(id) on delete cascade,
      session_id uuid,
      kind usage_kind not null,
      model text not null,
      tokens_in integer not null default 0,
      tokens_out integer not null default 0,
      created_at timestamptz not null default now()
    );
    create index usage_user_day_idx on usage_events(user_id, created_at);
  `);
  const usage = loadServer<Usage>("src/lib/server/usage.ts", base.mocks);
  base.mocks["@/lib/server/usage"] = usage;
  return { ...base, usage };
}

test("daily allowance reservation is atomic for concurrent requests", async (t) => {
  const { pg, usage } = await usageFixture();
  t.after(() => pg.close());
  process.env.AI_DAILY_CALL_BUDGET = "3";

  const attempts = await Promise.allSettled(
    Array.from({ length: 12 }, () =>
      usage.beginUsage({
        userId: "00000000-0000-4000-8000-000000000001",
        kind: "chat",
        model: "test",
      }),
    ),
  );

  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 3);
  const rejected = attempts.filter(
    (r): r is PromiseRejectedResult => r.status === "rejected",
  );
  assert.equal(rejected.length, 9);
  assert(rejected.every((r) => usage.isUsageBudgetExceeded(r.reason)));
  const totalRows = (await pg.query("select count(*) as n from usage_events"))
    .rows as { n: number }[];
  assert.equal(Number(totalRows[0].n), 3);
});

test("failed paid calls remain counted while explicit pre-call cancellation releases a slot", async (t) => {
  const { pg, usage } = await usageFixture();
  t.after(() => pg.close());
  process.env.AI_DAILY_CALL_BUDGET = "1";
  const args = {
    userId: "00000000-0000-4000-8000-000000000001",
    kind: "chat" as const,
    model: "test",
  };

  const spent = await usage.beginUsage(args);
  await usage.deleteUsage(spent);
  await assert.rejects(
    () => usage.beginUsage(args),
    (err) => usage.isUsageBudgetExceeded(err),
  );

  await usage.cancelUsage(spent);
  const replacement = await usage.beginUsage(args);
  await usage.finishUsage(replacement, 17, 9);
  const [row] = (
    await pg.query(
      "select tokens_in, tokens_out from usage_events where id = $1",
      [replacement],
    )
  ).rows as { tokens_in: number; tokens_out: number }[];
  assert.deepEqual(row, { tokens_in: 17, tokens_out: 9 });
});

test("invalid explicit AI budgets deny provider reservations instead of enabling the default", async (t) => {
  const { pg, usage } = await usageFixture();
  t.after(() => pg.close());
  const userId = "00000000-0000-4000-8000-000000000001";
  for (const value of ["not-a-number", "NaN", "Infinity", "-1", ""]) {
    process.env.AI_DAILY_CALL_BUDGET = value;
    assert.deepEqual(await usage.checkDailyBudget(userId), {
      allowed: false,
      used: 0,
      budget: 0,
    });
    await assert.rejects(
      usage.beginUsage({ userId, kind: "chat", model: "test" }),
      (err) => usage.isUsageBudgetExceeded(err),
    );
  }
  delete process.env.AI_DAILY_CALL_BUDGET;
  assert.equal((await usage.checkDailyBudget(userId)).budget, 80);
});

test("embedding events preserve separate accounting and do not consume the paid-call allowance", async (t) => {
  const { pg, usage } = await usageFixture();
  t.after(() => pg.close());
  process.env.AI_DAILY_CALL_BUDGET = "1";
  const userId = "00000000-0000-4000-8000-000000000001";

  const embedId = await usage.beginUsage({
    userId,
    kind: "embed",
    model: "embed-test",
  });
  assert.equal((await usage.checkDailyBudget(userId)).used, 0);
  await usage.beginUsage({ userId, kind: "chat", model: "chat-test" });
  await usage.deleteUsage(embedId);
  const embedRows = (
    await pg.query(
      "select count(*) as n from usage_events where kind = 'embed'",
    )
  ).rows as { n: number }[];
  assert.equal(Number(embedRows[0].n), 0);
});

test("reading generation lease admits only one concurrent worker and can be released", async (t) => {
  const { pg, mocks } = await usageFixture();
  t.after(() => pg.close());
  await pg.exec(`
    create table course_materials (
      id uuid primary key,
      upload_state text not null default 'committed',
      reading_generation_claimed_at timestamptz
    );
    insert into course_materials (id) values
      ('00000000-0000-4000-8000-000000000020');
    insert into course_materials (id, upload_state) values
      ('00000000-0000-4000-8000-000000000021', 'reserved');
  `);
  mocks["@/lib/reading"] = {
    FACETS: {},
    facetsFor: () => [],
    isBlankAnswer: () => false,
    isFacetKey: () => false,
    selectFacetsForCount: () => [],
  };
  mocks["@/lib/server/ai/reading"] = {
    FACET_BATCH: 3,
    generateBrief: async () => {
      throw new Error("not used");
    },
    generateQuestionSet: async () => {
      throw new Error("not used");
    },
  };
  let materialReads = 0;
  mocks["@/lib/server/course-materials"] = {
    READING_GENERATION_LEASE_MS: 15 * 60 * 1000,
    getMaterial: async () => {
      materialReads++;
      return null;
    },
  };
  mocks["@/lib/server/courses"] = {
    parseReadingConfig: () => ({ questionCount: 0 }),
  };
  const reading = loadServer<Reading>("src/lib/server/reading.ts", mocks);
  const materialId = "00000000-0000-4000-8000-000000000020";

  const claims = await Promise.all(
    Array.from({ length: 8 }, () => reading.claimReadingGeneration(materialId)),
  );
  const acquired = claims.filter((claim): claim is Date => claim !== null);
  assert.equal(acquired.length, 1);
  assert.equal(
    await reading.claimReadingGeneration(
      "00000000-0000-4000-8000-000000000021",
    ),
    null,
    "an uncommitted upload must not acquire a generation lease",
  );

  const busy = await reading.advanceReadingGeneration({
    course: { id: "00000000-0000-4000-8000-000000000010" } as never,
    materialId,
    userId: "00000000-0000-4000-8000-000000000001",
  });
  assert.equal(busy, "busy");
  assert.equal(
    materialReads,
    0,
    "a worker must acquire the lease before reading generation state",
  );

  await reading.releaseReadingGeneration(materialId, acquired[0]);
  const reacquired = await reading.claimReadingGeneration(materialId);
  assert(reacquired);
  await reading.releaseReadingGeneration(materialId, reacquired);
});

test("title and transcription helpers meter their own provider calls and skip the provider when exhausted", async (t) => {
  const { pg, mocks, usage } = await usageFixture();
  t.after(() => pg.close());
  process.env.AI_DAILY_CALL_BUDGET = "2";
  let providerCalls = 0;
  mocks.ai = {
    generateText: async () => {
      providerCalls++;
      return {
        text: "Rendered content",
        usage: { inputTokens: 11, outputTokens: 7 },
      };
    },
    smoothStream: () => undefined,
    streamText: () => {
      throw new Error("streaming is not used by this test");
    },
  };
  mocks["./provider"] = {
    CHAT_MODEL: "chat-test",
    THINKING: { minimal: {}, medium: {} },
    getModel: () => ({}),
    getTranscribeModel: () => ({}),
  };
  mocks["./prompts"] = { renderPrompt: () => "" };
  mocks["@/lib/server/usage"] = usage;
  const chatAi = loadServer<ChatAi>("src/lib/server/ai/chat.ts", mocks);
  const userId = "00000000-0000-4000-8000-000000000001";

  assert.equal(
    await chatAi.generateChatTitle("A first question", userId),
    "Rendered content",
  );
  assert.equal(
    await chatAi.transcribeAttachment(
      { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" },
      "work.png",
      userId,
    ),
    "Rendered content",
  );
  assert.equal(
    await chatAi.generateChatTitle("Fallback words here", userId),
    "Fallback words here",
  );
  assert.equal(providerCalls, 2);
  assert.equal((await usage.checkDailyBudget(userId)).used, 2);
});
