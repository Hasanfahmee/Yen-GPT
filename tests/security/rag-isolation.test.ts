import assert from "node:assert/strict";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

import { loadServer } from "./harness";

type Rag = typeof import("../../src/lib/server/rag");

const courseId = "00000000-0000-4000-8000-000000000101";
const foreignMaterialId = "00000000-0000-4000-8000-000000000102";
const materialId = "00000000-0000-4000-8000-000000000103";

function ragWithDatabase(rows: (query: string) => unknown[]) {
  const dialect = new PgDialect();
  const queries: string[] = [];
  let embeds = 0;
  const mocks = {
    "@/lib/db": {
      db: {
        execute: async (statement: SQL) => {
          const query = dialect.sqlToQuery(statement);
          queries.push(query.sql);
          return rows(query.sql);
        },
      },
    },
    "@/lib/server/audit": {
      errorName: () => "Error",
      logEvent: () => undefined,
    },
    "@ai-sdk/google": { google: { textEmbedding: () => ({}) } },
    ai: {
      embed: async () => {
        embeds += 1;
        return { embedding: [0.2] };
      },
      embedMany: async () => ({ embeddings: [], usage: { tokens: 0 } }),
    },
  };
  return {
    rag: loadServer<Rag>("src/lib/server/rag.ts", mocks),
    queries,
    get embeds() {
      return embeds;
    },
  };
}

test("foreign material scope is rejected before an embedding request", async () => {
  const harness = ragWithDatabase(() => []);

  const result = await harness.rag.retrieveCourseChunks(
    { courseId, materialId: foreignMaterialId },
    "What does this material say?",
    "material",
  );

  assert.deepEqual(result, []);
  assert.equal(harness.embeds, 0);
  assert.equal(harness.queries.length, 1);
  assert.match(harness.queries[0], /course_materials/);
  assert.match(harness.queries[0], /course_id/);
});

test("material vector search scopes chunks and materials to the requested course", async () => {
  const harness = ragWithDatabase((query) => {
    if (query.includes("from course_materials")) return [{ id: materialId }];
    return [];
  });

  await harness.rag.retrieveCourseChunks(
    { courseId, materialId },
    "How does the proof work?",
    "proof",
  );

  assert.equal(harness.embeds, 1);
  const vectorQuery = harness.queries.find((query) =>
    query.includes("with scoped as materialized"),
  );
  assert(vectorQuery, "material vector query was not issued");
  assert.match(vectorQuery, /c\.course_id/);
  assert.match(vectorQuery, /m\.course_id/);
  assert.match(vectorQuery, /c\.material_id/);
});
