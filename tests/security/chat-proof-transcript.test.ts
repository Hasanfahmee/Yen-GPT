import assert from "node:assert/strict";
import { test } from "node:test";
import type { NextRequest } from "next/server";

import { alice, aliceChat, bobChat, id, loadServer } from "./harness";

type Route = typeof import("../../src/app/api/chat/[id]/route");

test("proof transcript reconciliation returns stable owned message IDs without private storage metadata", async () => {
  let reads = 0;
  const messageId = id(800);
  const createdAt = new Date("2026-09-20T10:00:00Z");
  const route = loadServer<Route>("src/app/api/chat/[id]/route.ts", {
    "@/lib/server/chat-history": {},
    "@/lib/server/chat-guard": {
      guardChat: async (chatId: string) =>
        chatId === aliceChat
          ? {
              ok: true,
              user: { id: alice },
              chat: { id: aliceChat, title: "Saved conversation" },
            }
          : {
              ok: false,
              response: Response.json(
                { error: { code: "not_found" } },
                { status: 404 },
              ),
            },
    },
    "@/lib/server/chats": {
      getChatMessages: async (chatId: string) => {
        assert.equal(chatId, aliceChat);
        reads++;
        return [
          {
            id: messageId,
            role: "user",
            content: "My reasoning",
            createdAt,
            sources: [],
          },
        ];
      },
      deleteChat: async () => {},
      renameChat: async () => {},
    },
    "@/lib/server/attachments": {
      listAttachmentsForChat: async (chatId: string) => {
        assert.equal(chatId, aliceChat);
        reads++;
        return [
          {
            id: id(801),
            messageId,
            fileName: "Notes.pdf",
            mediaType: "application/pdf",
            storagePath: "private/path",
            transcript: "Private internal transcript",
          },
          {
            id: id(802),
            messageId: null,
            fileName: "Unsent.pdf",
            mediaType: "application/pdf",
          },
        ];
      },
    },
    "@/lib/server/api-error": { apiError: () => Response.json({}) },
  });
  const response = await route.GET(
    new Request("http://localhost/api/chat/owned") as NextRequest,
    { params: Promise.resolve({ id: aliceChat }) },
  );
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual((await response.json()).messages, [
    {
      id: messageId,
      role: "user",
      content: "My reasoning",
      createdAt: createdAt.toISOString(),
      attachments: [
        { id: id(801), fileName: "Notes.pdf", mediaType: "application/pdf" },
      ],
    },
  ]);
  assert.equal(reads, 2);

  const metadata = await route.GET(
    new Request("http://localhost/api/chat/owned?view=metadata") as NextRequest,
    { params: Promise.resolve({ id: aliceChat }) },
  );
  assert.deepEqual(await metadata.json(), {
    id: aliceChat,
    title: "Saved conversation",
  });
  assert.equal(reads, 2, "metadata polling must not load the transcript");

  const denied = await route.GET(
    new Request("http://localhost/api/chat/foreign") as NextRequest,
    { params: Promise.resolve({ id: bobChat }) },
  );
  assert.equal(denied.status, 404);
  assert.equal(
    reads,
    2,
    "foreign chat requests must not read messages or attachments",
  );
});
