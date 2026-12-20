import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string;
  name: string | null;
};

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  try {
    const supabase = await createClient();
    // Verified locally via WebCrypto when the project signs JWTs with
    // asymmetric keys, otherwise this falls back to the same server call
    // getUser made. Never slower, and it drops a network round trip from
    // every authenticated request once signing keys are migrated.
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (typeof claims?.sub !== "string") return null;

    const metadata = claims.user_metadata as
      | Record<string, unknown>
      | undefined;
    const named = (key: string): string | null =>
      typeof metadata?.[key] === "string" ? (metadata[key] as string) : null;

    return {
      id: claims.sub,
      email: typeof claims.email === "string" ? claims.email : "",
      name: named("name") ?? named("full_name"),
    };
  } catch {
    return null;
  }
});
