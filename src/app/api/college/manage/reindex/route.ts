import { backfillEmbeddings } from "@/lib/server/college/indexing";
import { guardStaff } from "@/lib/server/college/guard";

export const maxDuration = 300;

// Embeds any chunk saved while the embedding provider was unavailable.
export async function POST() {
  const guard = await guardStaff();
  if (!guard.ok) return guard.response;
  return Response.json(await backfillEmbeddings());
}
