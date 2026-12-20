import "server-only";

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";

const READY_CACHE_MS = 60_000;

let readyUntil = 0;
let inFlightProbe: Promise<boolean> | null = null;

async function probeChatProofAvailability(): Promise<boolean> {
  const [row] = await db
    .select({
      ready: sql<boolean>`
        to_regclass('public.chat_proofs') is not null
        and to_regclass('public.chat_proof_revisions') is not null
        and to_regclass('public.chat_proof_generations') is not null
        and exists (
          select 1 from pg_catalog.pg_enum e
          join pg_catalog.pg_type t on t.oid = e.enumtypid
          join pg_catalog.pg_namespace n on n.oid = t.typnamespace
          where n.nspname = 'public' and t.typname = 'usage_kind'
            and e.enumlabel = 'proof'
        )`,
    })
    .from(sql`(select 1) as proof_schema_probe`);
  return row?.ready === true;
}

/** Keep existing chats/portfolios usable while the additive migration rolls out. */
export async function isChatProofAvailable(): Promise<boolean> {
  if (readyUntil > Date.now()) return true;
  if (inFlightProbe) return inFlightProbe;

  inFlightProbe = probeChatProofAvailability()
    .then((ready) => {
      // A missing additive migration can appear at any time during a rollout,
      // so false results are deliberately never cached.
      if (ready) readyUntil = Date.now() + READY_CACHE_MS;
      return ready;
    })
    .finally(() => {
      inFlightProbe = null;
    });
  return inFlightProbe;
}
