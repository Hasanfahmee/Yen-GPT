import assert from "node:assert/strict";
import { test } from "node:test";
import type { NextRequest } from "next/server";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/lib/db/schema";
import * as historyShared from "../../src/lib/chat-history";
const PAGE_SIZE = historyShared.CHAT_HISTORY_PAGE_SIZE;
import {
  alice,
  aliceChat,
  bob,
  bobChat,
  bobMessage,
  fixture,
  id,
  loadServer,
} from "./harness";

test("chat display pages preserve microsecond keysets, complete ranges and scoped attachment metadata", async (t) => {
  const ctx = await fixture();
  t.after(() => ctx.pg.close());
  const queries: string[] = [];
  const db = drizzle(ctx.pg, {
    schema,
    logger: {
      logQuery(query) {
        queries.push(query);
      },
    },
  });
  const mocks = {
    ...ctx.mocks,
    "@/lib/db": { db, schema },
    "@/lib/chat-history": historyShared,
  };
  const history = loadServer<
    typeof import("../../src/lib/server/chat-history")
  >("src/lib/server/chat-history.ts", mocks);
  await ctx.pg.query("delete from chat_messages where chat_id=$1", [aliceChat]);
  assert.deepEqual(await history.getChatHistory(aliceChat, alice), {
    messages: [],
    history: { hasOlder: false, olderCursor: null, startCursor: null },
  });
  const ids = Array.from({ length: 123 }, (_, i) => id(1000 + i));
  await ctx.pg.query(
    `insert into chat_messages(id,chat_id,role,content,created_at)
    select (e->>'id')::uuid,$1,'user',e->>'content', (e->>'at')::timestamptz
    from jsonb_array_elements($2::jsonb) e`,
    [
      aliceChat,
      JSON.stringify(
        ids.map((messageId, i) => ({
          id: messageId,
          content: `Message ${i}`,
          at: `2026-09-26T00:00:00.${String(Math.floor(i / 2)).padStart(6, "0")}Z`,
        })),
      ),
    ],
  );
  for (const [attachmentId, owner, messageId] of [
    [id(2000), alice, ids[110]],
    [id(2001), bob, ids[111]],
    [id(2002), alice, ids[0]],
  ] as const) {
    await ctx.pg.query(
      `insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes,transcript)
      values($1,$2,$3,$4,$5,'application/pdf','notes.pdf',123,$6)`,
      [
        attachmentId,
        aliceChat,
        messageId,
        owner,
        `${owner}/${aliceChat}/${attachmentId}.pdf`,
        "private transcript".repeat(1000),
      ],
    );
  }
  await ctx.pg.query(
    "update chats set updated_at='2026-09-26T01:02:03.123456Z' where id=$1",
    [aliceChat],
  );
  const latest = await history.getChatHistory(aliceChat, alice);
  assert(latest);
  assert.equal(latest.history.revision, "2026-09-26T01:02:03.123456Z");
  assert.deepEqual(
    latest.messages.map((m) => m.id),
    ids.slice(-PAGE_SIZE),
  );
  assert.equal(latest.history.hasOlder, true);
  assert.equal(latest.history.olderCursor, latest.history.startCursor);
  assert.equal(
    history.decodeChatHistoryCursor(latest.history.startCursor!)?.at,
    `2026-09-26T00:00:00.${String(Math.floor((ids.length - PAGE_SIZE) / 2)).padStart(6, "0")}Z`,
  );
  assert.deepEqual(
    latest.messages.find((m) => m.id === ids[110])?.attachments,
    [{ id: id(2000), fileName: "notes.pdf", mediaType: "application/pdf" }],
  );
  assert.equal(
    latest.messages.find((m) => m.id === ids[111])?.attachments,
    undefined,
  );
  const attachmentSql = queries.find((q) =>
    q.includes('from "chat_attachments"'),
  )!;
  assert(!attachmentSql.includes('"transcript"'));
  assert(!JSON.stringify(latest).includes("private transcript"));
  const pages = [latest];
  while (pages[0].history.olderCursor) {
    const older = await history.getChatHistory(aliceChat, alice, {
      before: pages[0].history.olderCursor!,
    });
    assert(older);
    assert.equal(older.history.revision, latest.history.revision);
    pages.unshift(older);
  }
  const first = pages[0];
  assert.equal(first.messages.length, ids.length % PAGE_SIZE);
  assert.equal(first.history.hasOlder, false);
  assert.equal(first.history.olderCursor, null);
  assert(first.history.startCursor);
  assert.deepEqual(
    pages.flatMap((page) => page.messages.map((m) => m.id)),
    ids,
  );
  const exhausted = await history.getChatHistory(aliceChat, alice, {
    before: first.history.startCursor,
  });
  assert.deepEqual(exhausted, {
    messages: [],
    history: { hasOlder: false, olderCursor: null, startCursor: null },
  });
  const target = await history.getChatHistory(aliceChat, alice, {
    target: ids[10],
  });
  assert.deepEqual(
    target?.messages.map((m) => m.id),
    ids.slice(10),
  );
  assert.equal(target?.history.hasOlder, true);
  assert.equal(target?.history.revision, latest.history.revision);
  assert.equal(
    await history.getChatHistory(aliceChat, alice, { target: bobMessage }),
    null,
  );
  assert.equal(
    await history.getChatHistory(aliceChat, alice, { target: id(9000) }),
    null,
  );
  assert.deepEqual(
    (await history.getChatHistory(aliceChat, bob))?.messages,
    [],
  );
  await ctx.pg.query("delete from chat_messages where id=$1", [
    ids[ids.length - PAGE_SIZE],
  ]);
  await ctx.pg.query(
    "update chats set updated_at='2026-09-26T01:02:03.123457Z' where id=$1",
    [aliceChat],
  );
  const reconciled = await history.getChatHistory(aliceChat, alice, {
    from: latest.history.startCursor!,
  });
  assert.deepEqual(
    reconciled?.messages.map((m) => m.id),
    ids.slice(ids.length - PAGE_SIZE + 1),
  );
  assert.equal(reconciled?.history.revision, "2026-09-26T01:02:03.123457Z");
  const beforeDeleted = await history.getChatHistory(aliceChat, alice, {
    before: latest.history.startCursor!,
  });
  assert.deepEqual(
    beforeDeleted?.messages.map((m) => m.id),
    ids.slice(ids.length - PAGE_SIZE * 2, ids.length - PAGE_SIZE),
  );

  const lastPage = await history.getChatHistory(aliceChat, alice, {
    target: ids[122],
  });
  assert(lastPage?.history.startCursor);
  await ctx.pg.query("delete from chat_messages where id=$1", [ids[122]]);
  const recovered = await history.getChatHistory(aliceChat, alice, {
    from: lastPage.history.startCursor,
  });
  assert.equal(recovered?.messages.length, PAGE_SIZE);
  assert.equal(recovered?.messages.at(-1)?.id, ids[121]);

  queries.length = 0;
  assert.equal(
    await history.getChatHistoryRevision(aliceChat, alice),
    "2026-09-26T01:02:03.123457Z",
  );
  assert.equal(queries.length, 1);
  assert(!queries[0].includes("chat_messages"));
  assert(!queries[0].includes("chat_attachments"));
  assert.equal(await history.getChatHistoryRevision(aliceChat, bob), null);

  let signedIn = true;
  const chats = loadServer<typeof import("../../src/lib/server/chats")>(
    "src/lib/server/chats.ts",
    mocks,
  );
  const apiError = (status: number, code: string) =>
    Response.json({ error: code }, { status });
  const guard = loadServer<typeof import("../../src/lib/server/chat-guard")>(
    "src/lib/server/chat-guard.ts",
    {
      ...mocks,
      "@/lib/auth": {
        getCurrentUser: async () => (signedIn ? { id: alice } : null),
      },
      "@/lib/server/chats": chats,
      "@/lib/server/api-error": { apiError },
    },
  );
  const route = loadServer<typeof import("../../src/app/api/chat/[id]/route")>(
    "src/app/api/chat/[id]/route.ts",
    {
      ...mocks,
      "@/lib/server/chat-history": history,
      "@/lib/server/chats": chats,
      "@/lib/server/attachments": { listAttachmentsForChat: async () => [] },
      "@/lib/server/chat-guard": guard,
      "@/lib/server/api-error": { apiError },
    },
  );
  const get = (query: string, chatId = aliceChat) =>
    route.GET(
      new Request(`http://test/api/chat/${chatId}${query}`) as NextRequest,
      { params: Promise.resolve({ id: chatId }) },
    );
  assert.equal(
    (await (await get("?view=messages")).json()).messages.length,
    PAGE_SIZE,
  );
  assert.equal(
    (await (await get("")).json()).messages.length,
    121,
    "default GET stays full-history",
  );
  assert.deepEqual(
    Object.keys(await (await get("?view=metadata")).json()).sort(),
    ["id", "title"],
  );
  const revisionResponse = await get("?view=revision");
  assert.deepEqual(await revisionResponse.json(), {
    id: aliceChat,
    revision: "2026-09-26T01:02:03.123457Z",
  });
  assert.equal(
    revisionResponse.headers.get("Cache-Control"),
    "private, no-store",
  );
  assert.equal((await get("?view=revision", bobChat)).status, 404);
  for (const suffix of [
    "before=garbage",
    "from=",
    "target=bad",
    `before=${latest.history.startCursor}&from=${latest.history.startCursor}`,
    `target=${ids[10]}&target=${ids[11]}`,
  ])
    assert.equal((await get(`?view=messages&${suffix}`)).status, 400, suffix);
  assert.equal((await get(`?view=messages&target=${bobMessage}`)).status, 404);
  assert.equal((await get("?view=messages", bobChat)).status, 404);
  signedIn = false;
  assert.equal((await get("?view=revision")).status, 401);
  assert.equal((await get("?view=messages")).status, 401);
  assert.equal(
    history.decodeChatHistoryCursor(
      Buffer.from(
        JSON.stringify({ at: "2026-02-30T00:00:00.000001Z", id: ids[0] }),
      ).toString("base64url"),
    ),
    null,
  );
});

