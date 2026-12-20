import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alice,
  aliceChat,
  aliceMessage,
  bob,
  bobChat,
  fixture,
  id,
  loadServer,
  migration,
} from "./harness";
import * as shared from "../../src/lib/chat-proof";
import * as schema from "../../src/lib/db/schema";
import type {
  ChatProofGeneratorResult,
  ChatProofSourceChunk,
} from "../../src/lib/server/ai/chat-proof";

type Service = typeof import("../../src/lib/server/chat-proofs");
type Usage = typeof import("../../src/lib/server/usage");

async function proofFixture() {
  const base = await fixture();
  await base.pg.exec("alter type usage_kind add value 'embed'");
  await base.pg.exec(migration("0021_chat_portfolio_proofs"));
  await base.pg.exec(`create table usage_events (
    id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade,
    session_id uuid, kind usage_kind not null, model text not null,
    tokens_in integer not null default 0, tokens_out integer not null default 0, created_at timestamptz not null default now()
  )`);
  base.mocks["server-only"] = {};
  base.mocks["@/lib/chat-proof"] = shared;
  const dbOperations: Array<{
    kind: "select" | "update";
    fields: string[] | null;
    revisionFields?: string[];
  }> = [];
  const instrumentedDb = new Proxy(base.db, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (property !== "select" && property !== "update") return value;
      return (...args: unknown[]) => {
        dbOperations.push({
          kind: property,
          ...(property === "select" &&
          args[0] &&
          typeof args[0] === "object" &&
          "revision" in args[0] &&
          args[0].revision &&
          typeof args[0].revision === "object"
            ? { revisionFields: Object.keys(args[0].revision) }
            : {}),
          fields:
            property === "select" &&
            args[0] !== undefined &&
            typeof args[0] === "object" &&
            args[0] !== null
              ? Object.keys(args[0])
              : null,
        });
        return Reflect.apply(value, target, args);
      };
    },
  });
  base.mocks["@/lib/db"] = {
    db: instrumentedDb,
    schema: base.mocks["@/lib/db/schema"],
  };
  base.mocks["@/lib/server/chat-proof-availability"] = {
    isChatProofAvailable: async () => true,
  };
  base.mocks["@/lib/server/chat-proof-errors"] = loadServer(
    "src/lib/server/chat-proof-errors.ts",
    base.mocks,
  );
  const faults = { finishUsage: false };
  const usage = loadServer<Usage>("src/lib/server/usage.ts", base.mocks);
  base.mocks["@/lib/server/usage"] = {
    ...usage,
    finishUsage: async (...args: Parameters<Usage["finishUsage"]>) => {
      if (faults.finishUsage)
        throw Object.assign(new Error("private database row contents"), {
          code: "40001",
        });
      return usage.finishUsage(...args);
    },
  };
  base.mocks["@/lib/server/rate-limit"] = {
    checkCustomLimit: async () => ({ allowed: true }),
  };
  const state = {
    calls: 0,
    extractCalls: 0,
    chunks: false,
    outcome: "ready" as
      | "ready"
      | "no_material_change"
      | "insufficient_evidence",
    providerError: false,
    invalidEvidence: false,
    beforeResult: undefined as (() => Promise<void>) | undefined,
  };
  const plan = (
    snapshot: shared.SavedChatProofSnapshot,
  ): ChatProofSourceChunk[] => [
    {
      index: 0,
      total: 2,
      messages: snapshot.messages.slice(0, 2),
      attachments: [],
    },
    {
      index: 1,
      total: 2,
      messages: snapshot.messages.slice(2),
      attachments: [],
    },
  ];
  base.mocks["@/lib/server/ai/chat-proof"] = {
    CHAT_PROOF_MODEL: "test-model",
    CHAT_PROOF_GENERATOR_VERSION: "test-v1",
    needsChatProofChunking: () => state.chunks,
    planChatProofChunks: plan,
    extractChatProofChunk: async (args: {
      beforeProviderCall: () => Promise<void>;
    }) => {
      await args.beforeProviderCall();
      state.calls++;
      state.extractCalls++;
      if (state.providerError)
        throw new Error("provider failure with private source");
      return {
        artifact: {
          claims: [],
          corrections: [],
          limitations: [],
          assistanceFacts: [],
        },
        usage: { inputTokens: 5, outputTokens: 3, model: "test-model" },
        promptVersion: "test",
        generatorVersion: "test-v1",
      };
    },
    synthesizeChatProof: async (args: {
      snapshot: shared.SavedChatProofSnapshot;
      beforeProviderCall: () => Promise<void>;
    }): Promise<ChatProofGeneratorResult> => {
      await args.beforeProviderCall();
      state.calls++;
      if (state.beforeResult) await state.beforeResult();
      if (state.providerError)
        throw new Error("provider failure with private source");
      const user = args.snapshot.messages.find((m) => m.role === "user")!;
      const common = {
        usage: { inputTokens: 10, outputTokens: 8, model: "test-model" },
        promptVersion: "test",
        generatorVersion: "test-v1",
        reason: "Assessed saved reasoning.",
      };
      if (state.outcome !== "ready")
        return { ...common, outcome: state.outcome, content: null };
      return {
        ...common,
        outcome: "ready",
        content: {
          schemaVersion: 1,
          title: "Reasoning record",
          position: null,
          contributions: [
            {
              text: "Explained the approach.",
              evidence: [
                {
                  messageId: state.invalidEvidence ? id(999) : user.id,
                  quote: user.content,
                  supports: "This is the saved explanation.",
                },
              ],
            },
          ],
          development: null,
          limitations: [],
          assistance: "The tutor provided contextual prompts.",
        },
      };
    },
  };
  const service = loadServer<Service>(
    "src/lib/server/chat-proofs.ts",
    base.mocks,
  );
  return { ...base, service, usage, state, faults, dbOperations };
}

