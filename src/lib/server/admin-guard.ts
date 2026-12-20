import type { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { isAdminEmail } from "@/lib/server/admin";
import { apiError } from "@/lib/server/api-error";

export type AdminGuardOk = {
  ok: true;
  user: { id: string; email: string; name: string | null };
};

export type AdminGuardFail = { ok: false; response: NextResponse };

export async function guardAdmin(): Promise<AdminGuardOk | AdminGuardFail> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, response: apiError(401, "unauthorized") };
  }
  if (!isAdminEmail(user.email)) {
    return { ok: false, response: apiError(404, "not_found") };
  }
  return { ok: true, user };
}
