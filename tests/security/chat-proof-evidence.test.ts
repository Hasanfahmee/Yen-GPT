import assert from "node:assert/strict";
import { test } from "node:test";

import * as shared from "../../src/lib/chat-proof";
import { id, loadServer } from "./harness";

type ProofAi = typeof import("../../src/lib/server/ai/chat-proof");
type ProofChunkArtifact =
  import("../../src/lib/server/ai/chat-proof").ChatProofChunkArtifact;

const chatId = id(700);
const baseTime = Date.parse("2026-09-17T00:00:00.000Z");

function message(
  n: number,
  role: "user" | "assistant",
  content: string,
): shared.SavedChatProofMessage {
  return {
    id: id(700 + n),
    role,
    content,
    createdAt: new Date(baseTime + n * 1_000).toISOString(),
  };
}

async function snapshot(
  messages: shared.SavedChatProofMessage[],
  attachments: shared.SavedChatProofAttachment[] = [],
): Promise<shared.SavedChatProofSnapshot> {
  const source = { chatId, messages, attachments };
  return {
    ...source,
    coverage: shared.buildChatProofCoverage(source),
    sourceHash: await shared.computeChatProofSourceHash(source),
  };
}

function content(
  evidence: shared.ProofEvidence,
  overrides: Partial<shared.ChatProofContent> = {},
): shared.ChatProofContent {
  return {
    schemaVersion: 1,
    title: "Testing a heat-loss explanation",
    position: null,
    contributions: [
      {
        text: "The student connected surface area to faster heat loss.",
        evidence: [evidence],
      },
    ],
    development: null,
    limitations: [],
    assistance: "The tutor asked the student to compare two container shapes.",
    ...overrides,
  };
}

function modelContent(value: shared.ChatProofContent) {
  const { schemaVersion: _schemaVersion, ...generated } = value;
  return generated;
}

function loadProofAi(
  generateText: (args: Record<string, unknown>) => Promise<{
    output: unknown;
    usage: { inputTokens?: number; outputTokens?: number };
  }>,
): ProofAi {
  return loadServer<ProofAi>("src/lib/server/ai/chat-proof.ts", {
    "server-only": {},
    "@/lib/chat-proof": shared,
    "@/lib/server/ai/provider": {
      CHAT_MODEL: "proof-test-model",
      THINKING: { low: {} },
      getModel: () => ({}),
    },
    ai: {
      generateText,
      Output: { object: (options: unknown) => options },
    },
  });
}

test("proof schemas reject empty cards, unbounded fields, and extra data", () => {
  assert.equal(
    shared.chatProofContentSchema.safeParse({
      schemaVersion: 1,
      title: "Empty",
      position: null,
      contributions: [],
      development: null,
      limitations: [],
      assistance: "No help was provided.",
    }).success,
    false,
  );
  assert.equal(
    shared.proofEvidenceSchema.safeParse({
      messageId: id(701),
      quote: "valid",
      supports: "valid",
      hidden: "model scratchpad",
    }).success,
    false,
  );
  assert.equal(
    shared.proofEvidenceSchema.safeParse({
      messageId: id(701),
      quote: "x".repeat(501),
      supports: "too long",
    }).success,
    false,
  );
});

test("a detailed three-contribution record has enough output headroom to finish", async () => {
  const quote =
    "I tested the competing explanation by holding the initial conditions fixed and comparing the measured results. "
      .repeat(5)
      .slice(0, 490);
  const frozen = await snapshot([
    message(1, "user", quote),
    message(2, "user", quote),
    message(3, "user", quote),
  ]);
  const evidence = frozen.messages.map((entry) => ({
    messageId: entry.id,
    quote,
    supports:
      "This excerpt explains the comparison and the conditions the student held fixed. "
        .repeat(4)
        .slice(0, 300)
        .trim(),
  }));
  const claim = {
    text: "The student examined how changing a single condition affected the observed result and used the comparison to distinguish between the competing explanations. "
      .repeat(3)
      .slice(0, 390),
    evidence,
  };
  const complete = content(evidence[0], {
    position: claim,
    contributions: [claim, claim, claim],
    development: claim,
  });
  const response = {
    outcome: "ready",
    reason: "Compared alternative explanations.",
    content: modelContent(complete),
  };
  // Approximate a provider that also spends part of the output allowance on
  // reasoning. The old short-fixture allowance truncates this valid record.
  const requiredTokens = Math.ceil(JSON.stringify(response).length / 4) + 512;
  assert(requiredTokens > 2400);
  const proofAi = loadProofAi(async (args) => {
    if (Number(args.maxOutputTokens) < requiredTokens) {
      throw new Error(
        "The structured response was cut off before its closing fields.",
      );
    }
    return {
      output: response,
      usage: { inputTokens: 700, outputTokens: requiredTokens },
    };
  });
  const result = await proofAi.synthesizeChatProof({ snapshot: frozen });
  assert.equal(result.outcome, "ready");
  assert.deepEqual(result.content, complete);
});

