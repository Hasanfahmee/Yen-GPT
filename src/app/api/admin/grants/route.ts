import type { NextRequest } from "next/server";
import { z } from "zod";

import { addGrant, listGrants, revokeGrant } from "@/lib/server/admin";
import { guardAdmin } from "@/lib/server/admin-guard";
import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";

const ADMIN_ACTIONS_PER_MINUTE = 30;

const addInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  courseLimit: z.coerce.number().int().min(1).max(20).default(1),
  note: z.string().trim().max(200).optional(),
});

const revokeInput = z.object({ id: z.string().uuid() });

export async function GET() {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;
  return Response.json({ grants: await listGrants() });
}

export async function POST(req: NextRequest) {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `admin:${user.id}`,
    ADMIN_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = addInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Enter a valid email address.");
  }

  await addGrant({
    email: parsed.data.email,
    courseLimit: parsed.data.courseLimit,
    grantedBy: user.id,
    note: parsed.data.note ?? null,
  });
  logEvent("admin_grant_added", { email: parsed.data.email });
  return Response.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `admin:${user.id}`,
    ADMIN_ACTIONS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const raw: unknown = await req.json().catch(() => null);
  const parsed = revokeInput.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "bad_request", "Invalid request body.");
  }

  const revoked = await revokeGrant(parsed.data.id);
  if (!revoked) {
    return apiError(404, "not_found", "That grant no longer exists.");
  }
  logEvent("admin_grant_revoked", { grantId: parsed.data.id });
  return Response.json({ ok: true });
}
