import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { deleteDocument } from "@/lib/server/college/documents";
import { guardStaff } from "@/lib/server/college/guard";

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardStaff();
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const removed = await deleteDocument(id);
  if (!removed) return apiError(404, "not_found");
  logEvent("college_document_deleted", { documentId: id });
  return new Response(null, { status: 204 });
}
