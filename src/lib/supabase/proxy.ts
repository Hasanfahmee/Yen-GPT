import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { bucketForPath, checkRateLimit } from "@/lib/server/rate-limit";
import { apiError } from "@/lib/server/api-error";
import { logEvent } from "@/lib/server/audit";

function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const supabaseWss = supabase.replace(/^https:/, "wss:");
  const connect = ["'self'", supabase, supabaseWss].filter(Boolean).join(" ");
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'self' https://tally.so",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'` +
      ` https://tally.so https://va.vercel-scripts.com 'unsafe-inline'` +
      (isDev ? " 'unsafe-eval'" : ""),
    `connect-src ${connect}`,
  ].join("; ");
}

export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce);
  request.headers.set("x-nonce", nonce);
  request.headers.set("Content-Security-Policy", csp);

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getClaims verifies the JWT locally via WebCrypto when the project uses
  // asymmetric signing keys, and falls back to a getUser-style server call
  // when it does not. Either way it is never slower than getUser.
  const { data: claimsData } = await supabase.auth.getClaims();
  const userId =
    typeof claimsData?.claims?.sub === "string" ? claimsData.claims.sub : null;

  // Rate limit per user, not per IP. A lecture theatre of students shares one
  // NAT address, so IP keying counted the whole cohort as a single client and
  // locked all of them out together. Unauthenticated traffic has no user to
  // key on, so it stays on IP.
  const forwardedFor = request.headers.get("x-forwarded-for");
  const forwardedList = forwardedFor
    ?.split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const ip =
    request.headers.get("x-real-ip") ||
    forwardedList?.[forwardedList.length - 1] ||
    "local";
  const bucket = bucketForPath(pathname, request.method);
  const rateKey =
    userId && bucket !== "auth"
      ? `${bucket}:u:${userId}`
      : `${bucket}:ip:${ip}`;
  const verdict = await checkRateLimit(rateKey, bucket);
  if (!verdict.allowed) {
    logEvent("rate_limit_exceeded", { bucket, status: 429 });
    return apiError(429, "rate_limited", undefined, {
      retryAfterSeconds: verdict.retryAfterSeconds,
    });
  }

  const isPublic =
    pathname === "/" ||
    pathname === "/privacy" ||
    pathname === "/terms" ||
    pathname === "/api/health" ||
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/auth") ||
    pathname.startsWith("/p/") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon");

  if (!userId && !isPublic) {
    if (pathname.startsWith("/api")) {
      return apiError(401, "unauthorized");
    }
    const url = request.nextUrl.clone();
    url.pathname = "/auth/sign-in";
    url.search = "";
    url.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(url);
  }

  response.headers.set("Content-Security-Policy", csp);
  return response;
}