test("proof migration is executable and enforces server-only access, parent constraints, immutable history and cascades", async (t) => {
  const { pg, service } = await proofFixture();
  t.after(() => pg.close());
  const first = await service.startChatProof(aliceChat, alice, {
    requestId: id(20),
  });
  const other = await service.startChatProof(bobChat, bob, {
    requestId: id(21),
  });
  assert(first.proof && other.proof);
  assert.equal(first.proof.sourceLastMessageId, aliceMessage);
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    try {
      for (const table of [
        "chat_proofs",
        "chat_proof_revisions",
        "chat_proof_generations",
      ]) {
        await assert.rejects(
          pg.query(`select * from ${table}`),
          /permission denied/,
        );
        await assert.rejects(
          pg.query(`delete from ${table}`),
          /permission denied/,
        );
      }
    } finally {
      await pg.exec("reset role");
    }
  }
  await assert.rejects(
    pg.query("update chat_proofs set current_revision_id=$1 where id=$2", [
      other.proof.id,
      first.proof.proofId,
    ]),
    /foreign key/,
  );
  await assert.rejects(
    pg.query("update chat_proof_revisions set content='{}' where id=$1", [
      first.proof.id,
    ]),
    /immutable/,
  );
  await assert.rejects(
    pg.query("update chat_proofs set chat_id=$1 where id=$2", [
      bobChat,
      first.proof.proofId,
    ]),
    /immutable/,
  );
  await pg.query("delete from chats where id=$1", [aliceChat]);
  assert.equal(
    (
      await pg.query("select * from chat_proofs where id=$1", [
        first.proof.proofId,
      ])
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await pg.query("select * from chat_proof_revisions where proof_id=$1", [
        first.proof.proofId,
      ])
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await pg.query("select * from chat_proof_generations where proof_id=$1", [
        first.proof.proofId,
      ])
    ).rows.length,
    0,
  );
});

test("owned reads and generation association checks reject other users and malformed proof IDs", async (t) => {
  const { pg, service } = await proofFixture();
  t.after(() => pg.close());
  const status = await service.startChatProof(aliceChat, alice, {
    requestId: id(30),
  });
  assert(status.proof && status.generation);
  assert.equal(await service.getChatProof(status.proof.proofId, bob), null);
  assert.equal(await service.getChatProof("bad UUID", alice), null);
  assert.deepEqual(await service.listChatProofs(bob), []);
  await assert.rejects(
    service.getChatProofStatus(aliceChat, bob),
    (e: unknown) => (e as { code: string }).code === "not_found",
  );
  await assert.rejects(
    service.advanceChatProof(bobChat, bob, status.generation.id),
    (e: unknown) => (e as { code: string }).code === "not_found",
  );
  await assert.rejects(
    service.deleteChatProof(aliceChat, bob),
    (e: unknown) => (e as { code: string }).code === "not_found",
  );
});

