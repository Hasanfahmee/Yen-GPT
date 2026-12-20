import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { processDocument } from "@/lib/server/college/documents";
import { guardStaff } from "@/lib/server/college/guard";

export const maxDuration = 300;

// Also used to re-process a document that failed or needs re-indexing.
export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardStaff();
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const result = await processDocument(id);
  if (!result.ok) return apiError(422, "processing_failed", result.error);
  return Response.json(result);
}
