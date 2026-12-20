import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alice,
  aliceChat,
  bob,
  id,
  fixture,
  loadServer,
  migration,
  source,
} from "./harness";

type Ledger = typeof import("../../src/lib/server/chat-upload-ledger");
type Attachments = typeof import("../../src/lib/server/attachments");
type Chats = typeof import("../../src/lib/server/chats");

async function setup() {
  const f = await fixture();
  // Apply the real migration to the prerequisites rather than reimplementing
  // its receipt backfill, privilege changes, and cascading-delete triggers.
  await f.pg.exec(`drop table chat_upload_events;
    alter table chat_attachments drop column transcribe_claimed_at;
    create table course_materials (id uuid primary key, size_bytes integer not null default 0);`);
  await f.pg.exec(migration("0018_upload_accounting"));
  const stored = new Set<string>();
  let removalFails = false;
  const removed: string[] = [];
  const storage = {
    upload: async (path: string) => {
      stored.add(path);
      return { error: null };
    },
    remove: async (paths: string[]) => {
      if (removalFails) return { error: { name: "StorageError" } };
      for (const path of paths) {
        stored.delete(path);
        removed.push(path);
      }
      return { error: null };
    },
  };
  f.mocks["@/lib/supabase/admin"] = {
    getAdminClient: () => ({ storage: { from: () => storage } }),
  };
  const ledger = loadServer<Ledger>(
    "src/lib/server/chat-upload-ledger.ts",
    f.mocks,
  );
  f.mocks["@/lib/server/chat-upload-ledger"] = ledger;
  const attachments = loadServer<Attachments>(
    "src/lib/server/attachments.ts",
    f.mocks,
  );
  return {
    ...f,
    ledger,
    attachments,
    storage,
    stored,
    removed,
    failRemoval: (fail: boolean) => {
      removalFails = fail;
    },
  };
}

test("chat upload quota survives direct chat deletion and stored files have a durable retry queue", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  const receipt = await f.ledger.reserveChatUpload({
    userId: alice,
    chatId: aliceChat,
    sizeBytes: 8,
    extension: "png",
    maxFiles: 1,
    maxBytes: 100,
  });
  f.stored.add(receipt.storagePath);
  await f.ledger.completeChatUpload(receipt, {
    mediaType: "image/png",
    fileName: "file.png",
  });
  await f.pg.exec("set role authenticated");
  await f.pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
    alice,
  ]);
  await f.pg.query("delete from chats where id=$1", [aliceChat]);
  await f.pg.exec("reset role");
  assert.deepEqual(await f.ledger.chatUploadUsageToday(alice), {
    files: 1,
    bytes: 8,
  });
  assert.equal(
    (await f.pg.query("select * from chat_attachments")).rows.length,
    0,
  );
  f.failRemoval(true);
  await assert.rejects(
    f.ledger.drainChatUploadCleanup(),
    /chat_storage_cleanup_failed/,
  );
  assert.equal(f.stored.size, 1);
  f.failRemoval(false);
  assert.equal(await f.ledger.drainChatUploadCleanup(), 1);
  assert.equal(f.stored.size, 0);
  const chat = id(80);
  await f.pg.query("insert into chats(id,user_id) values($1,$2)", [
    chat,
    alice,
  ]);
  await assert.rejects(
    f.ledger.reserveChatUpload({
      userId: alice,
      chatId: chat,
      sizeBytes: 8,
      extension: "png",
      maxFiles: 1,
      maxBytes: 100,
    }),
    /storage_quota_exceeded/,
  );
});

test("concurrent upload reservations enforce file and byte limits; completion trusts the locked receipt", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  const args = {
    userId: alice,
    chatId: aliceChat,
    sizeBytes: 8,
    extension: "png",
    maxFiles: 20,
    maxBytes: 24,
  };
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => f.ledger.reserveChatUpload(args)),
  );
  const successes = results.filter((r) => r.status === "fulfilled");
  assert.equal(successes.length, 3);
  assert.deepEqual(await f.ledger.chatUploadUsageToday(alice), {
    files: 3,
    bytes: 24,
  });
  for (const sizeBytes of [-1, 0, 1.5, 11 * 1024 * 1024]) {
    await assert.rejects(
      f.ledger.reserveChatUpload({ ...args, sizeBytes }),
      /too_large/,
    );
  }
  const receipt = successes[0].value;
  const completed = await f.ledger.completeChatUpload(
    { ...receipt, sizeBytes: -10, storagePath: "forged" },
    { mediaType: "image/png", fileName: "ok.png" },
  );
  assert.equal(completed.sizeBytes, 8);
  assert.equal(completed.storagePath, receipt.storagePath);
  await assert.rejects(
    f.ledger.completeChatUpload(receipt, {
      mediaType: "image/png",
      fileName: "again.png",
    }),
    /upload_expired/,
  );
  await assert.rejects(
    f.ledger.reserveChatUpload({ ...args, userId: bob }),
    /chat_not_owned/,
  );
});

