import { getTableName, is } from "drizzle-orm";
import { isPgEnum, PgTable } from "drizzle-orm/pg-core";

import * as schema from "../src/lib/db/schema";

// Import schema definitions only: no runtime connection or credentials.
export const expectedTables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableName(table))
  .sort();

export const expectedEnums = Object.values(schema)
  .flatMap((value) => (isPgEnum(value) ? [value.enumName] : []))
  .sort();

export const serverOnlyReadingTables = [
  "reading_questions",
  "reading_sessions",
  "reading_turns",
] as const;

export const serverOnlyGuidedTables = [
  "sessions",
  "steps",
  "hints",
  "confidence_ratings",
  "retrospectives",
  "portfolio_pins",
] as const;

export const serverOnlyProofTables = [
  "chat_proofs",
  "chat_proof_revisions",
  "chat_proof_generations",
] as const;

// College content is read and written only by guarded server code. Students
// never touch these tables through the Supabase Data API.
export const serverOnlyCollegeTables = [
  "college_documents",
  "college_notices",
  "college_faqs",
  "college_contacts",
  "college_info",
  "college_chunks",
] as const;

export const serverOnlyTables = [
  ...serverOnlyReadingTables,
  ...serverOnlyCollegeTables,
  ...serverOnlyGuidedTables,
  ...serverOnlyProofTables,
  "chats",
  "chat_messages",
  "chat_attachments",
  "chat_upload_events",
  "course_upload_cleanup",
] as const;

export const expectedPolicyCount: Record<string, number> = {
  users: 1,
  subjects: 1,
  scheduled_tasks: 1,
  usage_events: 1,
  ...Object.fromEntries(serverOnlyTables.map((table) => [table, 0])),
};

export type EnumValue = { enum_name: string; value: string };

export const expectedEnumValues: EnumValue[] = Object.values(schema).flatMap(
  (value) =>
    isPgEnum(value)
      ? value.enumValues.map((label) => ({
          enum_name: value.enumName,
          value: label,
        }))
      : [],
);

export function enumValueFailures(values: EnumValue[]): string[] {
  const existing = new Set(
    values.map((row) => `${row.enum_name}:${row.value}`),
  );
  return expectedEnumValues
    .filter((row) => !existing.has(`${row.enum_name}:${row.value}`))
    .map((row) => `enum value missing: ${row.enum_name}.${row.value}`);
}

export type TableSecurity = { table_name: string; rls: boolean };

export function tableSecurityFailures(tables: TableSecurity[]): string[] {
  const existing = new Set(tables.map((table) => table.table_name));
  return [
    ...expectedTables
      .filter((name) => !existing.has(name))
      .map((name) => `table missing: ${name}`),
    // Check every public table, including tables absent from Drizzle exports.
    ...tables
      .filter((table) => !table.rls)
      .map((table) => `table ${table.table_name}: RLS NOT enabled`),
  ];
}
