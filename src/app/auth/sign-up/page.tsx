import { redirect } from "next/navigation";

import { AuthCard } from "@/components/auth/auth-card";
import { getCurrentUser } from "@/lib/auth";
import { friendlyAuthError } from "@/lib/auth-errors";
import { safeNext } from "@/lib/safe-next";
import { SignUpForm } from "./sign-up-form";

type Props = {
  searchParams: Promise<{
    next?: string | string[];
    error?: string | string[];
  }>;
};

export default async function SignUpPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const error = typeof params.error === "string" ? params.error : undefined;

  if (user) redirect(safeNext(next));

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-12">
      <AuthCard>
        <div className="mb-6">
          <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.02em] text-[color:var(--mint-900)]">
            Create your account
          </h1>
          <p className="mt-2 text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            Join Yen GPT. You&apos;ll get your own private record of how you
            think, not just what you got right.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-[var(--radius-md)] border border-[color:var(--lavender-400)] bg-[color:var(--lavender-200)]/60 px-4 py-3 text-[length:var(--text-sm)] text-[color:var(--lavender-800)]"
          >
            {friendlyAuthError(error)}
          </div>
        )}

        <SignUpForm next={next} />
      </AuthCard>
    </main>
  );
}