test("concurrent duplicate requests make one paid call and one immutable revision", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  await Promise.all(
    Array.from({ length: 8 }, (_, n) =>
      service.startChatProof(aliceChat, alice, { requestId: id(40 + n) }),
    ),
  );
  assert.equal(state.calls, 1);
  assert.equal(
    (await pg.query("select * from chat_proof_revisions")).rows.length,
    1,
  );
  assert.equal(
    (await pg.query("select * from chat_proof_generations")).rows.length,
    1,
  );
  assert.equal((await pg.query("select * from usage_events")).rows.length, 1);
  await service.startChatProof(aliceChat, alice, { requestId: id(55) });
  assert.equal(state.calls, 1);
  const terminal = await pg.query<{
    snapshot: unknown;
    chunk_results: unknown;
  }>("select snapshot,chunk_results from chat_proof_generations");
  assert.deepEqual(terminal.rows, [{ snapshot: null, chunk_results: null }]);
});

test("content hashes ignore rename and freeze the source while a new message arrives", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  const before = await service.getChatProofStatus(aliceChat, alice);
  await pg.query(
    "update chats set title='Renamed',updated_at=now() where id=$1",
    [aliceChat],
  );
  assert.equal(
    (await service.getChatProofStatus(aliceChat, alice)).sourceHash,
    before.sourceHash,
  );
  state.beforeResult = async () => {
    await pg.query(
      "insert into chat_messages(id,chat_id,role,content) values($1,$2,'user','A later contribution')",
      [id(60), aliceChat],
    );
  };
  const status = await service.startChatProof(aliceChat, alice, {
    requestId: id(61),
  });
  assert.equal(status.proof?.coverage.messageCount, 1);
  assert.equal(status.proof?.sourceHash, before.sourceHash);
  assert.equal(status.stale, true);
});

test("failed provider attempts remain charged; explicit new keys retry while old requests remain idempotent", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.providerError = true;
  const failed = await service.startChatProof(aliceChat, alice, {
    requestId: id(70),
  });
  assert.equal(failed.generation?.status, "failed");
  assert.equal(failed.generation?.error, "provider_failed");
  assert.equal(state.calls, 1);
  state.providerError = false;
  await service.startChatProof(aliceChat, alice, { requestId: id(70) });
  assert.equal(state.calls, 1);
  const success = await service.startChatProof(aliceChat, alice, {
    requestId: id(71),
  });
  assert.equal(success.proof?.version, 1);
  assert.equal(state.calls, 2);
  await service.startChatProof(aliceChat, alice, { requestId: id(70) });
  assert.equal(state.calls, 2);
  assert.equal((await pg.query("select * from usage_events")).rows.length, 2);
  assert.equal(
    (await pg.query("select * from chat_proof_generations")).rows.length,
    1,
  );
});

test("post-provider accounting failures are not reported as provider failures or leaked", async (t) => {
  const { pg, service, state, faults, events } = await proofFixture();
  t.after(() => pg.close());
  faults.finishUsage = true;
  const failed = await service.startChatProof(aliceChat, alice, {
    requestId: id(75),
  });
  assert.equal(state.calls, 1);
  assert.equal(failed.generation?.status, "failed");
  assert.equal(failed.generation?.error, "persistence_failed");
  assert.doesNotMatch(
    failed.reason ?? "",
    /private|database row|provider could not complete/i,
  );
  const event = events.find(({ event }) => event === "chat_proof_failed");
  assert.deepEqual(event, {
    event: "chat_proof_failed",
    data: {
      generationId: failed.generation?.id,
      errorCode: "persistence_failed",
      providerInvoked: true,
      model: "test-model",
      elapsedMs: (event?.data as { elapsedMs: number }).elapsedMs,
      usageReconciled: false,
      stage: "accounting",
      errorName: "Error",
      sqlCode: "40001",
    },
  });
  assert.doesNotMatch(JSON.stringify(event), /private|database row contents/i);
  assert.deepEqual(
    (await pg.query("select tokens_in,tokens_out from usage_events")).rows,
    [{ tokens_in: 0, tokens_out: 0 }],
  );
});

