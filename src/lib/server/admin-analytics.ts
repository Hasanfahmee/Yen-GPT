import {
  adminUsageSnapshot,
  type AdminUsageSnapshot,
} from "@/lib/server/admin";

let pendingSnapshot: Promise<AdminUsageSnapshot> | null = null;

// Share only overlapping reads in this process. A later refresh always reads
// fresh data; failures clear the pending read so the next request can retry.
// Callers must authorize the admin before starting or joining this work.
export function loadAdminAnalytics(): Promise<AdminUsageSnapshot> {
  if (pendingSnapshot) return pendingSnapshot;
  const pending = adminUsageSnapshot().finally(() => {
    if (pendingSnapshot === pending) pendingSnapshot = null;
  });
  pendingSnapshot = pending;
  return pending;
}
