import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activateChatHistoryUser,
  readChatHistoryCache,
  writeChatHistoryCache,
  type ChatHistoryCacheEntry,
} from "../../src/components/chat/chat-history-cache";

function entry(count = 20): ChatHistoryCacheEntry {
  return {
    messages: Array.from({ length: count }, (_, index) => ({
      id: `saved-${index}`,
      createdAt: "2026-09-26T12:00:00.000Z",
      role: "user" as const,
      content: `Saved reasoning ${index}`,
    })),
    history: {
      hasOlder: true,
      startCursor: "first-saved-message",
      olderCursor: "first-saved-message",
      revision: "2026-09-26T12:00:00.000001Z",
    },
    anchor: { messageId: "saved-4", offset: -12 },
    scrollTop: 320,
    pinned: false,
  };
}

test("history cache keeps saved snapshots and reading position without retaining optimistic messages or sharing accounts", () => {
  activateChatHistoryUser("alice-cache");
  const value = entry();
  value.messages.push({ role: "assistant", content: "Still streaming" });
  value.messages.push({
    id: "new-user",
    role: "user",
    content: "Not reconciled",
  });
  writeChatHistoryCache("alice-cache", "chat-a", value, 100);
  value.messages[0].content = "Changed after caching";
  const saved = readChatHistoryCache("alice-cache", "chat-a", 200)!;
  assert.equal(saved.messages.length, 20);
  assert.equal(saved.messages[0].content, "Saved reasoning 0");
  assert.deepEqual(saved.anchor, { messageId: "saved-4", offset: -12 });
  assert.equal(saved.scrollTop, 320);
  assert.equal(saved.history.revision, value.history.revision);
  assert.equal(readChatHistoryCache("bob-cache", "chat-a", 200), null);
  writeChatHistoryCache("alice-cache", "chat-a", value, 201);
  assert.equal(
    readChatHistoryCache("bob-cache", "chat-a", 202),
    null,
    "a late unmount from the former account cannot repopulate the cache",
  );
  assert.equal(readChatHistoryCache("alice-cache", "chat-a", 200), null);
});

test("history cache expires after thirty minutes and evicts least recently visited whole chats", () => {
  activateChatHistoryUser("expiry-cache");
  writeChatHistoryCache("expiry-cache", "old", entry(), 100);
  assert.ok(
    readChatHistoryCache("expiry-cache", "old", 100 + 30 * 60 * 1000 - 1),
  );
  assert.equal(
    readChatHistoryCache("expiry-cache", "old", 100 + 30 * 60 * 1000),
    null,
  );

  for (let index = 1; index <= 5; index++)
    writeChatHistoryCache("expiry-cache", `chat-${index}`, entry(), 1000);
  assert.ok(readChatHistoryCache("expiry-cache", "chat-1", 1100));
  writeChatHistoryCache("expiry-cache", "chat-6", entry(), 1200);
  assert.equal(readChatHistoryCache("expiry-cache", "chat-2", 1300), null);
  assert.equal(
    readChatHistoryCache("expiry-cache", "chat-1", 1300)?.messages.length,
    20,
  );
  assert.equal(
    readChatHistoryCache("expiry-cache", "chat-6", 1300)?.messages.length,
    20,
  );
});

test("history cache enforces aggregate message and size budgets without keeping partial windows", () => {
  activateChatHistoryUser("limits-cache");
  writeChatHistoryCache("limits-cache", "first", entry(1001), 100);
  writeChatHistoryCache("limits-cache", "second", entry(1001), 200);
  assert.equal(readChatHistoryCache("limits-cache", "first", 300), null);
  assert.equal(
    readChatHistoryCache("limits-cache", "second", 300)?.messages.length,
    1001,
  );

  const huge = entry(1);
  huge.messages[0].content = "x".repeat(3 * 1024 * 1024);
  writeChatHistoryCache("limits-cache", "oversized", huge, 400);
  assert.equal(readChatHistoryCache("limits-cache", "oversized", 500), null);
  assert.ok(readChatHistoryCache("limits-cache", "second", 500));
});
