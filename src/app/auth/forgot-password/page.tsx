import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth/auth-card";
import { getCurrentUser } from "@/lib/auth";
import { ForgotPasswordForm } from "./forgot-password-form";

export default async function ForgotPasswordPage() {
  const user = await getCurrentUser();
  if (user) redirect("/");

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-12">
      <AuthCard>
        <div className="mb-6">
          <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
            Reset your password
          </h1>
          <p className="mt-2 text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            Enter the email associated with your account. We&apos;ll send a link
            to set a new password.
          </p>
        </div>
        <ForgotPasswordForm />
      </AuthCard>
    </main>
  );
}