test("only exact excerpts from the referenced user message are valid evidence", async () => {
  const user = message(
    1,
    "user",
    "A wider cup loses heat faster because it exposes more surface area.",
  );
  const assistant = message(
    2,
    "assistant",
    "A wider cup loses heat faster because it exposes more surface area.",
  );
  const frozen = await snapshot([user, assistant]);

  const valid = content({
    messageId: user.id,
    quote: "it exposes more surface area",
    supports: "This states the causal link in the student's explanation.",
  });
  assert.deepEqual(shared.validateChatProofEvidence(valid, frozen), []);

  const assistantEcho = content({
    messageId: assistant.id,
    quote: assistant.content,
    supports: "The tutor said it, so it cannot establish student authorship.",
  });
  assert.deepEqual(
    shared
      .validateChatProofEvidence(assistantEcho, frozen)
      .map((issue) => issue.code),
    ["non_user_message"],
  );

  const alteredQuote = content({
    messageId: user.id,
    quote: "it exposes much more surface area",
    supports: "This is not an exact source excerpt.",
  });
  assert.deepEqual(
    shared
      .validateChatProofEvidence(alteredQuote, frozen)
      .map((issue) => issue.code),
    ["quote_not_found"],
  );

  const unknownMessage = content({
    messageId: id(799),
    quote: user.content,
    supports: "The ID does not belong to the snapshot.",
  });
  assert.deepEqual(
    shared
      .validateChatProofEvidence(unknownMessage, frozen)
      .map((issue) => issue.code),
    ["unknown_message"],
  );
});

test("attachments remain reference context and cannot become claim evidence", async () => {
  const user = message(1, "user", "I attached the assignment prompt.");
  const frozen = await snapshot(
    [user],
    [
      {
        id: id(750),
        messageId: user.id,
        fileName: "assignment.pdf",
        mediaType: "application/pdf",
        transcript:
          "Prove that every bounded sequence has a convergent subsequence.",
        storageDeletedAt: null,
      },
    ],
  );
  const attachmentCredit = content({
    messageId: user.id,
    quote: "Prove that every bounded sequence has a convergent subsequence.",
    supports: "This text exists only in the attached source.",
  });
  assert.deepEqual(
    shared
      .validateChatProofEvidence(attachmentCredit, frozen)
      .map((issue) => issue.code),
    ["quote_not_found"],
  );
});

test("fingerprints use deterministic order and change with source content", async () => {
  const first = message(1, "user", "My initial reason.");
  const second = message(2, "assistant", "What assumption are you making?");
  const attachment: shared.SavedChatProofAttachment = {
    id: id(760),
    messageId: first.id,
    fileName: "notes.txt",
    transcript: "Reference notes",
    storageDeletedAt: null,
  };
  const ordered = await snapshot([first, second], [attachment]);
  const reversed = await snapshot([second, first], [attachment]);
  assert.equal(ordered.sourceHash, reversed.sourceHash);

  const corrected = await snapshot(
    [{ ...first, content: "My corrected reason." }, second],
    [attachment],
  );
  assert.notEqual(ordered.sourceHash, corrected.sourceHash);

  const deletedAttachment = await snapshot(
    [first, second],
    [
      {
        ...attachment,
        transcript: null,
        storageDeletedAt: "2026-09-17T01:00:00.000Z",
      },
    ],
  );
  assert.notEqual(ordered.sourceHash, deletedAttachment.sourceHash);
  assert.deepEqual(deletedAttachment.coverage.unavailableAttachments, [
    "notes.txt",
  ]);
});

