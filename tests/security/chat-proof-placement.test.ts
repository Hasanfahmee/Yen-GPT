import assert from "node:assert/strict";
import { test } from "node:test";

import { chatProofInsertionIndex } from "../../src/lib/chat-proof-placement";

const first = { id: "first", createdAt: "2026-09-18T00:00:00.000Z" };
const covered = { id: "covered", createdAt: "2026-09-18T00:01:00.000Z" };
const later = { id: "later", createdAt: "2026-09-18T00:02:00.000Z" };
const proof = {
  sourceLastMessageId: covered.id,
  coverage: {
    messageCount: 2,
    userMessageCount: 1,
    firstMessageAt: first.createdAt,
    lastMessageAt: covered.createdAt,
    attachmentCount: 0,
    unavailableAttachments: [],
  },
};

test("new conversation turns appear after the saved proof instead of pushing it down", () => {
  assert.equal(chatProofInsertionIndex([first, covered], proof), 2);
  assert.equal(chatProofInsertionIndex([first, covered, later], proof), 2);
  assert.equal(chatProofInsertionIndex([first, covered, later, {}], proof), 2);
});

test("the source message ID anchors a proof even when a later turn has the same timestamp", () => {
  assert.equal(
    chatProofInsertionIndex(
      [first, covered, { id: "new", createdAt: covered.createdAt }],
      proof,
    ),
    2,
  );
});

test("removing the original anchor leaves the proof before replacement messages", () => {
  assert.equal(chatProofInsertionIndex([first, later], proof), 1);
  assert.equal(chatProofInsertionIndex([later], proof), 0);
  assert.equal(chatProofInsertionIndex([], proof), 0);
});

test("legacy proof metadata stays anchored after reload and moves only when updated", () => {
  assert.equal(
    chatProofInsertionIndex([first, covered, later], {
      coverage: proof.coverage,
    }),
    2,
  );
  assert.equal(
    chatProofInsertionIndex([{}, {}, {}], { coverage: proof.coverage }),
    2,
  );
  assert.equal(
    chatProofInsertionIndex([first, covered, later], {
      sourceLastMessageId: later.id,
      coverage: {
        ...proof.coverage,
        messageCount: 3,
        lastMessageAt: later.createdAt,
      },
    }),
    3,
  );
});

test("partial history does not place an older proof at the start of the visible window", () => {
  assert.equal(chatProofInsertionIndex([later], proof, { hasOlder: true }), -1);
  assert.equal(
    chatProofInsertionIndex(
      [{ id: "same-time-later", createdAt: covered.createdAt }, later],
      proof,
      { hasOlder: true },
    ),
    -1,
  );
  assert.equal(
    chatProofInsertionIndex([covered, later], proof, { hasOlder: true }),
    1,
  );
  assert.equal(
    chatProofInsertionIndex([first, later], proof, { hasOlder: true }),
    1,
  );
  assert.equal(chatProofInsertionIndex([later], proof, { hasOlder: false }), 0);
});
