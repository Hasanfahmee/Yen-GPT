import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  poweredByHeader: false,

  experimental: {
    cpus: 8,
  },

  serverExternalPackages: ["pino", "postgres", "unpdf"],

  outputFileTracingIncludes: {
    "/api/session/**": ["./src/lib/server/ai/prompts/*.md"],
    "/session/**": ["./src/lib/server/ai/prompts/*.md"],
    "/api/chat/**": ["./src/lib/server/ai/prompts/*.md"],
    "/chat/**": ["./src/lib/server/ai/prompts/*.md"],
    "/api/course/**": ["./src/lib/server/ai/prompts/*.md"],
  },

  async headers() {
    const base = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
      },
      {
        key: "Cross-Origin-Opener-Policy",
        value: "same-origin-allow-popups",
      },
      { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    ];
    if (isProd) {
      base.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
    }
    return [{ source: "/:path*", headers: base }];
  },
};

export default nextConfig;