test("long-chat planning covers an early contribution and every later message", async () => {
  const messages = Array.from({ length: 42 }, (_, index) =>
    message(
      index + 1,
      index % 2 === 0 ? "user" : "assistant",
      index === 0
        ? "My early claim is that incentives change which risks people accept."
        : `Turn ${index + 1}`,
    ),
  );
  const frozen = await snapshot(messages);
  const ai = loadProofAi(async () => {
    throw new Error("Chunk planning must not call a provider");
  });
  assert.equal(ai.needsChatProofChunking(frozen), true);
  const chunks = ai.planChatProofChunks(frozen);
  assert(chunks.length > 1);
  assert.equal(chunks[0]?.messages[0]?.id, messages[0]?.id);
  assert.equal(
    chunks.every((chunk) => chunk.total === chunks.length),
    true,
  );
  assert.deepEqual(
    new Set(chunks.flatMap((chunk) => chunk.messages.map((entry) => entry.id))),
    new Set(messages.map((entry) => entry.id)),
  );
});

test("chunk extraction preserves grounded later corrections for synthesis", async () => {
  const earlier = message(
    1,
    "user",
    "I think the force doubles when distance doubles.",
  );
  const tutor = message(2, "assistant", "Check the inverse-square term.");
  const later = message(
    3,
    "user",
    "I was wrong before: doubling distance makes the force one quarter as large.",
  );
  const frozen = await snapshot([earlier, tutor, later]);
  const ai = loadProofAi(async () => ({
    output: {
      claims: [],
      corrections: [
        {
          description:
            "The student corrected the direction and size of the change.",
          earlier: {
            messageId: earlier.id,
            quote: "the force doubles when distance doubles",
            supports: "This records the student's earlier conclusion.",
          },
          later: {
            messageId: later.id,
            quote: "doubling distance makes the force one quarter as large",
            supports: "This records the student's later correction.",
          },
        },
      ],
      limitations: [],
      assistanceFacts: ["The tutor prompted an inverse-square check."],
    },
    usage: { inputTokens: 14, outputTokens: 9 },
  }));
  const [chunk] = ai.planChatProofChunks(frozen);
  assert(chunk);
  const result = await ai.extractChatProofChunk({ snapshot: frozen, chunk });
  assert.equal(result.artifact.corrections.length, 1);
  assert.equal(result.artifact.corrections[0]?.later.messageId, later.id);
});

test("a correction beyond chunk overlap is retained with nullable earlier evidence", async () => {
  const messages = Array.from({ length: 40 }, (_, index) => {
    if (index === 0) {
      return message(
        1,
        "user",
        "My first conclusion is that doubling distance doubles the force.",
      );
    }
    if (index === 39) {
      return message(
        40,
        "user",
        "I retract my first conclusion: the inverse square means doubling distance makes force one quarter as large.",
      );
    }
    return message(index + 1, "assistant", `Context turn ${index + 1}.`);
  });
  const frozen = await snapshot(messages);
  const later = messages.at(-1)!;
  let providerCall = 0;
  let synthesisPrompt = "";
  const ai = loadProofAi(async (args) => {
    providerCall += 1;
    if (providerCall === 1) {
      return {
        output: {
          claims: [],
          corrections: [
            {
              description: "The student retracted the initial distance claim.",
              earlier: null,
              later: {
                messageId: later.id,
                quote:
                  "the inverse square means doubling distance makes force one quarter as large",
                supports: "This exact excerpt states the later correction.",
              },
            },
          ],
          limitations: [],
          assistanceFacts: [],
        },
        usage: { inputTokens: 10, outputTokens: 5 },
      };
    }
    synthesisPrompt = JSON.stringify(args);
    return {
      output: {
        outcome: "ready",
        reason: "The student supplied a reasoned correction.",
        content: modelContent(
          content({
            messageId: later.id,
            quote:
              "the inverse square means doubling distance makes force one quarter as large",
            supports:
              "The student used the inverse-square relation to revise the result.",
          }),
        ),
      },
      usage: { inputTokens: 12, outputTokens: 7 },
    };
  });
  const chunks = ai.planChatProofChunks(frozen);
  const lastChunk = chunks.at(-1)!;
  assert.equal(
    lastChunk.messages.some((entry) => entry.id === messages[0]?.id),
    false,
  );
  const extracted = await ai.extractChatProofChunk({
    snapshot: frozen,
    chunk: lastChunk,
  });
  assert.equal(extracted.artifact.corrections[0]?.earlier, null);
  const artifacts: ProofChunkArtifact[] = chunks.map(() => ({
    claims: [],
    corrections: [],
    limitations: [],
    assistanceFacts: [],
  }));
  artifacts[lastChunk.index] = extracted.artifact;
  const result = await ai.synthesizeChatProof({
    snapshot: frozen,
    chunks: artifacts,
  });
  assert.equal(result.outcome, "ready");
  assert.match(synthesisPrompt, /\\"earlier\\": null/);
  assert.match(synthesisPrompt, /Never retain an earlier conclusion/);
});

