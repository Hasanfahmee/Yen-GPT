import assert from "node:assert/strict";
import { test } from "node:test";

import {
  alice,
  aliceChat,
  bobChat,
  courseId,
  fixture,
  id,
  loadServer,
  migration,
} from "./harness";

type Chats = typeof import("../../src/lib/server/chats");

const hardening = migration("0020_orange_colossus");

test("chat hardening removes forged course links and makes chats server-only", async (t) => {
  const { pg, mocks } = await fixture();
  t.after(() => pg.close());

  // Seed the state permitted by the old ownership-only Data API policy: Alice
  // can point her own chat at Bob's course. Bob's corresponding association is
  // legitimate because he owns the course.
  await pg.exec("set role authenticated");
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
    alice,
  ]);
  await pg.query("update chats set course_id=$1 where id=$2", [
    courseId,
    aliceChat,
  ]);
  await pg.exec("reset role");
  await pg.query("update chats set course_id=$1 where id=$2", [
    courseId,
    bobChat,
  ]);
  await pg.query("update courses set starters=$1 where id=$2", [
    JSON.stringify(["Legacy cached starter"]),
    courseId,
  ]);

  // Simulate legacy column grants, which a table-level revoke alone would not
  // remove. The migration must neutralize them too.
  await pg.exec(`
    grant update(course_id), insert(user_id, course_id) on public.chats to authenticated;
    grant insert(chat_id, role, content) on public.chat_messages to authenticated;
  `);
  await pg.exec(hardening);
  await pg.exec(hardening);

  const repaired = await pg.query<{ id: string; course_id: string | null }>(
    "select id, course_id from chats where id in ($1, $2) order by id",
    [aliceChat, bobChat],
  );
  assert.deepEqual(repaired.rows, [
    { id: aliceChat, course_id: null },
    { id: bobChat, course_id: courseId },
  ]);
  assert.deepEqual(
    (
      await pg.query<{
        material_revision: number;
        starters: string[] | null;
      }>("select material_revision, starters from courses where id=$1", [
        courseId,
      ])
    ).rows,
    [{ material_revision: 1, starters: null }],
  );

  for (const role of ["anon", "authenticated"] as const) {
    await t.test(`${role} has no direct Data API access`, async () => {
      await pg.exec(`set role ${role}`);
      try {
        if (role === "authenticated") {
          await pg.query(
            "select set_config('request.jwt.claim.sub', $1, false)",
            [alice],
          );
        }
        for (const query of [
          "select * from public.chats",
          "select * from public.chat_messages",
          `insert into public.chats(id,user_id,title) values ('${id(40)}','${alice}','forged')`,
          `insert into public.chat_messages(id,chat_id,role,content) values ('${id(41)}','${aliceChat}','user','forged')`,
          `update public.chats set course_id='${courseId}' where id='${aliceChat}'`,
          `delete from public.chat_messages where chat_id='${aliceChat}'`,
          "truncate public.chats cascade",
        ]) {
          await assert.rejects(pg.exec(query), { code: "42501" });
        }
      } finally {
        await pg.exec("reset role");
      }
    });
  }

  // RLS remains a second boundary if a later deployment accidentally restores
  // generic browser DML grants.
  await pg.exec(
    "grant select, insert, update, delete on public.chats, public.chat_messages to anon, authenticated",
  );
  await pg.exec("set role authenticated");
  try {
    await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [
      alice,
    ]);
    assert.deepEqual((await pg.query("select * from public.chats")).rows, []);
    assert.deepEqual(
      (
        await pg.query(
          `update public.chats set course_id='${courseId}' where id='${aliceChat}' returning id`,
        )
      ).rows,
      [],
    );
    await assert.rejects(
      pg.exec(
        `insert into public.chats(id,user_id,course_id,title) values ('${id(42)}','${alice}','${courseId}','forged')`,
      ),
      { code: "42501" },
    );
  } finally {
    await pg.exec("reset role");
  }

  // Trusted server-side CRUD continues through the application database role.
  const chats = loadServer<Chats>("src/lib/server/chats.ts", mocks);
  const serverChat = await chats.createChat(alice, "Server chat");
  const serverMessage = await chats.appendMessage(
    serverChat,
    "user",
    "Server-created message",
  );
  assert(serverMessage);
  assert.equal(await chats.renameChat(serverChat, alice, "Renamed"), true);
  assert.equal(
    (await chats.getChatWithMessages(serverChat, alice))?.chat.title,
    "Renamed",
  );
  assert.equal(await chats.deleteChat(serverChat, alice), true);
});
