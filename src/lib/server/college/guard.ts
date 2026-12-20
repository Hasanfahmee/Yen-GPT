import "server-only";

import type { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/server/api-error";

import { isCollegeStaff } from "./staff";

type User = { id: string; email: string; name: string | null };

export async function guardStudent(): Promise<
  { ok: true; user: User } | { ok: false; response: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, response: apiError(401, "unauthorized") };
  return { ok: true, user };
}

export async function guardStaff(): Promise<
  { ok: true; user: User } | { ok: false; response: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, response: apiError(401, "unauthorized") };
  // 404 rather than 403, so the staff tools do not advertise themselves.
  if (!isCollegeStaff(user.email)) {
    return { ok: false, response: apiError(404, "not_found") };
  }
  return { ok: true, user };
}