test("quota failures invoke no provider and can recover with an explicit retry", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  const old = process.env.AI_DAILY_CALL_BUDGET;
  t.after(() => {
    if (old === undefined) delete process.env.AI_DAILY_CALL_BUDGET;
    else process.env.AI_DAILY_CALL_BUDGET = old;
  });
  process.env.AI_DAILY_CALL_BUDGET = "0";
  const failed = await service.startChatProof(aliceChat, alice, {
    requestId: id(80),
  });
  assert.equal(failed.generation?.error, "budget_exceeded");
  assert.equal(state.calls, 0);
  process.env.AI_DAILY_CALL_BUDGET = "80";
  assert.equal(
    (await service.startChatProof(aliceChat, alice, { requestId: id(81) }))
      .proof?.version,
    1,
  );
  assert.equal(state.calls, 1);
});

test("invalid references preserve the last good version; completed no-op updates clear staleness and are cached", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  const initial = await service.startChatProof(aliceChat, alice, {
    requestId: id(90),
  });
  await pg.query(
    "insert into chat_messages(id,chat_id,role,content) values($1,$2,'user','New reasoning')",
    [id(91), aliceChat],
  );
  state.invalidEvidence = true;
  const invalid = await service.startChatProof(aliceChat, alice, {
    requestId: id(92),
  });
  assert.equal(invalid.generation?.error, "invalid_evidence");
  assert.equal(invalid.proof?.id, initial.proof?.id);
  state.invalidEvidence = false;
  state.outcome = "no_material_change";
  const unchanged = await service.startChatProof(aliceChat, alice, {
    requestId: id(93),
  });
  assert.equal(unchanged.outcome, "no_material_change");
  assert.equal(unchanged.stale, false);
  assert.equal(unchanged.proof?.id, initial.proof?.id);
  assert.equal(unchanged.proof?.coverage.messageCount, 1);
  await service.startChatProof(aliceChat, alice, { requestId: id(94) });
  assert.equal(state.calls, 3);
  assert.equal(
    (await service.getChatProof(initial.proof!.proofId, alice))?.stale,
    false,
  );
});

test("insufficient outcomes are cached without publishing an achievement card", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.outcome = "insufficient_evidence";
  assert.equal(
    (await service.startChatProof(aliceChat, alice, { requestId: id(100) }))
      .outcome,
    "insufficient_evidence",
  );
  await service.startChatProof(aliceChat, alice, { requestId: id(101) });
  assert.equal(state.calls, 1);
  assert.deepEqual(await service.listChatProofs(alice), []);
});

test("unavailable attachments require an explicit choice and coverage remains honest", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  await pg.query(
    "insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes) values($1,$2,$3,$4,'owned/path','application/pdf','Pending.pdf',100)",
    [id(110), aliceChat, aliceMessage, alice],
  );
  await assert.rejects(
    service.startChatProof(aliceChat, alice, { requestId: id(111) }),
    (e: unknown) => (e as { code: string }).code === "attachments_processing",
  );
  assert.equal(state.calls, 0);
  const status = await service.startChatProof(aliceChat, alice, {
    requestId: id(112),
    availableTextOnly: true,
  });
  assert.deepEqual(status.proof?.coverage.unavailableAttachments, [
    "Pending.pdf",
  ]);
  await pg.query(
    "update chat_attachments set transcript='Reference text' where id=$1",
    [id(110)],
  );
  assert.equal(
    (await service.getChatProofStatus(aliceChat, alice)).stale,
    true,
  );
});

test("deleted source revokes an in-flight token, clears temporary copies and prevents a late revision", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.beforeResult = async () => {
    await pg.query("delete from chat_messages where id=$1", [aliceMessage]);
  };
  const status = await service.startChatProof(aliceChat, alice, {
    requestId: id(120),
  });
  assert.equal(status.proof, null);
  assert.equal(status.generation?.error, "source_deleted");
  assert.deepEqual(
    (
      await pg.query(
        "select snapshot,chunk_results,lease_token from chat_proof_generations",
      )
    ).rows,
    [{ snapshot: null, chunk_results: null, lease_token: null }],
  );
});

