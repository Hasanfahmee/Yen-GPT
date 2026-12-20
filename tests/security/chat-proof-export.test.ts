import assert from "node:assert/strict";
import { test } from "node:test";

import * as schema from "../../src/lib/db/schema";
import {
  alice,
  aliceChat,
  bobChat,
  fixture,
  id,
  loadServer,
  migration,
} from "./harness";

type Account = typeof import("../../src/lib/server/account");
type Availability =
  typeof import("../../src/lib/server/chat-proof-availability");

test("proof availability deduplicates probes and caches only positive results", async () => {
  let probes = 0;
  let ready = false;
  let failNext = true;
  const availability = loadServer<Availability>(
    "src/lib/server/chat-proof-availability.ts",
    {
      "server-only": {},
      "@/lib/db": {
        db: {
          select: () => ({
            from: async () => {
              probes++;
              await Promise.resolve();
              if (failNext) {
                failNext = false;
                throw new Error("probe failed");
              }
              return [{ ready }];
            },
          }),
        },
      },
    },
  );

  await assert.rejects(availability.isChatProofAvailable(), /probe failed/);
  assert.equal(await availability.isChatProofAvailable(), false);
  assert.equal(await availability.isChatProofAvailable(), false);
  assert.equal(probes, 3, "false and failed probes must not be cached");

  ready = true;
  assert.deepEqual(
    await Promise.all([
      availability.isChatProofAvailable(),
      availability.isChatProofAvailable(),
      availability.isChatProofAvailable(),
    ]),
    [true, true, true],
  );
  assert.equal(probes, 4, "concurrent callers must share one schema probe");
  assert.equal(await availability.isChatProofAvailable(), true);
  assert.equal(probes, 4, "a warm positive check must issue no SQL probe");
});

test("account export preserves owned proof history and works before the proof migration", async (t) => {
  const { pg, db, mocks } = await fixture();
  t.after(() => pg.close());
  mocks["server-only"] = {};
  for (const statement of migration("0000_foamy_senator_kelly").split(
    "--> statement-breakpoint",
  )) {
    if (
      /^\s*CREATE TYPE "public"\."(?:scaffold_mode|session_status)"/.test(
        statement,
      ) ||
      /^\s*CREATE TABLE "sessions"/.test(statement)
    )
      await pg.exec(statement);
  }
  for (const statement of migration("0005_pretty_gargoyle").split(
    "--> statement-breakpoint",
  )) {
    if (/^\s*ALTER TABLE "sessions"/.test(statement)) await pg.exec(statement);
  }
  await pg.exec("create table usage_events (user_id uuid, kind usage_kind)");
  mocks["@/lib/supabase/server"] = {
    createClient: async () => ({ storage: {} }),
  };
  const availability = loadServer<Availability>(
    "src/lib/server/chat-proof-availability.ts",
    mocks,
  );
  mocks["@/lib/server/chat-proof-availability"] = availability;
  const account = loadServer<Account>("src/lib/server/account.ts", mocks);

  assert.equal(await availability.isChatProofAvailable(), false);
  const beforeMigration = await account.buildAccountExport(alice);
  assert.equal(beforeMigration.data.version, 2);
  assert.equal(beforeMigration.counts.chatProofs, 0);

  await pg.exec(migration("0021_chat_portfolio_proofs"));
  assert.equal(await availability.isChatProofAvailable(), true);
  await db.insert(schema.chatProofs).values([
    { id: id(71), chatId: aliceChat },
    { id: id(72), chatId: bobChat },
  ]);
  await db.insert(schema.chatProofRevisions).values([
    {
      id: id(73),
      proofId: id(71),
      version: 1,
      content: { title: "Alice first" },
      sourceHash: "first",
      coverage: {},
      sourceMessageIds: [],
      evidence: ["Alice quote"],
      metadata: {},
    },
    {
      id: id(74),
      proofId: id(71),
      version: 2,
      content: { title: "Alice revised" },
      sourceHash: "second",
      coverage: {},
      sourceMessageIds: [],
      evidence: ["Alice revised quote"],
      metadata: {},
    },
    {
      id: id(75),
      proofId: id(72),
      version: 1,
      content: { title: "Bob private" },
      sourceHash: "bob",
      coverage: {},
      sourceMessageIds: [],
      evidence: ["Bob private quote"],
      metadata: {},
    },
  ]);
  await db.insert(schema.chatProofGenerations).values({
    id: id(76),
    proofId: id(71),
    requestId: id(77),
    sourceHash: "first",
    generatorVersion: "test",
    status: "completed",
    outcome: "ready",
    expiresAt: new Date(Date.now() + 60_000),
    leaseToken: id(78),
  });

  const exported = await account.buildAccountExport(alice);
  const chats = exported.data.chats as Array<{
    id: string;
    proof: {
      revisions: Array<{ version: number; evidence: string[] }>;
      generations: Array<Record<string, unknown>>;
    };
  }>;
  assert.equal(exported.counts.chatProofs, 1);
  assert.equal(exported.counts.chatProofRevisions, 2);
  assert.deepEqual(
    chats.map((chat) => chat.id),
    [aliceChat],
  );
  assert.deepEqual(
    chats[0].proof.revisions.map((revision) => revision.version),
    [1, 2],
  );
  assert.deepEqual(chats[0].proof.revisions[1].evidence, [
    "Alice revised quote",
  ]);
  assert.equal(chats[0].proof.generations[0].outcome, "ready");
  assert.equal("leaseToken" in chats[0].proof.generations[0], false);
  assert.equal(JSON.stringify(exported.data).includes("Bob private"), false);
});
