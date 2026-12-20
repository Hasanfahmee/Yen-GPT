import assert from "node:assert/strict";
import { test } from "node:test";
import {
  enumValueFailures,
  expectedEnumValues,
  expectedPolicyCount,
  expectedTables,
  serverOnlyGuidedTables,
  serverOnlyProofTables,
  serverOnlyTables,
  tableSecurityFailures,
} from "../../scripts/db-security";

test("database verification covers Guided and proof tables as server-only with no legacy policies", () => {
  assert.deepEqual(
    [...serverOnlyGuidedTables],
    [
      "sessions",
      "steps",
      "hints",
      "confidence_ratings",
      "retrospectives",
      "portfolio_pins",
    ],
  );
  assert.deepEqual(
    [...serverOnlyProofTables],
    ["chat_proofs", "chat_proof_revisions", "chat_proof_generations"],
  );
  for (const table of [...serverOnlyGuidedTables, ...serverOnlyProofTables]) {
    assert(expectedTables.includes(table));
    assert(serverOnlyTables.includes(table));
    assert.equal(expectedPolicyCount[table], 0);
  }
  assert.equal(new Set(serverOnlyTables).size, serverOnlyTables.length);
  const healthy = expectedTables.map((table_name) => ({
    table_name,
    rls: true,
  }));
  assert.deepEqual(tableSecurityFailures(healthy), []);
  assert.deepEqual(
    tableSecurityFailures(
      healthy.filter((row) => row.table_name !== "chat_proofs"),
    ),
    ["table missing: chat_proofs"],
  );
  assert.deepEqual(
    tableSecurityFailures(
      healthy.map((row) =>
        row.table_name === "sessions" ? { ...row, rls: false } : row,
      ),
    ),
    ["table sessions: RLS NOT enabled"],
  );
});

test("database verification rejects missing proof usage label even when the enum exists", () => {
  assert(
    expectedEnumValues.some(
      (row) => row.enum_name === "usage_kind" && row.value === "proof",
    ),
  );
  assert.deepEqual(enumValueFailures(expectedEnumValues), []);
  assert.deepEqual(
    enumValueFailures(
      expectedEnumValues.filter(
        (row) => !(row.enum_name === "usage_kind" && row.value === "proof"),
      ),
    ),
    ["enum value missing: usage_kind.proof"],
  );
  assert.deepEqual(
    enumValueFailures([
      ...expectedEnumValues,
      { enum_name: "usage_kind", value: "future_kind" },
    ]),
    [],
    "additional compatible labels do not fail verification",
  );
});
