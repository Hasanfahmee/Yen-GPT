import { loadAdminAnalytics } from "@/lib/server/admin-analytics";
import { guardAdmin } from "@/lib/server/admin-guard";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";

export async function GET() {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;

  try {
    return Response.json(
      { usage: await loadAdminAnalytics() },
      {
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  } catch (error) {
    logEvent("admin_analytics_load_failed", { errorName: errorName(error) });
    return apiError(
      503,
      "analytics_unavailable",
      "Analytics couldn’t be loaded. Please try again.",
    );
  }
}