test("deleting a proof during a provider call cascades everything and late results cannot recreate it", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.beforeResult = () => service.deleteChatProof(aliceChat, alice);
  const status = await service.startChatProof(aliceChat, alice, {
    requestId: id(130),
  });
  assert.equal(status.proof, null);
  assert.equal(status.generation, null);
  for (const table of [
    "chat_proofs",
    "chat_proof_revisions",
    "chat_proof_generations",
  ])
    assert.equal((await pg.query(`select * from ${table}`)).rows.length, 0);
});

test("long chats resume one chunk per request and reuse only unchanged bounded chunk artifacts", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.chunks = true;
  for (let n = 0; n < 3; n++)
    await pg.query(
      "insert into chat_messages(id,chat_id,role,content,created_at) values($1,$2,'user',$3,now()+($4||' seconds')::interval)",
      [id(140 + n), aliceChat, `Reasoning ${n}`, String(n + 1)],
    );
  let status = await service.startChatProof(aliceChat, alice, {
    requestId: id(150),
  });
  assert.equal(status.generation?.status, "pending");
  assert.equal(status.generation.completedChunks, 1);
  assert.equal(state.calls, 1);
  status = await service.advanceChatProof(
    aliceChat,
    alice,
    status.generation.id,
  );
  assert.equal(status.generation?.completedChunks, 2);
  assert.equal(state.calls, 2);
  status = await service.advanceChatProof(
    aliceChat,
    alice,
    status.generation!.id,
  );
  assert.equal(status.proof?.version, 1);
  assert.equal(state.calls, 3);
  await pg.query(
    "insert into chat_messages(id,chat_id,role,content,created_at) values($1,$2,'user','Additional explanation',now()+interval '10 seconds')",
    [id(151), aliceChat],
  );
  status = await service.startChatProof(aliceChat, alice, {
    requestId: id(152),
  });
  assert.equal(
    state.calls,
    3,
    "unchanged first chunk comes from bounded revision evidence cache",
  );
  status = await service.advanceChatProof(
    aliceChat,
    alice,
    status.generation!.id,
  );
  status = await service.advanceChatProof(
    aliceChat,
    alice,
    status.generation!.id,
  );
  assert.equal(status.proof?.version, 2);
  assert.equal(state.calls, 5);
  assert.equal(
    (await service.getChatProof(status.proof!.proofId, alice, 1))?.revision
      .version,
    1,
  );
  assert.deepEqual(
    (
      await pg.query(
        "select snapshot,chunk_results from chat_proof_generations",
      )
    ).rows,
    [
      { snapshot: null, chunk_results: null },
      { snapshot: null, chunk_results: null },
    ],
  );
});

test("expired attempts discard full snapshots and explicit retries receive a fresh lease", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.chunks = true;
  let status = await service.startChatProof(aliceChat, alice, {
    requestId: id(160),
  });
  await pg.query(
    "update chat_proof_generations set expires_at=now()-interval '1 second' where id=$1",
    [status.generation!.id],
  );
  status = await service.getChatProofStatus(aliceChat, alice);
  assert.equal(status.generation?.error, "generation_expired");
  assert.deepEqual(
    (
      await pg.query(
        "select snapshot,chunk_results from chat_proof_generations",
      )
    ).rows,
    [{ snapshot: null, chunk_results: null }],
  );
  status = await service.startChatProof(aliceChat, alice, {
    requestId: id(161),
  });
  assert.equal(status.generation?.status, "pending");
  assert.equal(state.calls, 2);
});

