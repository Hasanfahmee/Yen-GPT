import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import * as schema from "../../src/lib/db/schema";
import { loadServer } from "../security/harness";

export async function adminUsageFixture() {
  const pg = new PGlite();
  await pg.exec(`
    create table users(id uuid, created_at timestamptz);
    create table usage_events(user_id uuid, created_at timestamptz, tokens_in integer, tokens_out integer, kind text);
    create index usage_user_day_idx on usage_events(user_id, created_at);
    create table chat_messages(chat_id uuid, created_at timestamptz);
    create index chat_messages_chat_idx on chat_messages(chat_id, created_at);
    create table chats(course_id uuid);
    create table sessions(status text);
    create table courses(status text);
    create table course_members(id uuid);
    create table course_materials(size_bytes integer);
    create table chat_attachments(size_bytes integer);
    set timezone='Australia/Brisbane';
  `);
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const dialect = new PgDialect();
  const db = {
    execute: async (query: SQL) => {
      const compiled = dialect.sqlToQuery(query);
      queries.push(compiled);
      return (await pg.query(compiled.sql, compiled.params)).rows;
    },
  };
  const mocks = {
    "@/lib/db": { db, schema },
    "@/lib/db/admin-analytics": { executeAdminAnalytics: db.execute },
  };
  const current = loadServer<typeof import("../../src/lib/server/admin")>(
    "src/lib/server/admin.ts",
    mocks,
  );
  const baseline = loadServer<typeof import("./admin-usage-baseline")>(
    "tests/perf/admin-usage-baseline.ts",
    mocks,
  );
  return { pg, queries, current, baseline };
}