test("a failed attachment link rolls back its user message instead of leaving a duplicate turn on retry", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  const chats = loadServer<Chats>("src/lib/server/chats.ts", f.mocks);
  const receipt = await f.ledger.reserveChatUpload({
    userId: alice,
    chatId: aliceChat,
    sizeBytes: 8,
    extension: "png",
    maxFiles: 2,
    maxBytes: 100,
  });
  await f.ledger.completeChatUpload(receipt, {
    mediaType: "image/png",
    fileName: "file.png",
  });
  await f.pg
    .exec(`create function reject_attachment_link() returns trigger language plpgsql as $$ begin raise exception 'test link failure'; end $$;
    create trigger reject_attachment_link before update of message_id on chat_attachments for each row execute function reject_attachment_link();`);
  await assert.rejects(
    chats.appendMessage(aliceChat, "user", "Help with this file", undefined, [
      receipt.id,
    ]),
  );
  assert.equal(
    (
      await f.pg.query(
        "select id from chat_messages where content='Help with this file'",
      )
    ).rows.length,
    0,
  );
  await f.pg.exec("drop trigger reject_attachment_link on chat_attachments");
  const messageId = await chats.appendMessage(
    aliceChat,
    "user",
    "Help with this file",
    undefined,
    [receipt.id],
  );
  assert.equal(
    (
      await f.pg.query(
        "select id from chat_messages where content='Help with this file'",
      )
    ).rows.length,
    1,
  );
  assert.equal(
    (
      await f.pg.query<{ message_id: string }>(
        "select message_id from chat_attachments where id=$1",
        [receipt.id],
      )
    ).rows[0].message_id,
    messageId,
  );
});

test("deleting a chat during its upload cannot leave a file without a cleanup receipt", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  f.storage.upload = async (path: string) => {
    f.stored.add(path);
    await f.pg.query("delete from chats where id=$1", [aliceChat]);
    return { error: null };
  };
  await assert.rejects(
    f.attachments.uploadAttachment({
      userId: alice,
      chatId: aliceChat,
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      mediaType: "image/png",
      fileName: "file.png",
    }),
    /chat_not_owned/,
  );
  assert.equal(f.stored.size, 0);
  assert.deepEqual(await f.ledger.chatUploadUsageToday(alice), {
    files: 1,
    bytes: 8,
  });
});

test("expired uploads cannot finalize and late storage completion is requeued", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  const receipt = await f.ledger.reserveChatUpload({
    userId: alice,
    chatId: aliceChat,
    sizeBytes: 8,
    extension: "png",
    maxFiles: 1,
    maxBytes: 100,
  });
  await f.pg.query(
    "update chat_upload_events set cleanup_after=now()-interval '1 second' where id=$1",
    [receipt.id],
  );
  assert.equal(await f.ledger.drainChatUploadCleanup(), 1);
  f.stored.add(receipt.storagePath);
  await assert.rejects(
    f.ledger.completeChatUpload(receipt, {
      mediaType: "image/png",
      fileName: "file.png",
    }),
    /upload_expired/,
  );
  await f.ledger.queueFailedChatUpload(receipt.id);
  assert.equal(await f.ledger.drainChatUploadCleanup(), 1);
  assert.equal(f.stored.size, 0);
});

test("browser storage writes are denied even with broad legacy policies; server upload and owner reads remain allowed", async (t) => {
  const f = await setup();
  t.after(() => f.pg.close());
  await f.pg.exec(`create schema storage;
    create table storage.objects(bucket_id text, name text, created_at timestamptz default now());
    alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql immutable as $$ select string_to_array($1, '/') $$;
    grant usage on schema storage to anon, authenticated, service_role;
    grant all on storage.objects to anon, authenticated, service_role;
    create policy legacy_insert on storage.objects for insert to anon, authenticated with check(true);
    create policy legacy_update on storage.objects for update to anon, authenticated using(true) with check(true);`);
  const policy = source("scripts/setup-storage-rls.ts").match(
    /const SQL = `([\s\S]*?)`;/,
  )?.[1];
  assert.ok(policy);
  await f.pg.exec(policy);
  for (const role of ["anon", "authenticated"]) {
    await f.pg.exec(`set role ${role}`);
    await f.pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    await assert.rejects(
      f.pg.query(
        "insert into storage.objects(bucket_id,name) values('chat-uploads',$1)",
        [`${alice}/${aliceChat}/${id(90)}.png`],
      ),
      { code: "42501" },
    );
    await assert.rejects(
      f.pg.exec("insert into chat_upload_events default values"),
      { code: "42501" },
    );
    await f.pg.exec("reset role");
  }
  await f.pg.exec("set role service_role");
  await f.pg.query(
    "insert into storage.objects(bucket_id,name) values('chat-uploads',$1)",
    [`${alice}/${aliceChat}/${id(90)}.png`],
  );
  await f.pg.exec("reset role; set role authenticated");
  assert.equal(
    (await f.pg.query("select * from storage.objects")).rows.length,
    1,
  );
  assert.equal(
    (
      await f.pg.query(
        "update storage.objects set name='overwrite.png' returning *",
      )
    ).rows.length,
    0,
  );
  await f.pg.exec("reset role");
});