test("warm status reads bounded generation fields and scopes expiry cleanup to the owned proof", async (t) => {
  const { pg, db, service, dbOperations } = await proofFixture();
  t.after(() => pg.close());

  await db.insert(schema.chatProofs).values([
    { id: id(200), chatId: aliceChat },
    { id: id(201), chatId: bobChat },
  ]);
  const largeSnapshot = { source: "x".repeat(64 * 1024) };
  await db.insert(schema.chatProofGenerations).values([
    {
      id: id(202),
      proofId: id(200),
      requestId: id(203),
      requestIds: [id(203)],
      sourceHash: "alice-source",
      generatorVersion: "test-v1",
      status: "pending",
      snapshot: largeSnapshot,
      chunkResults: [{ privateArtifact: "y".repeat(16 * 1024) }],
      expiresAt: new Date(Date.now() + 60_000),
    },
    {
      id: id(204),
      proofId: id(201),
      requestId: id(205),
      requestIds: [id(205)],
      sourceHash: "bob-source",
      generatorVersion: "test-v1",
      status: "pending",
      snapshot: largeSnapshot,
      expiresAt: new Date(Date.now() - 60_000),
    },
  ]);

  const fullPayload = await pg.query(
    "select * from chat_proof_generations where id=$1",
    [id(202)],
  );
  dbOperations.length = 0;
  const status = await service.getChatProofStatus(aliceChat, alice);

  assert.equal(status.generation?.id, id(202));
  assert.equal(dbOperations.length, 4);
  const generationSelect = dbOperations.find(
    (operation) =>
      operation.kind === "select" &&
      operation.fields?.includes("completedChunks"),
  );
  assert.deepEqual(generationSelect?.fields, [
    "id",
    "sourceHash",
    "generatorVersion",
    "baseRevisionId",
    "status",
    "phase",
    "completedChunks",
    "totalChunks",
    "outcome",
    "reason",
    "error",
  ]);
  assert.equal(generationSelect?.fields?.includes("snapshot"), false);
  assert.equal(generationSelect?.fields?.includes("chunkResults"), false);
  assert.ok(
    Buffer.byteLength(JSON.stringify(fullPayload.rows)) > 80_000,
    "the fixture's old full-row payload should include the large snapshot and chunk cache",
  );
  assert.ok(
    Buffer.byteLength(JSON.stringify(status.generation)) < 1_000,
    "the warm status result should remain bounded by scalar status fields",
  );

  const untouched = await pg.query<{ status: string }>(
    "select status from chat_proof_generations where id=$1",
    [id(204)],
  );
  assert.equal(untouched.rows[0]?.status, "pending");
  await service.cleanupExpiredChatProofGenerations();
  const swept = await pg.query<{ status: string }>(
    "select status from chat_proof_generations where id=$1",
    [id(204)],
  );
  assert.equal(swept.rows[0]?.status, "failed");
});

test("lightweight no-proof status avoids transcript payloads and preserves ownership and text eligibility", async (t) => {
  const { pg, service, dbOperations, mocks } = await proofFixture();
  t.after(() => pg.close());
  const transcript = "Reference material. ".repeat(20_000);
  await pg.query(
    "insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes,transcript) values($1,$2,$3,$4,'owned/large','application/pdf','Large.pdf',100,$5)",
    [id(220), aliceChat, aliceMessage, alice, transcript],
  );
  const full = await service.getChatProofStatus(aliceChat, alice);
  assert.ok(full.sourceHash.length > 0);
  dbOperations.length = 0;
  const light = await service.getChatProofStatus(aliceChat, alice, {
    lightweightNoProof: true,
  });
  assert.deepEqual(light, { ...full, sourceHash: "" });
  assert.equal(dbOperations.length, 1);
  assert.deepEqual(dbOperations[0]?.fields, ["hasUserMessages", "proof"]);
  assert.ok(
    !dbOperations.some((operation) => operation.fields?.includes("messages")),
  );
  t.diagnostic(
    `No-proof fixture: ${Buffer.byteLength(transcript)} transcript bytes omitted; ${dbOperations.length} database queries; ${Buffer.byteLength(JSON.stringify(light))}-byte status response.`,
  );
  await assert.rejects(
    service.getChatProofStatus(aliceChat, bob, { lightweightNoProof: true }),
    (error: unknown) => (error as { code: string }).code === "not_found",
  );
  const whitespace =
    "\t\n\r\v\f \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
  await pg.query("update chat_messages set content=$1 where id=$2", [
    whitespace,
    aliceMessage,
  ]);
  assert.equal(
    (
      await service.getChatProofStatus(aliceChat, alice, {
        lightweightNoProof: true,
      })
    ).hasUserMessages,
    false,
  );
  await pg.query("update chat_messages set content=$1 where id=$2", [
    `${whitespace}x`,
    aliceMessage,
  ]);
  assert.equal(
    (
      await service.getChatProofStatus(aliceChat, alice, {
        lightweightNoProof: true,
      })
    ).hasUserMessages,
    true,
  );
  mocks["@/lib/server/chat-proof-availability"] = {
    isChatProofAvailable: async () => false,
  };
  const unavailable = loadServer<Service>(
    "src/lib/server/chat-proofs.ts",
    mocks,
  );
  dbOperations.length = 0;
  assert.match(
    (
      await unavailable.getChatProofStatus(aliceChat, alice, {
        lightweightNoProof: true,
      })
    ).reason!,
    /being prepared/,
  );
  assert.equal(dbOperations.length, 1);
});

