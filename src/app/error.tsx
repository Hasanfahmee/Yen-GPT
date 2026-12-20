"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { SpotIllustration } from "@/components/ui/spot-illustration";

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
      <div className="glass flex w-full max-w-sm flex-col items-center gap-4 rounded-[var(--radius-lg)] p-[var(--space-8)] text-center">
        <SpotIllustration kind="sparkle" />
        <h1 className="text-[length:var(--text-lg)] font-semibold text-[color:var(--mint-900)]">
          That did not load.
        </h1>
        <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
          Not your fault. Something slipped on our side. Your work is not lost.
        </p>
        <Button onClick={() => retry()}>Try again</Button>
      </div>
    </div>
  );
}
