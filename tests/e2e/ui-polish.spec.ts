import { test, expect } from "@playwright/test";

test("headings use the type scale and the keyboard skip link reaches content", async ({
  page,
}) => {
  await page.goto("/");
  const heading = page.getByRole("heading", { name: "Reason it through." });
  await expect(heading).toBeVisible();
  const sizes = await heading.evaluate((element) => ({
    heading: parseFloat(getComputedStyle(element).fontSize),
    body: parseFloat(getComputedStyle(document.body).fontSize),
  }));
  expect(sizes.heading).toBeGreaterThanOrEqual(36);
  expect(sizes.heading).toBeGreaterThan(sizes.body * 1.5);
  const skip = page.getByRole("link", { name: "Skip to content" });
  await skip.focus();
  await expect(skip).toBeInViewport();
  await skip.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  // The identity remains a plain wordmark, with no added logo mark.
  await expect(
    page.getByRole("link", { name: "Yen GPT", exact: true }).locator("svg"),
  ).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`public routes fit a narrow phone in ${colorScheme} mode`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const route of [
      "/",
      "/auth/sign-in",
      "/auth/sign-up",
      "/auth/forgot-password",
      "/privacy",
      "/terms",
    ]) {
      await page.goto(route);
      await expect(page.locator("main")).toBeVisible();
      const overflow = await page.evaluate(() => {
        const main = document.querySelector("main");
        return {
          document: document.documentElement.scrollWidth - innerWidth,
          main: main ? main.scrollWidth - main.clientWidth : 0,
        };
      });
      expect(
        overflow.document,
        `${route} document overflow`,
      ).toBeLessThanOrEqual(1);
      expect(overflow.main, `${route} content overflow`).toBeLessThanOrEqual(1);
      if (route === "/")
        await page.screenshot({
          path: testInfo.outputPath(`landing-${colorScheme}-mobile.png`),
        });
      if (colorScheme === "dark") {
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          "dark",
        );
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Reason it through." }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`landing-${colorScheme}-desktop.png`),
    });
    expect(errors).toEqual([]);
  });
}

test("reduced motion stops repeating decorative animation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const repeating = await page.evaluate(
    () =>
      Array.from(document.querySelectorAll("*")).filter((element) => {
        const style = getComputedStyle(element);
        return (
          style.animationName !== "none" &&
          style.animationIterationCount === "infinite"
        );
      }).length,
  );
  expect(repeating).toBe(0);
});
