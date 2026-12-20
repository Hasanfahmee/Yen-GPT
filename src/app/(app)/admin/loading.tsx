import { ShellContent } from "@/components/shell/app-shell";

export default function AdminLoading() {
  return (
    <ShellContent>
      <div
        role="status"
        aria-label="Loading admin dashboard"
        className="mx-auto w-full max-w-[1120px] space-y-6"
      >
        <span className="sr-only">Loading admin dashboard…</span>
        <div aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
          <div className="space-y-3">
            <div className="h-4 w-16 rounded bg-[color:var(--surface-2)]" />
            <div className="h-9 w-3/4 max-w-md rounded bg-[color:var(--surface-2)]" />
            <div className="h-4 w-full max-w-lg rounded bg-[color:var(--surface-2)]" />
          </div>
          <div className="space-y-6 rounded-[var(--radius-lg)] border border-[color:var(--border-soft)] bg-[color:var(--surface-1)] p-5 sm:p-6">
            <div className="h-6 w-48 rounded bg-[color:var(--surface-2)]" />
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((item) => (
                <div
                  key={item}
                  className="h-16 rounded-xl bg-[color:var(--surface-2)]"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </ShellContent>
  );
}
