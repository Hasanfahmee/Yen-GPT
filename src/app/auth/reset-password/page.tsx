import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth/auth-card";
import { createClient } from "@/lib/supabase/server";
import { ResetPasswordForm } from "./reset-password-form";

export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/auth/forgot-password");

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-12">
      <AuthCard>
        <div className="mb-6">
          <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
            Set a new password
          </h1>
          <p className="mt-2 text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            For {user.email}. Choose something you can remember.
          </p>
        </div>
        <ResetPasswordForm />
      </AuthCard>
    </main>
  );
}
