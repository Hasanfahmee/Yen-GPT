import { Skeleton } from "@/components/ui/skeleton";

export default function CourseLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-24 rounded-full" />
        <Skeleton className="h-9 w-2/3" />
      </div>
      <Skeleton className="h-10 w-80 max-w-full rounded-full" />
      <div className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-12 w-full rounded-[var(--radius-md)]" />
        <Skeleton className="h-24 w-full rounded-[var(--radius-md)]" />
      </div>
      <div className="glass flex flex-col gap-4 rounded-[var(--radius-lg)] p-[var(--space-6)]">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-11 w-full rounded-[var(--radius-md)]" />
      </div>
    </div>
  );
}
