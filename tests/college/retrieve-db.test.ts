import assert from "node:assert/strict";
import { test } from "node:test";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import * as schema from "../../src/lib/db/schema";
import { loadServer, migration } from "../security/harness";

type Retrieve = typeof import("../../src/lib/server/college/retrieve");

const doc = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;

async function setup() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated;
    create table public.users (id uuid primary key);
  `);
  // The real migration, including RLS and the Data API revoke. pglite ships
  // without pgvector, so only the embedding column type and its HNSW index are
  // swapped out; the vector half of retrieval is covered by the live eval.
  const sql = migration("0023_college_assistant")
    .replace(/--> statement-breakpoint/g, "")
    .replace(/vector\(768\)/g, "text")
    .replace(/CREATE INDEX "college_chunks_embedding_idx"[^;]*;/, "");
  await pg.exec(sql);

  const insertDoc = (n: number, title: string, status: string) =>
    pg.query(
      `insert into college_documents (id,title,topic,file_name,media_type,status) values ($1,$2,'fines','f.md','text/markdown',$3)`,
      [doc(n), title, status],
    );
  await insertDoc(1, "ID Card Policy", "ready");
  await insertDoc(2, "Fines and Penalties", "ready");
  await insertDoc(3, "Draft Hidden Policy", "processing");

  const chunk = (
    n: number,
    idx: number,
    title: string,
    content: string,
    type = "document",
  ) =>
    pg.query(
      `insert into college_chunks (source_type,source_id,title,topic,idx,content,page) values ($1,$2,$3,'fines',$4,$5,1)`,
      [type, doc(n), title, idx, content],
    );
  await chunk(
    1,
    0,
    "ID Card Policy",
    "If you lose your ID card, fill Form F-04 and pay the duplicate ID fine of Rs 300.",
  );
  await chunk(
    2,
    0,
    "Fines and Penalties",
    "Library fines are Rs 2 per day. A lost ID card costs Rs 300.",
  );
  await chunk(
    3,
    0,
    "Draft Hidden Policy",
    "The secret ID card rule is not published yet.",
  );
  await chunk(
    9,
    0,
    "Late fee notice",
    "Fees paid late attract Rs 100 per week.",
    "notice",
  );

  const pgDb = drizzle(pg, { schema });
  // postgres-js (production) returns rows as an array; pglite wraps them.
  const db = {
    execute: async (q: Parameters<typeof pgDb.execute>[0]) =>
      (await pgDb.execute(q)).rows,
  };
  const warnings: string[] = [];
  const text = loadServer<unknown>("src/lib/server/college/text.ts", {});
  const college = loadServer<unknown>("src/lib/college.ts", {});
  const mod = loadServer<Retrieve>("src/lib/server/college/retrieve.ts", {
    "@/lib/db": { db },
    "@/lib/college": college,
    "@/lib/server/audit": {
      logEvent: (e: string) => warnings.push(e),
      errorName: () => "Err",
    },
    // No embedding provider: retrieval must still work on keywords alone.
    "@/lib/server/rag": {
      embedQuery: async () => {
        throw new Error("no key");
      },
    },
    "./text": text,
  });
  return { pg, mod, warnings };
}

test("migration enables RLS, revokes Data API access, and search works on keywords alone", async (t) => {
  const { pg, mod, warnings } = await setup();
  t.after(() => pg.close());

  const rls = await pg.query<{ relname: string; relrowsecurity: boolean }>(
    `select relname, relrowsecurity from pg_class where relname like 'college_%' and relkind = 'r'`,
  );
  assert.equal(rls.rows.length, 6);
  assert.ok(rls.rows.every((r) => r.relrowsecurity));
  const priv = await pg.query<{ ok: boolean }>(
    `select has_table_privilege('anon','college_chunks','select') as ok`,
  );
  assert.equal(priv.rows[0].ok, false);

  const results = await mod.searchCollege("fine for losing ID card");
  assert.ok(results.length >= 2);
  assert.deepEqual(
    results
      .slice(0, 2)
      .map((r) => r.title)
      .sort(),
    ["Fines and Penalties", "ID Card Policy"],
  );
  assert.ok(warnings.includes("college_query_embed_failed"));

  // A document that has not finished processing is never searchable.
  assert.ok(!results.some((r) => r.title === "Draft Hidden Policy"));

  // Matches are highlighted and carry the page for a deep link.
  const top = results.find((r) => r.title === "ID Card Policy");
  assert.ok(top?.matches[0].snippet.some((p) => p.match));
  assert.match(top?.href ?? "", /#page=1$/);
});

test("type filter and prefix matching", async (t) => {
  const { pg, mod } = await setup();
  t.after(() => pg.close());

  const notices = await mod.searchCollege("late fees", { types: ["notice"] });
  assert.equal(notices.length, 1);
  assert.equal(notices[0].sourceType, "notice");
  assert.match(notices[0].href, /\/college\/notices#notice-/);

  const none = await mod.searchCollege("swimming pool membership");
  assert.equal(none.length, 0);

  const injection = await mod.searchCollege(
    "x'); drop table college_chunks; --",
  );
  assert.ok(Array.isArray(injection));
  const still = await pg.query(`select count(*)::int as n from college_chunks`);
  assert.equal((still.rows[0] as { n: number }).n, 4);
});
