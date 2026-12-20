import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alice,
  bob,
  aliceChat,
  bobChat,
  aliceMessage,
  bobMessage,
  id,
  fixture,
  loadServer,
  migration,
} from "./harness";

type Attachments = typeof import("../../src/lib/server/attachments");
const hardening = migration("0017_attachment_profile_security");

test("attachment and profile migration blocks browser writes but preserves server operations", async (t) => {
  const { pg } = await fixture();
  t.after(() => pg.close());
  // Include independent column grants: revoking only table privileges is insufficient.
  await pg.exec(`grant update(email) on users to authenticated;
    grant insert(storage_path), update(transcript) on chat_attachments to authenticated;
    update public.users set email = 'spoofed@example.test' where id = '${alice}';`);
  await pg.exec(hardening);
  await pg.exec(hardening);
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    for (const query of [
      "select * from chat_attachments",
      "insert into chat_attachments(storage_path) values ('forged')",
      "update chat_attachments set transcript = 'forged'",
      "delete from chat_attachments",
      "truncate chat_attachments cascade",
      `update users set email = 'bob@example.test' where id = '${alice}'`,
    ])
      await assert.rejects(pg.exec(query), { code: "42501" });
    if (role === "authenticated") {
      assert.deepEqual((await pg.query("select email from users")).rows, [
        { email: "alice@example.test" },
      ]);
    }
    await pg.exec("reset role");
  }
  await pg.exec(
    `set role service_role; update users set display_name='New name' where id='${alice}'; reset role;`,
  );
  await pg.exec(
    `update auth.users set email='verified-new@example.test' where id='${alice}'`,
  );
  assert.equal(
    (
      await pg.query<{ email: string }>("select email from users where id=$1", [
        alice,
      ])
    ).rows[0].email,
    "verified-new@example.test",
  );
});

test("historical forged attachments cannot enter context, attachment reads, linking or admin cleanup", async (t) => {
  const { pg, mocks } = await fixture();
  t.after(() => pg.close());
  const goodPath = `${bob}/${bobChat}/${id(20)}.pdf`;
  const badRows = [
    [id(21), bobChat, aliceMessage, alice, goodPath], // foreign chat + own message
    [id(22), aliceChat, aliceMessage, alice, goodPath], // foreign storage path
    [id(23), bobChat, aliceMessage, bob, goodPath], // foreign message
    [id(24), bobChat, bobMessage, bob, `${bob}/${bobChat}/../${id(20)}.pdf`],
    [id(25), bobChat, bobMessage, bob, `${bob}/${bobChat}/${id(20)}.pdf/extra`],
  ];
  // Seed before hardening, including the exact cross-account insert previously permitted.
  await pg.exec("set role authenticated");
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
    alice,
  ]);
  assert.equal(
    (await pg.query("select id from chats where id=$1", [bobChat])).rows.length,
    0,
  );
  await pg.query(
    `insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes,transcript,created_at)
    values($1,$2,$3,$4,$5,'application/pdf','bad.pdf',1,'FORGED',now()-interval '90 days')`,
    badRows[0],
  );
  await pg.exec("reset role");
  for (const row of badRows.slice(1))
    await pg.query(
      `insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes,transcript,created_at)
    values($1,$2,$3,$4,$5,'application/pdf','bad.pdf',1,'FORGED',now()-interval '90 days')`,
      row,
    );
  await pg.query(
    `insert into chat_attachments(id,chat_id,message_id,user_id,storage_path,media_type,file_name,size_bytes,transcript,created_at)
    values($1,$2,$3,$4,$5,'application/pdf','good.pdf',1,'LEGITIMATE',now()-interval '90 days')`,
    [id(26), bobChat, bobMessage, bob, goodPath],
  );
  await pg.exec(hardening);
  const attachments = loadServer<Attachments>(
    "src/lib/server/attachments.ts",
    mocks,
  );
  assert.match(await attachments.buildAttachmentContext(bobChat), /LEGITIMATE/);
  assert.doesNotMatch(
    await attachments.buildAttachmentContext(bobChat),
    /FORGED/,
  );
  assert.deepEqual(
    (await attachments.listAttachmentsForChat(bobChat)).map((a) => a.id),
    [id(26)],
  );
  assert.deepEqual(
    (
      await attachments.getAttachmentsForMessages([aliceMessage, bobMessage])
    ).map((a) => a.id),
    [id(26)],
  );
  assert.deepEqual(
    await attachments.getAttachmentsByIds(
      badRows.map((a) => a[0]),
      bobChat,
    ),
    [],
  );
  assert.equal(await attachments.getAttachmentForUser(id(21), alice), null);
  // A correct unlinked upload must remain usable, but cannot be linked to a foreign chat's message.
  await pg.query(
    `insert into chat_attachments(id,chat_id,user_id,storage_path,media_type,file_name,size_bytes)
    values($1,$2,$3,$4,'application/pdf','new.pdf',1)`,
    [id(27), bobChat, bob, `${bob}/${bobChat}/${id(27)}.pdf`],
  );
  await attachments.linkAttachmentsToMessage([id(27)], aliceMessage, bobChat);
  assert.equal(
    (await attachments.getAttachmentForUser(id(27), bob))?.messageId,
    null,
  );
  await attachments.linkAttachmentsToMessage([id(27)], bobMessage, bobChat);
  assert.equal(
    (await attachments.getAttachmentForUser(id(27), bob))?.messageId,
    bobMessage,
  );
  await attachments.saveAttachmentTranscript(id(27), "NEW TRANSCRIPT");
  assert.match(
    await attachments.buildAttachmentContext(bobChat),
    /NEW TRANSCRIPT/,
  );
  const deletions: string[] = [];
  mocks["@/lib/server/attachments"] = attachments;
  mocks["@/lib/server/rate-limit"] = { pruneRateLimits: async () => 0 };
  mocks["@/lib/server/api-error"] = {
    apiError: (status: number) => new Response(null, { status }),
  };
  mocks["@/lib/supabase/admin"] = {
    getAdminClient: () => ({
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            deletions.push(...paths);
            return { error: null };
          },
        }),
      },
    }),
  };
  const original = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "isolated-test";
  t.after(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });
  const cron = loadServer<{ GET: (req: Request) => Promise<Response> }>(
    "src/app/api/cron/cleanup-attachments/route.ts",
    mocks,
  );
  assert.equal(
    (
      await cron.GET(
        new Request("http://localhost", {
          headers: { authorization: "Bearer isolated-test" },
        }),
      )
    ).status,
    200,
  );
  assert.deepEqual(deletions, [goodPath]);
  assert.equal(
    (
      await pg.query(
        "select id from chat_attachments where transcript='FORGED'",
      )
    ).rows.length,
    badRows.length,
  );
});
