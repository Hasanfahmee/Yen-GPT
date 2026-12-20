import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { getDocument, signedDocumentUrl } from "@/lib/server/college/documents";
import { guardStudent } from "@/lib/server/college/guard";

// Documents are private in storage. A signed-in student is sent to a
// short-lived signed URL; the #page= fragment survives the redirect.
export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const guard = await guardStudent();
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const doc = await getDocument(id);
  if (!doc || doc.status !== "ready") return apiError(404, "not_found");
  const url = await signedDocumentUrl(doc);
  if (!url) return apiError(404, "not_found");
  return Response.redirect(url, 302);
}
