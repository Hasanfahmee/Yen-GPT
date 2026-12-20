"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type {
  AdminCourseEntry,
  AdminUsageSnapshot,
  GrantEntry,
} from "@/lib/server/admin";
import type { CourseInstructor } from "@/lib/server/courses";
import { fadeUp, staggerContainer } from "@/lib/motion";
const AdminOverview = lazy(() =>
  import("./admin-overview").then((module) => ({
    default: module.AdminOverview,
  })),
);

const sectionClass =
  "glass flex scroll-mt-24 flex-col gap-5 rounded-[var(--radius-lg)] p-4 sm:p-6";

const sectionHeadingClass =
  "text-[length:var(--text-lg)] font-semibold tracking-tight text-[color:var(--color-ink)]";

const inputClass =
  "h-11 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-strong)] px-3 text-[16px] text-[color:var(--color-ink)] placeholder:text-[color:var(--color-ink-subtle)] focus:ring-2 focus:ring-[color:var(--mint-700)] focus:outline-none disabled:opacity-60";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  return data?.error?.message ?? fallback;
}

export function AdminView({
  initialGrants,
  initialCourses,
}: {
  initialGrants: GrantEntry[];
  initialCourses: AdminCourseEntry[];
}) {
  const [grants, setGrants] = useState(initialGrants);
  const [courses, setCourses] = useState(initialCourses);
  const [tab, setTab] = useState<"management" | "analytics">("management");
  const [usage, setUsage] = useState<AdminUsageSnapshot | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [analyticsStale, setAnalyticsStale] = useState(false);
  const [managementError, setManagementError] = useState<string | null>(null);
  const [managementUpdated, setManagementUpdated] = useState<string | null>(
    null,
  );
  const analyticsRequest = useRef(false);
  const courseRevision = useRef(0);
  const managementRequest = useRef(false);
  const requests = useRef(new Set<AbortController>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const pendingRequests = requests.current;
    return () => {
      mounted.current = false;
      for (const controller of pendingRequests) controller.abort();
      pendingRequests.clear();
    };
  }, []);

  function notifyError(message: string) {
    if (mounted.current) toast.error(message);
  }
  function notifySuccess(message: string) {
    if (mounted.current) toast.success(message);
  }

  async function adminFetch(url: string, init?: RequestInit) {
    const controller = new AbortController();
    requests.current.add(controller);
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: controller.signal,
      });
      const body = await response.text();
      return new Response(response.status === 204 ? null : body, {
        status: response.status,
        headers: response.headers,
      });
    } catch (error) {
      if (controller.signal.aborted && mounted.current) {
        const write =
          init?.method && !["GET", "HEAD"].includes(init.method.toUpperCase());
        throw new Error(
          write
            ? "The request timed out. We couldn’t confirm whether the change was saved. Refresh management before trying again."
            : "The request timed out. Please try again.",
        );
      }
      throw error;
    } finally {
      window.clearTimeout(timer);
      requests.current.delete(controller);
    }
  }

  async function loadAnalytics() {
    if (analyticsRequest.current) return;
    analyticsRequest.current = true;
    const revision = courseRevision.current;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const response = await adminFetch("/api/admin/usage");
      if (!response.ok) throw new Error("analytics_failed");
      const data = (await response.json()) as { usage: AdminUsageSnapshot };
      if (!mounted.current) return;
      setUsage(data.usage);
      setAnalyticsStale(revision !== courseRevision.current);
    } catch {
      if (mounted.current)
        setAnalyticsError(
          usage
            ? "Analytics couldn’t be refreshed. Your previous snapshot is still shown."
            : "Analytics couldn’t be loaded. Management is still available.",
        );
    } finally {
      analyticsRequest.current = false;
      if (mounted.current) setAnalyticsLoading(false);
    }
  }

  function selectTab(next: "management" | "analytics") {
    setTab(next);
    if (next === "analytics" && !usage && !analyticsError) void loadAnalytics();
  }

  const [refreshing, setRefreshing] = useState(false);
  const [grantSearch, setGrantSearch] = useState("");
  const [grantStatus, setGrantStatus] = useState("all");
  const [courseSearch, setCourseSearch] = useState("");
  const [courseStatus, setCourseStatus] = useState("all");

  const [email, setEmail] = useState("");
  const [courseLimit, setCourseLimit] = useState(1);
  const [adding, setAdding] = useState(false);
  const [restoringGrantId, setRestoringGrantId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<GrantEntry | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<AdminCourseEntry | null>(
    null,
  );
  const [archiving, setArchiving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminCourseEntry | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);
  const [transferTarget, setTransferTarget] = useState<AdminCourseEntry | null>(
    null,
  );
  const [instructors, setInstructors] = useState<CourseInstructor[] | null>(
    null,
  );
  const [pickedMember, setPickedMember] = useState("");
  const [transferring, setTransferring] = useState(false);
  const transferRequest = useRef(0);

  const filteredGrants = grants.filter((grant) => {
    const status = grant.revoked
      ? "revoked"
      : grant.hasAccount
        ? "active"
        : "pending";
    return (
      (grantStatus === "all" || grantStatus === status) &&
      grant.email.toLowerCase().includes(grantSearch.trim().toLowerCase())
    );
  });
  const filteredCourses = courses.filter(
    (course) =>
      (courseStatus === "all" || courseStatus === course.status) &&
      `${course.title} ${course.ownerEmail}`
        .toLowerCase()
        .includes(courseSearch.trim().toLowerCase()),
  );

  async function refreshDashboard() {
    if (managementRequest.current) return;
    managementRequest.current = true;
    setRefreshing(true);
    setManagementError(null);
    setManagementUpdated(null);
    try {
      const response = await adminFetch("/api/admin/management");
      if (!response.ok) throw new Error("refresh_failed");
      const data = (await response.json()) as {
        grants: GrantEntry[];
        courses: AdminCourseEntry[];
      };
      if (!mounted.current) return;
      setGrants(data.grants);
      setCourses(data.courses);
      setManagementUpdated(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
    } catch {
      if (mounted.current)
        setManagementError(
          "Management couldn’t be refreshed. Your previous data is still shown.",
        );
    } finally {
      managementRequest.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }

  async function refreshGrants() {
    try {
      const res = await adminFetch("/api/admin/grants");
      if (!res.ok) throw new Error("refresh_failed");
      const data = (await res.json()) as { grants: GrantEntry[] };
      setGrants(data.grants);
    } catch {
      throw new Error(
        "The change was saved, but the professor list could not refresh. Reload this page to see the latest data.",
      );
    }
  }

  async function refreshCourses() {
    courseRevision.current++;
    if (usage) setAnalyticsStale(true);
    try {
      const res = await adminFetch("/api/admin/courses");
      if (!res.ok) throw new Error("refresh_failed");
      const data = (await res.json()) as {
        courses: AdminCourseEntry[];
      };
      setCourses(data.courses);
    } catch {
      throw new Error(
        "The change was saved, but the course list could not refresh. Reload this page to see the latest data.",
      );
    }
  }

  async function addGrant(e: React.FormEvent) {
    e.preventDefault();
    if (adding || email.trim().length === 0) return;
    setAdding(true);
    try {
      const res = await adminFetch("/api/admin/grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), courseLimit }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "Could not add that grant."));
      }
      setEmail("");
      setCourseLimit(1);
      await refreshGrants();
      notifySuccess("Professor access granted.");
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not add that grant.",
      );
    } finally {
      setAdding(false);
    }
  }

  async function restoreGrant(grant: GrantEntry) {
    if (restoringGrantId !== null) return;
    setRestoringGrantId(grant.id);
    try {
      const res = await adminFetch("/api/admin/grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: grant.email,
          courseLimit: grant.courseLimit,
        }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "Could not restore that grant."));
      }
      await refreshGrants();
      notifySuccess("Professor access restored.");
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not restore that grant.",
      );
    } finally {
      setRestoringGrantId(null);
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget || revoking) return;
    setRevoking(true);
    try {
      const res = await adminFetch("/api/admin/grants", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: revokeTarget.id }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "Could not revoke that grant."));
      }
      setRevokeTarget(null);
      await refreshGrants();
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not revoke that grant.",
      );
    } finally {
      setRevoking(false);
    }
  }

  async function openTransfer(course: AdminCourseEntry) {
    const request = ++transferRequest.current;
    setTransferTarget(course);
    setInstructors(null);
    setPickedMember("");
    try {
      const res = await adminFetch(
        `/api/admin/courses/transfer?courseId=${course.id}`,
      );
      if (!res.ok) {
        throw new Error(await readError(res, "Could not load instructors."));
      }
      const data = (await res.json()) as { instructors: CourseInstructor[] };
      if (request !== transferRequest.current) return;
      setInstructors(data.instructors);
      setPickedMember(data.instructors[0]?.memberId ?? "");
    } catch (err) {
      if (request !== transferRequest.current) return;
      setTransferTarget(null);
      notifyError(
        err instanceof Error ? err.message : "Could not load instructors.",
      );
    }
  }

  async function confirmTransfer() {
    if (!transferTarget || transferring || pickedMember === "") return;
    setTransferring(true);
    try {
      const res = await adminFetch("/api/admin/courses/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId: transferTarget.id,
          memberId: pickedMember,
        }),
      });
      if (!res.ok) {
        throw new Error(
          await readError(res, "Could not transfer that course."),
        );
      }
      const data = (await res.json()) as {
        newOwnerEmail: string;
        grantCreated: boolean;
        grantRevoked: boolean;
      };
      setTransferTarget(null);
      await Promise.all([refreshCourses(), refreshGrants()]);
      notifySuccess(
        data.grantRevoked
          ? `${data.newOwnerEmail} now owns it. Their professor access stays revoked.`
          : data.grantCreated
            ? `${data.newOwnerEmail} now owns it, and can create one course.`
            : `${data.newOwnerEmail} now owns it.`,
      );
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not transfer that course.",
      );
    } finally {
      setTransferring(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await adminFetch("/api/admin/courses", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deleteTarget.id }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "Could not delete that course."));
      }
      setDeleteTarget(null);
      await refreshCourses();
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not delete that course.",
      );
    } finally {
      setDeleting(false);
    }
  }

  async function confirmArchive() {
    if (!archiveTarget || archiving) return;
    setArchiving(true);
    const nextStatus =
      archiveTarget.status === "active" ? "archived" : "active";
    try {
      const res = await adminFetch("/api/admin/courses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: archiveTarget.id, status: nextStatus }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "Could not update that course."));
      }
      setArchiveTarget(null);
      await refreshCourses();
    } catch (err) {
      notifyError(
        err instanceof Error ? err.message : "Could not update that course.",
      );
    } finally {
      setArchiving(false);
    }
  }

  return (
    <motion.div
      variants={staggerContainer()}
      initial="hidden"
      animate="visible"
      className="mx-auto flex w-full max-w-[1120px] flex-col gap-6"
    >
      <motion.header
        variants={fadeUp}
        className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="flex flex-col gap-2">
          <p className="text-[length:var(--text-2xs)] font-semibold tracking-[0.18em] text-[color:var(--color-ink-subtle)] uppercase">
            Admin
          </p>
          <h1 className="text-[length:var(--text-2xl)] font-semibold tracking-[-0.035em] text-[color:var(--color-ink)]">
            Manage your platform.
          </h1>
          <p className="max-w-xl text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]">
            Manage professor access and courses, or open Analytics to review
            activity.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={refreshing}
          disabled={
            adding ||
            revoking ||
            archiving ||
            deleting ||
            transferring ||
            restoringGrantId !== null ||
            revokeTarget !== null ||
            archiveTarget !== null ||
            deleteTarget !== null ||
            transferTarget !== null
          }
          onClick={() => void refreshDashboard()}
          className={
            tab === "management"
              ? "self-start sm:shrink-0 sm:self-auto"
              : "hidden"
          }
        >
          {!refreshing && (
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              className="h-4 w-4"
            >
              <path
                d="M16.5 9a6.5 6.5 0 1 0-1.8 5.5M16.5 3.5V9H11"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          Refresh management
        </Button>
      </motion.header>

      <div
        role="tablist"
        aria-label="Admin views"
        className="flex gap-1 self-start rounded-[var(--radius-md)] bg-[color:var(--surface-2)] p-1"
      >
        {(["management", "analytics"] as const).map((view, index) => (
          <button
            key={view}
            type="button"
            role="tab"
            id={`admin-tab-${view}`}
            aria-selected={tab === view}
            aria-controls={`admin-panel-${view}`}
            tabIndex={tab === view ? 0 : -1}
            onClick={() => selectTab(view)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "management"
                  : event.key === "End"
                    ? "analytics"
                    : index === 0
                      ? "analytics"
                      : "management";
              selectTab(next);
              document.getElementById(`admin-tab-${next}`)?.focus();
            }}
            className={`min-h-11 rounded-[var(--radius-sm)] px-5 text-[length:var(--text-sm)] font-medium focus-visible:outline-2 focus-visible:outline-[var(--mint-700)] ${tab === view ? "bg-[color:var(--button-bg)] font-semibold text-[color:var(--button-ink)] shadow-sm" : "text-[var(--color-ink-muted)]"}`}
          >
            {view === "management" ? "Management" : "Analytics"}
          </button>
        ))}
      </div>
      <div
        id="admin-panel-analytics"
        role="tabpanel"
        aria-labelledby="admin-tab-analytics"
        hidden={tab !== "analytics"}
        aria-busy={analyticsLoading}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[length:var(--text-xs)] text-[var(--color-ink-muted)]">
              Weekly trends and platform totals.
              {usage && (
                <span className="block">
                  Updated{" "}
                  <time dateTime={usage.generatedAt}>
                    {new Intl.DateTimeFormat("en-GB", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "UTC",
                    }).format(new Date(usage.generatedAt))}{" "}
                    UTC
                  </time>
                </span>
              )}
            </p>
            <Button
              variant="secondary"
              size="sm"
              loading={analyticsLoading}
              onClick={() => void loadAnalytics()}
            >
              Refresh analytics
            </Button>
          </div>
          {analyticsStale && (
            <p
              role="status"
              className="text-[length:var(--text-xs)] text-[var(--color-ink-muted)]"
            >
              Courses have changed. Refresh analytics to update this snapshot.
            </p>
          )}
          {analyticsError && (
            <div role="alert" className={sectionClass}>
              <p>{analyticsError}</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void loadAnalytics()}
              >
                Retry analytics
              </Button>
            </div>
          )}
          {analyticsLoading && (
            <p role="status" className="py-6 text-[var(--color-ink-muted)]">
              Loading analytics…
            </p>
          )}
          {usage && (
            <Suspense fallback={<p role="status">Preparing charts…</p>}>
              <AdminOverview usage={usage} />
            </Suspense>
          )}
        </div>
      </div>
      <div
        id="admin-panel-management"
        role="tabpanel"
        aria-labelledby="admin-tab-management"
        hidden={tab !== "management"}
        aria-busy={refreshing}
      >
        <div className="flex flex-col gap-6">
          {managementUpdated && (
            <p
              role="status"
              className="text-[length:var(--text-xs)] text-[var(--color-ink-muted)]"
            >
              Management updated at {managementUpdated}.
            </p>
          )}
          {managementError && (
            <div role="alert" className={sectionClass}>
              <p>{managementError}</p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void refreshDashboard()}
              >
                Retry management
              </Button>
            </div>
          )}
          <motion.section
            variants={fadeUp}
            id="admin-grants"
            aria-labelledby="admin-grants-heading"
            className={sectionClass}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="admin-grants-heading" className={sectionHeadingClass}>
                Professor access
              </h2>
              <span className="rounded-full bg-[color:var(--surface-2)] px-3 py-1 text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
                {grants.length} {grants.length === 1 ? "grant" : "grants"}
              </span>
            </div>
            <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              Granted emails can create courses, upload materials, and invite
              students. The limit is how many active courses that email can run
              at once.
            </p>
            <form
              onSubmit={(e) => void addGrant(e)}
              aria-busy={adding}
              className="grid gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-soft)] p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
            >
              <label
                htmlFor="admin-grant-email"
                className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)] sm:col-start-1 sm:row-start-1"
              >
                Professor email
              </label>
              <input
                id="admin-grant-email"
                type="email"
                required
                disabled={adding || refreshing}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="professor@university.edu"
                className={`${inputClass} w-full min-w-0 sm:col-start-1 sm:row-start-2`}
              />
              <label
                htmlFor="admin-grant-limit"
                className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)] sm:col-start-2 sm:row-start-1"
              >
                Course limit
              </label>
              <select
                id="admin-grant-limit"
                value={courseLimit}
                disabled={adding || refreshing}
                onChange={(e) => setCourseLimit(Number(e.target.value))}
                className={`${inputClass} field-select w-full min-w-0 sm:col-start-2 sm:row-start-2 sm:w-32`}
              >
                {[1, 2, 3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? "course" : "courses"}
                  </option>
                ))}
              </select>
              <Button
                type="submit"
                size="md"
                loading={adding}
                disabled={refreshing || email.trim().length === 0}
                className="w-full sm:col-start-3 sm:row-start-2 sm:w-auto"
              >
                Grant access
              </Button>
            </form>

            {grants.length > 0 && (
              <ListFilters
                searchLabel="Search professors"
                placeholder="Search by email"
                search={grantSearch}
                onSearch={setGrantSearch}
                statusLabel="Professor status"
                status={grantStatus}
                onStatus={setGrantStatus}
                options={[
                  ["all", "All statuses"],
                  ["active", "Active"],
                  ["pending", "Awaiting sign-in"],
                  ["revoked", "Revoked"],
                ]}
                count={filteredGrants.length}
                total={grants.length}
                noun="professors"
              />
            )}

            {grants.length === 0 ? (
              <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                No professors yet. Grant the first email above.
              </p>
            ) : filteredGrants.length === 0 ? (
              <EmptySearch
                noun="professors"
                onClear={() => {
                  setGrantSearch("");
                  setGrantStatus("all");
                }}
              />
            ) : (
              <ul className="flex flex-col divide-y divide-[color:var(--border-soft)]">
                {filteredGrants.map((g) => (
                  <li
                    key={g.id}
                    className="flex flex-col gap-3 py-4 first:pt-1 last:pb-1 sm:flex-row sm:items-center"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-[length:var(--text-xs)] font-medium break-all text-[color:var(--color-ink)]">
                        {g.email}
                      </span>
                      <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                        {g.activeCourses} of {g.courseLimit}{" "}
                        {g.courseLimit === 1 ? "course" : "courses"} active
                      </span>
                    </span>
                    <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                      <StatusPill
                        label={
                          g.revoked
                            ? "Revoked"
                            : g.hasAccount
                              ? "Active"
                              : "Awaiting sign-in"
                        }
                        tone={
                          g.revoked
                            ? "muted"
                            : g.hasAccount
                              ? "good"
                              : "waiting"
                        }
                      />
                      {g.revoked ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={restoringGrantId === g.id}
                          disabled={refreshing || restoringGrantId !== null}
                          aria-label={`Restore professor access for ${g.email}`}
                          onClick={() => void restoreGrant(g)}
                        >
                          Restore
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Revoke professor access for ${g.email}`}
                          disabled={refreshing}
                          onClick={() => setRevokeTarget(g)}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>

          <motion.section
            variants={fadeUp}
            id="admin-courses"
            aria-labelledby="admin-courses-heading"
            className={sectionClass}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="admin-courses-heading" className={sectionHeadingClass}>
                Courses
              </h2>
              <span className="rounded-full bg-[color:var(--surface-2)] px-3 py-1 text-[length:var(--text-2xs)] text-[color:var(--color-ink-muted)]">
                {courses.length} {courses.length === 1 ? "course" : "courses"}
              </span>
            </div>
            <p className="text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              Find a course, manage its availability, or transfer ownership.
              {courses.length >= 200 &&
                " Showing the 200 most recently created courses. Search applies to this list."}
            </p>
            {courses.length > 0 && (
              <ListFilters
                searchLabel="Search courses"
                placeholder="Search by course or owner email"
                search={courseSearch}
                onSearch={setCourseSearch}
                statusLabel="Course status"
                status={courseStatus}
                onStatus={setCourseStatus}
                options={[
                  ["all", "All statuses"],
                  ["active", "Active"],
                  ["archived", "Archived"],
                ]}
                count={filteredCourses.length}
                total={courses.length}
                noun="courses"
              />
            )}
            {courses.length === 0 ? (
              <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-subtle)]">
                No courses yet. They appear here as professors create them.
              </p>
            ) : filteredCourses.length === 0 ? (
              <EmptySearch
                noun="courses"
                onClear={() => {
                  setCourseSearch("");
                  setCourseStatus("all");
                }}
              />
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {filteredCourses.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[color:var(--border-soft)] bg-[color:var(--surface-2)] p-4"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-[length:var(--text-sm)] font-semibold [overflow-wrap:anywhere] text-[color:var(--color-ink)]">
                        {c.title}
                      </span>
                      <span className="text-[length:var(--text-2xs)] break-all text-[color:var(--color-ink-subtle)]">
                        {c.ownerEmail}
                      </span>
                    </span>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--border-soft)] pt-3">
                      <span className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
                        {c.memberCount} members &middot; {c.materialCount} files
                        &middot; {formatBytes(c.materialBytes)}
                      </span>
                      <StatusPill
                        label={c.status === "active" ? "Active" : "Archived"}
                        tone={c.status === "active" ? "good" : "muted"}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`${c.status === "active" ? "Archive" : "Reactivate"} ${c.title}`}
                        disabled={refreshing}
                        onClick={() => setArchiveTarget(c)}
                      >
                        {c.status === "active" ? "Archive" : "Reactivate"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Transfer ${c.title}`}
                        disabled={refreshing}
                        onClick={() => void openTransfer(c)}
                      >
                        Transfer
                      </Button>
                      {c.status === "archived" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${c.title}`}
                          disabled={refreshing}
                          onClick={() => setDeleteTarget(c)}
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>
        </div>
      </div>

      <ConfirmDialog
        open={revokeTarget !== null}
        title="Revoke professor access?"
        description={
          <p>
            <span className="break-all">{revokeTarget?.email}</span> will no
            longer be able to create courses. Their existing courses stay live
            until you archive them.
          </p>
        }
        confirmLabel="Revoke access"
        busy={revoking}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => {
          if (!revoking) setRevokeTarget(null);
        }}
      />

      <ConfirmDialog
        open={archiveTarget !== null}
        title={
          archiveTarget?.status === "active"
            ? "Archive this course?"
            : "Reactivate this course?"
        }
        description={
          archiveTarget?.status === "active" ? (
            <p>
              Students lose access to {archiveTarget?.title} until it is
              reactivated. Materials and chats are kept.
            </p>
          ) : (
            <p>{archiveTarget?.title} becomes visible to its students again.</p>
          )
        }
        confirmLabel={
          archiveTarget?.status === "active" ? "Archive course" : "Reactivate"
        }
        busy={archiving}
        onConfirm={() => void confirmArchive()}
        onCancel={() => {
          if (!archiving) setArchiveTarget(null);
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this course for good?"
        description={
          <>
            <p>
              {deleteTarget?.title} and everything in it goes:{" "}
              {deleteTarget?.materialCount} uploaded{" "}
              {deleteTarget?.materialCount === 1 ? "file" : "files"}, every chat
              and reading session, and all {deleteTarget?.memberCount}{" "}
              memberships.
            </p>
            <p className="mt-3">
              <span className="break-all">{deleteTarget?.ownerEmail}</span> is
              not warned, and nothing about this can be undone.
            </p>
          </>
        }
        confirmLabel="Delete permanently"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />

      <ConfirmDialog
        open={transferTarget !== null}
        title="Hand this course to another instructor?"
        description={
          instructors === null ? (
            <p>Loading instructors...</p>
          ) : instructors.length === 0 ? (
            <p>
              {transferTarget?.title} has no other instructor to hand it to. Its
              owner needs to make someone an instructor first.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <p>
                <span className="break-all">{transferTarget?.ownerEmail}</span>{" "}
                stays on as an instructor and keeps access. Ownership, and one
                slot of their create-a-course allowance, moves to whoever you
                pick.
              </p>
              <label
                htmlFor="admin-transfer-member"
                className="text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-subtle)]"
              >
                New owner
              </label>
              <select
                id="admin-transfer-member"
                value={pickedMember}
                disabled={transferring}
                onChange={(e) => setPickedMember(e.target.value)}
                className={inputClass}
              >
                {instructors.map((i) => (
                  <option key={i.memberId} value={i.memberId}>
                    {i.displayName ? `${i.displayName} (${i.email})` : i.email}
                  </option>
                ))}
              </select>
            </div>
          )
        }
        confirmLabel="Transfer course"
        busy={transferring}
        confirmDisabled={instructors === null || pickedMember === ""}
        onConfirm={() => void confirmTransfer()}
        onCancel={() => {
          if (!transferring) {
            transferRequest.current += 1;
            setTransferTarget(null);
          }
        }}
      />
    </motion.div>
  );
}

function ListFilters({
  searchLabel,
  placeholder,
  search,
  onSearch,
  statusLabel,
  status,
  onStatus,
  options,
  count,
  total,
  noun,
}: {
  searchLabel: string;
  placeholder: string;
  search: string;
  onSearch: (value: string) => void;
  statusLabel: string;
  status: string;
  onStatus: (value: string) => void;
  options: [string, string][];
  count: number;
  total: number;
  noun: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <label className="flex min-w-0 flex-col gap-1.5 text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-muted)]">
          {searchLabel}
          <input
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder={placeholder}
            className={`${inputClass} w-full min-w-0`}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-[length:var(--text-2xs)] font-medium text-[color:var(--color-ink-muted)]">
          {statusLabel}
          <select
            value={status}
            onChange={(event) => onStatus(event.target.value)}
            className={`${inputClass} field-select w-full sm:min-w-44`}
          >
            {options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p
        role="status"
        className="text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]"
      >
        Showing {count} of {total} {noun}
      </p>
    </div>
  );
}

function EmptySearch({ noun, onClear }: { noun: string; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[var(--radius-md)] border border-dashed border-[color:var(--border-soft)] px-4 py-8 text-center">
      <p className="text-[length:var(--text-sm)] text-[color:var(--color-ink-muted)]">
        No {noun} match these filters.
      </p>
      <Button type="button" variant="secondary" size="sm" onClick={onClear}>
        Clear filters
      </Button>
    </div>
  );
}

function StatusPill({
  label,
  tone,
}: {
  label: string;
  tone: "good" | "waiting" | "muted";
}) {
  const toneClass =
    tone === "good"
      ? "bg-[color:var(--mint-100)] text-[color:var(--mint-700)]"
      : tone === "waiting"
        ? "bg-[color:var(--lavender-100)] text-[color:var(--lavender-800)]"
        : "bg-[color:var(--surface-2)] text-[color:var(--color-ink-subtle)]";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[length:var(--text-2xs)] font-semibold ${toneClass}`}
    >
      {label}
    </span>
  );
}
