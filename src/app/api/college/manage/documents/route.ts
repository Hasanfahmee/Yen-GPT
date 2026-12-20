import type { NextRequest } from "next/server";
import { z } from "zod";

import { isCollegeTopic } from "@/lib/college";
import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { createDocumentUpload } from "@/lib/server/college/documents";
import { guardStaff } from "@/lib/server/college/guard";
import { ensureUserRow } from "@/lib/server/sessions";

const input = z.object({
  title: z.string().trim().min(3).max(160),
  topic: z.string().refine(isCollegeTopic, "Pick a topic."),
  description: z.string().trim().max(500).default(""),
  fileName: z.string().min(1).max(200),
  mediaType: z.string().max(100),
  sizeBytes: z.number().int().positive(),
  effectiveDate: z.string().nullable().optional(),
});

export async function POST(req: NextRequest) {
  const guard = await guardStaff();
  if (!guard.ok) return guard.response;
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return apiError(400, "bad_request", parsed.error.issues[0]?.message);
  }
  const d = parsed.data;
  const effective = d.effectiveDate ? new Date(d.effectiveDate) : null;
  await ensureUserRow(guard.user);
  const result = await createDocumentUpload({
    userId: guard.user.id,
    title: d.title,
    topic: d.topic,
    description: d.description,
    fileName: d.fileName,
    mediaType: d.mediaType,
    sizeBytes: d.sizeBytes,
    effectiveDate:
      effective && !Number.isNaN(effective.getTime()) ? effective : null,
  });
  if (!result.ok) return apiError(400, "upload_rejected", result.error);
  logEvent("college_document_upload_started", { documentId: result.id });
  return Response.json({
    id: result.id,
    path: result.path,
    token: result.token,
  });
}
