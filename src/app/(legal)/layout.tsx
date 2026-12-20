import Link from "next/link";

export default function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-[var(--reading-max)] px-5 py-10 md:py-16">
      <header className="mb-10 flex items-center justify-between">
        <Link
          href="/"
          className="font-sans text-[length:var(--text-lg)] font-semibold tracking-tight text-[color:var(--mint-900)]"
        >
          Yen GPT
        </Link>
        <Link
          href="/"
          className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)] transition-colors hover:text-[color:var(--color-ink)]"
        >
          Back to Yen GPT
        </Link>
      </header>
      {children}
      <footer className="mt-12 flex items-center gap-4 border-t border-[color:var(--border-soft)] pt-5 text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
        <Link href="/privacy" className="hover:text-[color:var(--color-ink)]">
          Privacy
        </Link>
        <Link href="/terms" className="hover:text-[color:var(--color-ink)]">
          Terms
        </Link>
      </footer>
    </div>
  );
}