test("lightweight status retains exact hashes and freshness for existing proofs and pending generations", async (t) => {
  const { pg, service, state } = await proofFixture();
  t.after(() => pg.close());
  state.chunks = true;
  await service.startChatProof(aliceChat, alice, { requestId: id(230) });
  const pending = await service.getChatProofStatus(aliceChat, alice);
  assert.equal(pending.generation?.status, "pending");
  assert.deepEqual(
    await service.getChatProofStatus(aliceChat, alice, {
      lightweightNoProof: true,
    }),
    pending,
  );
  let status = pending;
  while (status.generation?.status === "pending") {
    status = await service.advanceChatProof(
      aliceChat,
      alice,
      status.generation.id,
    );
  }
  assert.ok(status.proof);
  await pg.query(
    "update chat_messages set content='Changed reasoning' where id=$1",
    [aliceMessage],
  );
  const full = await service.getChatProofStatus(aliceChat, alice);
  const light = await service.getChatProofStatus(aliceChat, alice, {
    lightweightNoProof: true,
  });
  assert.deepEqual(light, full);
  assert.equal(light.stale, true);
  assert.notEqual(light.sourceHash, status.sourceHash);
});

test("proof pages and portfolio omit historical revision caches and fetch only one revision body", async (t) => {
  const { pg, db, service, dbOperations } = await proofFixture();
  t.after(() => pg.close());
  const initial = await service.startChatProof(aliceChat, alice, {
    requestId: id(240),
  });
  const proof = initial.proof!;
  const [first] = await db.select().from(schema.chatProofRevisions);
  await db.insert(schema.chatProofRevisions).values(
    [2, 3, 4].map((version) => ({
      ...first,
      id: id(240 + version),
      version,
      content: { ...proof.content, title: `Revision ${version}` },
      metadata: { chunkCache: [{ artifact: "x".repeat(100_000) }] },
    })),
  );
  await pg.query("update chat_proofs set current_revision_id=$1 where id=$2", [
    id(244),
    proof.proofId,
  ]);
  const oldRows = await pg.query(
    "select * from chat_proof_revisions where proof_id=$1",
    [proof.proofId],
  );
  dbOperations.length = 0;
  const current = await service.getChatProof(proof.proofId, alice);
  assert.equal(current?.revision.version, 4);
  assert.deepEqual(
    current?.versions.map((revision) => revision.version),
    [4, 3, 2, 1],
  );
  const revisionReads = dbOperations.filter((operation) =>
    operation.fields?.includes("version"),
  );
  assert.equal(revisionReads.length, 2);
  assert.deepEqual(revisionReads[1]?.fields, ["version", "createdAt"]);
  assert.ok(!revisionReads[0]?.fields?.includes("metadata"));
  assert.ok(!revisionReads[0]?.fields?.includes("evidence"));
  assert.ok(Buffer.byteLength(JSON.stringify(oldRows.rows)) > 300_000);
  assert.ok(Buffer.byteLength(JSON.stringify(current)) < 5_000);
  t.diagnostic(
    `Proof history fixture: ${Buffer.byteLength(JSON.stringify(oldRows.rows))} old full-row bytes; ${Buffer.byteLength(JSON.stringify(current))}-byte selected proof and version menu.`,
  );
  assert.equal(
    (await service.getChatProof(proof.proofId, alice, 2))?.revision.content
      .title,
    "Revision 2",
  );
  assert.equal(await service.getChatProof(proof.proofId, alice, 99), null);
  assert.equal(await service.getChatProof(proof.proofId, bob), null);
  dbOperations.length = 0;
  const listed = await service.listChatProofs(alice);
  assert.deepEqual(listed, [current!.revision]);
  assert.ok(dbOperations[0]?.revisionFields?.includes("content"));
  assert.ok(!dbOperations[0]?.revisionFields?.includes("metadata"));
  assert.ok(!dbOperations[0]?.revisionFields?.includes("evidence"));
});