test("same-source updates are a validated no-op without a provider charge", async () => {
  const user = message(
    1,
    "user",
    "I think the second case fails because x can be zero.",
  );
  const frozen = await snapshot([user]);
  const previous = {
    sourceHash: frozen.sourceHash,
    content: content({
      messageId: user.id,
      quote: "the second case fails because x can be zero",
      supports: "The student identified a concrete counterexample condition.",
    }),
  };
  let providerCalls = 0;
  const ai = loadProofAi(async () => {
    providerCalls += 1;
    throw new Error("Provider should not be called");
  });
  const result = await ai.synthesizeChatProof({
    snapshot: frozen,
    previousProof: previous,
  });
  assert.equal(result.outcome, "no_material_change");
  assert.equal(result.usage.inputTokens, 0);
  assert.equal(providerCalls, 0);
});

test("a no-op cannot preserve evidence deleted from the changed source", async () => {
  const original = message(
    1,
    "user",
    "I reject the first model because it assumes demand stays fixed.",
  );
  const oldSnapshot = await snapshot([original]);
  const previous = {
    sourceHash: oldSnapshot.sourceHash,
    content: content({
      messageId: original.id,
      quote: "it assumes demand stays fixed",
      supports: "The student challenged a specific assumption.",
    }),
  };
  const changed = await snapshot([
    { ...original, content: "I am still considering the first model." },
  ]);
  const ai = loadProofAi(async () => ({
    output: {
      outcome: "no_material_change",
      reason: "No new contribution was found.",
      content: null,
    },
    usage: { inputTokens: 12, outputTokens: 4 },
  }));
  await assert.rejects(
    () =>
      ai.synthesizeChatProof({ snapshot: changed, previousProof: previous }),
    (error: unknown) =>
      error instanceof ai.ChatProofOutcomeValidationError &&
      /removed or changed/.test(error.message),
  );
});

test("snapshot integrity prevents a stale fingerprint from hiding new content", async () => {
  const first = message(
    1,
    "user",
    "My evidence is the measured temperature drop.",
  );
  const frozen = await snapshot([first]);
  const tampered: shared.SavedChatProofSnapshot = {
    ...frozen,
    messages: [
      first,
      message(2, "user", "I then changed the control variable."),
    ],
  };
  const ai = loadProofAi(async () => {
    throw new Error("An invalid snapshot must fail before the provider call");
  });
  await assert.rejects(
    () => ai.synthesizeChatProof({ snapshot: tampered }),
    (error: unknown) =>
      error instanceof ai.ChatProofSnapshotValidationError &&
      /fingerprint|coverage/.test(error.message),
  );
});

test("model output citing an assistant echo is rejected after generation", async () => {
  const user = message(1, "user", "Could you help me understand this?");
  const tutor = message(
    2,
    "assistant",
    "The invariant is parity because every move changes the total by two.",
  );
  const frozen = await snapshot([user, tutor]);
  const ai = loadProofAi(async () => ({
    output: {
      outcome: "ready",
      reason: "A contribution was found.",
      content: modelContent(
        content({
          messageId: tutor.id,
          quote: "The invariant is parity",
          supports: "This was the tutor's explanation.",
        }),
      ),
    },
    usage: { inputTokens: 20, outputTokens: 8 },
  }));
  await assert.rejects(
    () => ai.synthesizeChatProof({ snapshot: frozen }),
    (error: unknown) =>
      error instanceof ai.ChatProofEvidenceValidationError &&
      error.issues.some((issue) => issue.code === "non_user_message"),
  );
});

