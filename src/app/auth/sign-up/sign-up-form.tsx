"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";

import { AuthError, AuthStatus } from "@/components/auth/auth-alert";
import { GoogleMark } from "@/components/auth/google-mark";
import { ModeCrossfade } from "@/components/auth/mode-crossfade";
import { OtpInput } from "@/components/auth/otp-input";
import {
  PasswordChecklist,
  PasswordMatchHint,
  PasswordStrength,
} from "@/components/auth/password-strength";
import { ResendCode } from "@/components/auth/resend-code";
import { authInputClass } from "@/components/auth/styles";
import { Button } from "@/components/ui/button";
import { friendlyAuthError } from "@/lib/auth-errors";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { safeNext } from "@/lib/safe-next";

const CODE_LENGTH = 8;

export function SignUpForm({ next }: { next?: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [checkInbox, setCheckInbox] = useState(false);
  const [code, setCode] = useState("");
  const [consentOpen, setConsentOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const consentRef = useRef<HTMLDivElement>(null);
  const consentCheckboxRef = useRef<HTMLInputElement>(null);

  function closeConsent() {
    setConsentOpen(false);
    setAgreed(false);
  }

  useFocusTrap(consentRef, {
    active: consentOpen,
    onEscape: closeConsent,
    initialFocusRef: consentCheckboxRef,
  });

  const callbackUrl = `${
    typeof window !== "undefined" ? window.location.origin : ""
  }/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ""}`;

  function fail(message: string) {
    setError(friendlyAuthError(message));
    setAttempt((a) => a + 1);
  }

  function clientValidate(): string | null {
    if (password.length < 8) return "Password must be at least 8 characters.";
    if (password !== confirm) return "Passwords don't match.";
    return null;
  }

  function signUp(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const v = clientValidate();
    if (v) {
      fail(v);
      return;
    }
    setConsentOpen(true);
  }

  function doSignUp() {
    setConsentOpen(false);
    startTransition(async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: callbackUrl },
        });
        if (error) {
          fail(error.message);
          return;
        }
        if (data.session) {
          router.push(safeNext(next));
          router.refresh();
        } else {
          setError(null);
          setCheckInbox(true);
        }
      } catch {
        fail("Could not connect. Check your connection and try again.");
      }
    });
  }

  async function verifyCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const { createClient } = await import("@/lib/supabase/client");
        const supabase = createClient();
        const { error } = await supabase.auth.verifyOtp({
          email: email.trim(),
          token: code.trim(),
          type: "signup",
        });
        if (error) {
          fail(error.message);
          return;
        }
        router.push(safeNext(next));
        router.refresh();
      } catch {
        fail("Could not connect. Check your connection and try again.");
      }
    });
  }

  async function resendCode(): Promise<boolean> {
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
        options: { emailRedirectTo: callbackUrl },
      });
      if (error) {
        fail(error.message);
        return false;
      }
      setError(null);
      setCode("");
      return true;
    } catch {
      fail("Could not connect. Check your connection and try again.");
      return false;
    }
  }

  async function signUpWithGoogle() {
    setError(null);
    try {
      const { createClient } = await import("@/lib/supabase/client");
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: callbackUrl },
      });
      if (error) fail(error.message);
    } catch {
      fail("Could not connect. Check your connection and try again.");
    }
  }

  return (
    <>
      <ModeCrossfade modeKey={checkInbox ? "verify" : "form"}>
        {checkInbox ? (
          <div className="flex flex-col gap-4">
            <AuthStatus>
              We sent an 8 digit code to{" "}
              <span className="font-medium">{email}</span>. Paste it below, or
              click the link in the email.
            </AuthStatus>

            <form onSubmit={verifyCode} className="flex flex-col gap-3">
              <label
                htmlFor="code"
                className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]"
              >
                8 digit code
              </label>
              <OtpInput
                value={code}
                onChange={setCode}
                length={CODE_LENGTH}
                id="code"
                name="code"
                required
                autoFocus
              />
              <Button
                type="submit"
                size="md"
                loading={isPending}
                disabled={code.length !== CODE_LENGTH}
                className="mt-1 w-full"
              >
                {isPending ? "Verifying" : "Verify and sign in"}
              </Button>
              <ResendCode onResend={resendCode} className="mt-1" />
            </form>

            <AuthError message={error} attempt={attempt} />

            <Link
              href="/auth/sign-in"
              className="self-start text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)] hover:text-[color:var(--color-ink-muted)]"
            >
              Already confirmed? Sign in
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="relative">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={signUpWithGoogle}
                disabled
                className="w-full"
              >
                <GoogleMark />
                Continue with Google
              </Button>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-[color:var(--surface-3)] backdrop-blur-[1px]">
                <span
                  style={{ color: "#ffffff" }}
                  className="rounded-full bg-[#0d3320] px-3 py-1 text-[length:var(--text-xs)] font-medium shadow-[var(--shadow-btn)]"
                >
                  Coming soon
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 text-[length:var(--text-2xs)] tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
              <div className="h-px flex-1 bg-[color:var(--border-soft)]" />
              or
              <div className="h-px flex-1 bg-[color:var(--border-soft)]" />
            </div>

            <form onSubmit={signUp} className="flex flex-col gap-3">
              <label
                htmlFor="email"
                className="text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]"
              >
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@school.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={authInputClass}
              />
              <label
                htmlFor="password"
                className="mt-1 text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]"
              >
                Password
                <span className="ml-1 font-normal text-[color:var(--color-ink-subtle)]">
                  (8+ characters)
                </span>
              </label>
              <input
                id="password"
                name="password"
                type="password"
                required
                autoComplete="new-password"
                minLength={8}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={authInputClass}
              />
              <PasswordStrength password={password} />
              <PasswordChecklist password={password} />
              <label
                htmlFor="confirm"
                className="mt-1 text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink-muted)]"
              >
                Confirm password
              </label>
              <input
                id="confirm"
                name="confirm"
                type="password"
                required
                autoComplete="new-password"
                minLength={8}
                placeholder="••••••••"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={authInputClass}
              />
              <PasswordMatchHint password={password} confirm={confirm} />
              <Button
                type="submit"
                size="md"
                loading={isPending}
                disabled={!email || password.length < 8 || password !== confirm}
                className="mt-1 w-full"
              >
                {isPending ? "Creating account" : "Create account"}
              </Button>
            </form>

            <AuthError message={error} attempt={attempt} />

            <div className="mt-2 text-center text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
              Already have an account?{" "}
              <Link
                href={`/auth/sign-in${next ? `?next=${encodeURIComponent(next)}` : ""}`}
                className="font-medium text-[color:var(--color-ink-muted)] hover:text-[color:var(--color-ink)]"
              >
                Sign in
              </Link>
            </div>
          </div>
        )}
      </ModeCrossfade>

      <AnimatePresence>
        {consentOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="signup-consent-title"
            aria-describedby="signup-consent-description"
            className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          >
            <button
              type="button"
              aria-label="Cancel"
              onClick={closeConsent}
              className="absolute inset-0 bg-black/40"
            />
            <motion.div
              ref={consentRef}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className="glass-strong relative z-10 flex w-full max-w-md flex-col gap-4 rounded-[var(--radius-lg)] p-6 shadow-[var(--shadow-card)]"
            >
              <h2
                id="signup-consent-title"
                className="text-[length:var(--text-lg)] font-semibold text-[color:var(--color-ink)]"
              >
                Before you create your account
              </h2>
              <p
                id="signup-consent-description"
                className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]"
              >
                You must be at least 13 to use Yen GPT. Please confirm and
                accept to continue.
              </p>
              <label className="flex items-start gap-2.5 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
                <input
                  ref={consentCheckboxRef}
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--mint-700)]"
                />
                <span>
                  I am 13 or older and I agree to the{" "}
                  <a
                    href="/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2 hover:text-[color:var(--color-ink)]"
                  >
                    Terms
                  </a>{" "}
                  and{" "}
                  <a
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2 hover:text-[color:var(--color-ink)]"
                  >
                    Privacy Policy
                  </a>
                  .
                </span>
              </label>
              <div className="flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={closeConsent}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!agreed}
                  onClick={doSignUp}
                >
                  Agree and continue
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
