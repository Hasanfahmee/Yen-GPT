import { Skeleton } from "@/components/ui/skeleton";

export default function SessionLoading() {
  return (
    <div className="mx-auto w-full max-w-[720px]">
      <div className="glass flex flex-col gap-6 rounded-[var(--radius-lg)] p-[var(--space-6)] sm:p-[var(--space-8)]">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-28 rounded-full" />
          <Skeleton className="h-9 w-3/4" />
          <Skeleton className="h-4 w-[92%]" />
          <Skeleton className="h-4 w-[60%]" />
        </div>

        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-[120px] w-full rounded-[var(--radius-md)]" />
        </div>

        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <div className="flex flex-col gap-2">
            <Skeleton className="h-16 w-full rounded-[var(--radius-md)]" />
            <Skeleton className="h-16 w-full rounded-[var(--radius-md)]" />
            <Skeleton className="h-16 w-full rounded-[var(--radius-md)]" />
          </div>
        </div>

        <Skeleton className="h-11 w-40 self-start rounded-[var(--radius-md)]" />
      </div>
    </div>
  );
}
