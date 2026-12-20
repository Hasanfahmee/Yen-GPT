export default function ProofLoading() {
  return (
    <main
      aria-busy="true"
      aria-label="Loading proof"
      className="mx-auto w-full max-w-[840px] px-4 py-5 sm:px-8 sm:py-8"
    >
      <p
        role="status"
        className="mb-6 text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]"
      >
        Opening your proof…
      </p>
      <div
        aria-hidden="true"
        className="glass space-y-8 rounded-[var(--radius-lg)] p-5 sm:p-8"
      >
        <div className="space-y-4 border-b border-[color:var(--border-soft)] pb-6">
          <div className="h-3 w-36 rounded bg-[color:var(--surface-soft)]" />
          <div className="h-9 w-4/5 rounded bg-[color:var(--surface-soft)]" />
          <div className="h-3 w-48 rounded bg-[color:var(--surface-soft)]" />
        </div>
        {[0, 1, 2].map((index) => (
          <div key={index} className="space-y-3">
            <div className="h-4 w-40 rounded bg-[color:var(--surface-soft)]" />
            <div className="h-3 w-full rounded bg-[color:var(--surface-soft)]" />
            <div className="h-3 w-3/4 rounded bg-[color:var(--surface-soft)]" />
          </div>
        ))}
      </div>
    </main>
  );
}
