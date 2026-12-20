import { chromium } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";

const base = process.env.PERF_BASE_URL ?? "http://127.0.0.1:3001";
const output = process.argv[2] ?? "/tmp/qualia-production-baseline.json";
const browser = await chromium.launch();
const results = [];
try {
  for (let run = 1; run <= 3; run++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await page.route("**/*", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    for (const route of ["/auth/sign-in", "/auth/sign-up"]) {
      const started = performance.now();
      await page.goto(base + route, { waitUntil: "domcontentloaded" });
      await page.locator("input[type=email]").waitFor();
      // React attaches these own properties only when the input is hydrated.
      await page.waitForFunction(() =>
        [...document.querySelectorAll("input[type=email]")].some((el) =>
          Object.keys(el).some((k) => k.startsWith("__reactProps$")),
        ),
      );
      const hydratedMs = performance.now() - started;
      if (route.endsWith("sign-in")) {
        await page.locator("input[type=email]").fill("fixture@example.test");
        await page.locator("input[type=password]").fill("local-only-test");
        await page
          .getByRole("button", { name: "Sign in", exact: true })
          .waitFor();
        if (
          !(await page
            .getByRole("button", { name: "Sign in", exact: true })
            .isEnabled())
        )
          throw new Error("Sign in did not hydrate");
      }
      await page.waitForLoadState("networkidle");
      const metrics = await page.evaluate(() => {
        const nav = performance.getEntriesByType("navigation")[0];
        const resources = performance.getEntriesByType("resource").map((r) => ({
          url: r.name,
          initiator: r.initiatorType,
          transferBytes: r.transferSize,
          encodedBytes: r.encodedBodySize,
          decodedBytes: r.decodedBodySize,
          durationMs: Math.round(r.duration),
        }));
        return {
          ttfbMs: Math.round(nav.responseStart - nav.startTime),
          domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
          resources,
        };
      });
      const scripts = metrics.resources.filter((r) =>
        new URL(r.url).pathname.endsWith(".js"),
      );
      results.push({
        run,
        route,
        hydratedMs: Math.round(hydratedMs),
        ttfbMs: metrics.ttfbMs,
        domContentLoadedMs: metrics.domContentLoadedMs,
        jsEncodedBytes: scripts.reduce((n, r) => n + r.encodedBytes, 0),
        jsTransferBytes: scripts.reduce((n, r) => n + r.transferBytes, 0),
        jsDecodedBytes: scripts.reduce((n, r) => n + r.decodedBytes, 0),
        scriptCount: scripts.length,
        largest: scripts
          .sort((a, b) => b.encodedBytes - a.encodedBytes)
          .slice(0, 8),
        resources: metrics.resources,
        errors: [...errors],
      });
    }
    await context.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  output,
  JSON.stringify(
    {
      base,
      measuredAt: new Date().toISOString(),
      conditions:
        "Production build, local Chromium, cache disabled, no throttling, fresh browser context per run, all POST blocked",
      results,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify(
    {
      output,
      results: results.map(
        ({
          resources: _resources,
          largest: _largest,
          errors: _errors,
          ...summary
        }) => summary,
      ),
    },
    null,
    2,
  ),
);
