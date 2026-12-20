"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { getCurrentUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { logEvent } from "@/lib/server/audit";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { ensureUserRow } from "@/lib/server/sessions";
import { createClient } from "@/lib/supabase/server";

const MAX_NAME_LENGTH = 60;

const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f]", "g");

const nameInput = z.string().max(200);

export type UpdateNameResult =
  | { ok: true; name: string | null }
  | { ok: false; error: string };

export async function updateDisplayNameAction(
  raw: unknown,
): Promise<UpdateNameResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "You need to sign in first." };

  const parsed = nameInput.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "That name is too long." };
  }

  const limit = await checkCustomLimit(`profile-name:${user.id}`, 10);
  if (!limit.allowed) {
    return {
      ok: false,
      error: "Too many changes at once. Try again in a minute.",
    };
  }

  const cleaned = parsed.data
    .replace(CONTROL_CHARS, "")
    .trim()
    .slice(0, MAX_NAME_LENGTH);
  const name = cleaned.length > 0 ? cleaned : null;

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { name } });
  if (error) {
    return { ok: false, error: "Could not save your name. Please try again." };
  }

  await ensureUserRow({ id: user.id, email: user.email, name });
  await db
    .update(schema.users)
    .set({ displayName: name })
    .where(eq(schema.users.id, user.id));

  logEvent("profile_name_updated", { cleared: name === null });
  revalidatePath("/");
  revalidatePath("/settings");
  return { ok: true, name };
}