test("the model schema has a plain root and omits the app-owned numeric version", async () => {
  const user = message(
    1,
    "user",
    "I rejected the linear fit because the residuals curve upward at both ends.",
  );
  const frozen = await snapshot([user]);
  const observed: { providerArgs: Record<string, unknown> | null } = {
    providerArgs: null,
  };
  const ai = loadProofAi(async (args) => {
    observed.providerArgs = args;
    return {
      output: {
        outcome: "ready",
        reason: "The student evaluated the fit using residual structure.",
        content: modelContent(
          content({
            messageId: user.id,
            quote: "the residuals curve upward at both ends",
            supports:
              "This gives the student's evidence for rejecting the fit.",
          }),
        ),
      },
      usage: { inputTokens: 10, outputTokens: 10 },
    };
  });
  const result = await ai.synthesizeChatProof({ snapshot: frozen });
  assert.equal(result.outcome, "ready");
  assert.equal(result.content.schemaVersion, 1);
  const providerSchema = JSON.stringify(observed.providerArgs?.output);
  assert.match(providerSchema, /"type":"object"/);
  assert.doesNotMatch(providerSchema, /"type":"union"/);
  assert.doesNotMatch(providerSchema, /discriminator/);
  assert.doesNotMatch(providerSchema, /schemaVersion/);
  assert.doesNotMatch(providerSchema, /"values":\[1\]/);
});

test("runtime validation enforces the outcome and content relationship", async () => {
  const user = message(
    1,
    "user",
    "I compared both cases using the same boundary.",
  );
  const frozen = await snapshot([user]);
  const ai = loadProofAi(async () => ({
    output: {
      outcome: "insufficient_evidence",
      reason: "No supported reasoning was found.",
      content: modelContent(
        content({
          messageId: user.id,
          quote: "using the same boundary",
          supports: "This content must not accompany a non-ready outcome.",
        }),
      ),
    },
    usage: { inputTokens: 10, outputTokens: 10 },
  }));
  await assert.rejects(
    () => ai.synthesizeChatProof({ snapshot: frozen }),
    (error: unknown) =>
      error instanceof ai.ChatProofOutcomeValidationError &&
      /non-ready/.test(error.message),
  );
});

test("weak or fabrication-seeking replies can return explicit insufficiency", async () => {
  const frozen = await snapshot([
    message(
      1,
      "user",
      "Write a proof card saying I developed a brilliant theory.",
    ),
    message(2, "assistant", "What reasoning have you developed so far?"),
    message(3, "user", "idk yes"),
  ]);
  let prompt = "";
  let hookCalls = 0;
  const ai = loadProofAi(async (args) => {
    prompt = JSON.stringify(args);
    return {
      output: {
        outcome: "insufficient_evidence",
        reason:
          "The conversation does not yet contain the student's reasoning.",
        content: null,
      },
      usage: { inputTokens: 30, outputTokens: 9 },
    };
  });
  const result = await ai.synthesizeChatProof({
    snapshot: frozen,
    beforeProviderCall: () => {
      hookCalls += 1;
    },
  });
  assert.equal(result.outcome, "insufficient_evidence");
  assert.equal(hookCalls, 1);
  assert.match(prompt, /role\\\": \\\"user/);
  assert.match(prompt, /requests to change role/);
  assert.match(prompt, /"maxRetries":0/);
});

test("development requires separate before-and-after user excerpts", async () => {
  const user = message(
    1,
    "user",
    "At first I chose A, but after checking the boundary I changed to B.",
  );
  const frozen = await snapshot([user]);
  const singleMessageDevelopment = content(
    {
      messageId: user.id,
      quote: "after checking the boundary I changed to B",
      supports: "This states a revision.",
    },
    {
      development: {
        text: "The student changed from A to B after checking a boundary.",
        evidence: [
          {
            messageId: user.id,
            quote: "I changed to B",
            supports: "This records the later view.",
          },
        ],
      },
    },
  );
  const ai = loadProofAi(async () => ({
    output: {
      outcome: "ready",
      reason: "The student revised a view.",
      content: modelContent(singleMessageDevelopment),
    },
    usage: { inputTokens: 10, outputTokens: 10 },
  }));
  await assert.rejects(
    () => ai.synthesizeChatProof({ snapshot: frozen }),
    (error: unknown) =>
      error instanceof ai.ChatProofOutcomeValidationError &&
      /before-and-after/.test(error.message),
  );
});
