import { listAllCoursesForAdmin, listGrants } from "@/lib/server/admin";
import { guardAdmin } from "@/lib/server/admin-guard";
import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";

export async function GET() {
  const guard = await guardAdmin();
  if (!guard.ok) return guard.response;

  try {
    const [grants, courses] = await Promise.all([
      listGrants(),
      listAllCoursesForAdmin(),
    ]);
    return Response.json(
      { grants, courses },
      {
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  } catch (error) {
    logEvent("admin_management_load_failed", { errorName: errorName(error) });
    return apiError(
      503,
      "admin_unavailable",
      "Management couldn’t be loaded. Please try again.",
    );
  }
}