test("successful regeneration deletion and rollback advance the conversation revision atomically", async (t) => {
  const ctx = await fixture();
  t.after(() => ctx.pg.close());
  const chats = loadServer<typeof import("../../src/lib/server/chats")>(
    "src/lib/server/chats.ts",
    ctx.mocks,
  );
  const revision = async () =>
    (
      await ctx.pg.query<{ revision: string }>(
        "select updated_at::text as revision from chats where id=$1",
        [aliceChat],
      )
    ).rows[0].revision;
  await ctx.pg.query(
    "update chats set updated_at='2099-01-01T00:00:00.123456Z' where id=$1",
    [aliceChat],
  );
  const before = await revision();
  assert.equal(
    await chats.deleteLastAssistantMessage(aliceChat, id(8999)),
    false,
  );
  assert.equal(
    await revision(),
    before,
    "failed regeneration leaves revision unchanged",
  );
  const assistant = id(8000);
  await ctx.pg.query(
    "insert into chat_messages(id,chat_id,role,content,created_at) values($1,$2,'assistant','reply','2099-01-01')",
    [assistant, aliceChat],
  );
  assert.equal(
    await chats.deleteLastAssistantMessage(aliceChat, assistant),
    true,
  );
  const deletedRevision = await revision();
  assert.notEqual(
    deletedRevision,
    before,
    "even a future-dated revision advances",
  );
  assert.equal(
    await chats.deleteLastAssistantMessage(aliceChat, assistant),
    false,
  );
  assert.equal(await revision(), deletedRevision);
  assert.equal(
    (await chats.rollbackLastUserMessage(aliceChat))?.deletedMessages,
    1,
  );
  const rollbackRevision = await revision();
  assert.notEqual(rollbackRevision, deletedRevision);
  assert.equal(await chats.rollbackLastUserMessage(aliceChat), null);
  assert.equal(
    await revision(),
    rollbackRevision,
    "empty rollback leaves revision unchanged",
  );
  await chats.appendMessage(aliceChat, "user", "New content");
  const appendedRevision = await revision();
  assert.notEqual(appendedRevision, rollbackRevision);
  assert(
    appendedRevision > rollbackRevision,
    "append never moves a future revision backwards",
  );
  await chats.setChatTitleIfDefault(aliceChat, "Generated title");
  const titledRevision = await revision();
  assert(titledRevision > appendedRevision);
  await chats.setChatTitleIfDefault(aliceChat, "Should not overwrite");
  assert.equal(await revision(), titledRevision);
  assert.equal(await chats.renameChat(aliceChat, bob, "Foreign rename"), false);
  assert.equal(await revision(), titledRevision);
  assert.equal(await chats.renameChat(aliceChat, alice, "Renamed"), true);
  assert((await revision()) > titledRevision);
});
