import type { NextRequest } from "next/server";

import {
  COLLEGE_SOURCE_TYPES,
  isCollegeTopic,
  type CollegeSourceType,
} from "@/lib/college";
import { apiError } from "@/lib/server/api-error";
import { guardStudent } from "@/lib/server/college/guard";
import { searchCollege } from "@/lib/server/college/retrieve";
import { checkCustomLimit } from "@/lib/server/rate-limit";

export const maxDuration = 30;

const SEARCHES_PER_MINUTE = 30;

export async function GET(req: NextRequest) {
  const guard = await guardStudent();
  if (!guard.ok) return guard.response;

  const limit = await checkCustomLimit(
    `collegesearch:${guard.user.id}`,
    SEARCHES_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const params = req.nextUrl.searchParams;
  const q = (params.get("q") ?? "").trim().slice(0, 200);
  if (q.length < 2) return Response.json({ results: [] });

  const type = params.get("type");
  const topic = params.get("topic");
  const results = await searchCollege(q, {
    types: (COLLEGE_SOURCE_TYPES as readonly string[]).includes(type ?? "")
      ? [type as CollegeSourceType]
      : undefined,
    topic: isCollegeTopic(topic) ? topic : null,
  });
  return Response.json({ results });
}
