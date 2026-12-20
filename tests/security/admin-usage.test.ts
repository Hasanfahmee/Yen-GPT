import assert from "node:assert/strict";
import { test } from "node:test";
import { adminUsageFixture } from "../perf/admin-usage-fixture";

const zero = { aiRequests: 0, tokens: 0, activeUsers: 0, messages: 0 };

test("admin weekly metrics use Monday UTC, exact elapsed comparison and distinct recorded AI users", async (t) => {
  const ctx = await adminUsageFixture();
  t.after(() => ctx.pg.close());
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-09-23T12:00:00Z"),
  });
  const empty = await ctx.current.adminUsageSnapshot();
  assert.equal(ctx.queries.length, 1);
  assert.deepEqual(empty.week.current, zero);
  assert.deepEqual(empty.week.previous, zero);
  assert.equal(empty.week.start, "2026-09-21T00:00:00.000Z");
  assert.equal(empty.week.end, "2026-09-28T00:00:00.000Z");
  assert.equal(empty.week.comparisonEnd, "2026-09-16T12:00:00.000Z");
  assert.deepEqual(
    empty.week.days.map((d) => d.isFuture),
    [false, false, false, true, true, true, true],
  );
  assert(empty.week.days.every((d) => d.aiRequests === 0 && d.tokens === 0));
  await ctx.pg.exec(`
    insert into usage_events values
      ('00000000-0000-4000-8000-000000000001','2026-09-21T00:00:00Z',10,5,'embed'),
      ('00000000-0000-4000-8000-000000000001','2026-09-22T23:00:00-02:00',20,5,'chat'),
      ('00000000-0000-4000-8000-000000000002','2026-09-23T11:59:59.999999Z',0,0,'failed_attempt'),
      ('00000000-0000-4000-8000-000000000003','2026-09-23T12:00:00Z',999,999,'future'),
      ('00000000-0000-4000-8000-000000000003','2026-09-24T00:00:00Z',999,999,'future'),
      ('00000000-0000-4000-8000-000000000001','2026-09-14T00:00:00Z',3,4,'embed'),
      ('00000000-0000-4000-8000-000000000001','2026-09-16T11:59:59.999999Z',5,6,'chat'),
      ('00000000-0000-4000-8000-000000000002','2026-09-16T12:00:00Z',999,999,'excluded'),
      ('00000000-0000-4000-8000-000000000002','2026-09-20T23:59:59Z',999,999,'excluded');
    insert into chat_messages(created_at) values ('2026-09-21T10:00:00Z'),('2026-09-23T10:00:00Z'),('2026-09-16T11:00:00Z'),('2026-09-16T12:00:00Z'),('2026-09-24T00:00:00Z');
    insert into users(created_at) values ('2026-09-21T00:00:00Z'),('2026-09-20T23:59:59Z'),('2026-09-23T12:00:00Z');
    insert into chats values(null),('00000000-0000-4000-8000-000000000001');
    insert into sessions values('completed'),('active');
    insert into courses values('active'),('archived');
    insert into course_members values(null);
    insert into course_materials values(100),(200);
    insert into chat_attachments values(50);
  `);
  ctx.queries.length = 0;
  const result = await ctx.current.adminUsageSnapshot();
  assert.equal(ctx.queries.length, 1);
  assert.deepEqual(result.week.current, {
    aiRequests: 3,
    tokens: 40,
    activeUsers: 2,
    messages: 2,
  });
  assert.deepEqual(result.week.previous, {
    aiRequests: 2,
    tokens: 18,
    activeUsers: 1,
    messages: 1,
  });
  assert.equal(result.aiCallsToday, 2);
  assert.equal(result.tokensToday, 25);
  assert.equal(result.activeUsersToday, 2);
  assert.equal(result.messagesToday, 1);
  assert.equal(result.week.days[0].aiRequests, 1);
  assert.equal(result.week.days[1].aiRequests, 0);
  assert.equal(result.week.days[2].aiRequests, 2);
  assert.equal(result.newUsersThisWeek, 1);
  assert.equal(result.totalUsers, 3);
  assert.equal(result.totalChats, 2);
  assert.equal(result.courseChats, 1);
  assert.equal(result.totalSessions, 2);
  assert.equal(result.completedSessions, 1);
  assert.equal(result.activeCourses, 1);
  assert.equal(result.courseMembers, 1);
  assert.equal(result.courseStorageBytes, 300);
  assert.equal(result.chatStorageBytes, 50);
  t.mock.timers.setTime(new Date("2026-09-28T00:00:00Z").getTime());
  const monday = await ctx.current.adminUsageSnapshot();
  assert.deepEqual(monday.week.current, zero);
  assert.deepEqual(
    monday.week.previous,
    zero,
    "Monday midnight compares zero elapsed time",
  );
  assert.equal(monday.week.days[0].isFuture, false);
  assert(monday.week.days.slice(1).every((d) => d.isFuture));
});
