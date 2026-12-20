import { LinkButton } from "@/components/ui/button";

export default function ProofNotFound() {
  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-lg items-center px-4 py-10">
      <div className="glass w-full rounded-[var(--radius-lg)] p-6 sm:p-8">
        <p className="text-[length:var(--text-2xs)] font-semibold tracking-[0.14em] text-[color:var(--color-ink-subtle)] uppercase">
          Portfolio of proof
        </p>
        <h1 className="mt-3 text-[length:var(--text-xl)] font-semibold text-[color:var(--color-ink)]">
          This proof is unavailable
        </h1>
        <p className="mt-3 text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
          We couldn’t find a saved proof you can open. Return to your portfolio
          to choose another, or open a chat to save a new proof.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <LinkButton href="/portfolio" size="sm" className="min-h-11">
            Back to portfolio
          </LinkButton>
          <LinkButton
            href="/chat"
            variant="ghost"
            size="sm"
            className="min-h-11"
          >
            Open chat
          </LinkButton>
        </div>
      </div>
    </main>
  );
}
