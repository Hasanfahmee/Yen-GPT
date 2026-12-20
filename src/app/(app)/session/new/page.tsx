import { redirect } from "next/navigation";
import Link from "next/link";
import type { Metadata } from "next";

import { HeroItem, HeroReveal } from "@/components/onboarding/hero-reveal";
import { getSampleProblem } from "@/components/onboarding/sample-data";
import { getCurrentUser } from "@/lib/auth";

import { NewSessionForm } from "./new-session-form";

export const metadata: Metadata = { title: "New guided session" };

export default async function NewSessionPage({
  searchParams,
}: {
  searchParams: Promise<{ sample?: string | string[] }>;
}) {
  const { sample } = await searchParams;
  const sampleKey = typeof sample === "string" ? sample : undefined;
  const preset = getSampleProblem(sampleKey);
  const user = await getCurrentUser();
  if (!user) {
    const next = preset
      ? `/session/new?sample=${encodeURIComponent(preset.key)}`
      : "/session/new";
    redirect(`/auth/sign-in?next=${encodeURIComponent(next)}`);
  }

  return (
    <div className="mx-auto w-full max-w-[840px]">
      <HeroReveal>
        <HeroItem variant="fadeUp">
          <header className="mb-5 flex flex-col gap-2">
            <span className="text-[length:var(--text-2xs)] font-semibold tracking-[0.16em] text-[color:var(--lavender-800)] uppercase">
              Guided session
            </span>
            <h1 className="text-[length:var(--text-2xl)] leading-tight font-semibold tracking-[-0.025em] text-[color:var(--color-ink)]">
              Work through a question, step by step.
            </h1>
            <p className="max-w-[42rem] text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
              Tell Yen GPT what you are stuck on. It will guide you through five
              steps (what do you know, where is it hard, what could you try,
              find the principle, teach it back), then save a record of your
              reasoning. Hints are there if you ask. Answers are not.
            </p>
          </header>
          <div className="glass rounded-[var(--radius-lg)] p-4 sm:p-6">
            <NewSessionForm
              initialTopic={preset?.problem}
              initialIntention={preset?.intention}
              initialSubject={preset?.subject}
            />
          </div>
          <p className="mt-4 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            Want a more open conversation?{" "}
            <Link
              href="/chat"
              className="font-semibold text-[color:var(--mint-700)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
            >
              Start a chat
            </Link>
          </p>
        </HeroItem>
      </HeroReveal>
    </div>
  );
}
