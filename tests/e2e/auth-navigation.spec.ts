import { expect, test } from "@playwright/test";

test("sample choice survives the sign-in and sign-up route", async ({
  page,
}) => {
  await page.goto("/session/new?sample=ai-inequality");

  await expect(
    page.getByRole("heading", { name: "Welcome to Yen GPT" }),
  ).toBeVisible();
  let url = new URL(page.url());
  expect(url.pathname).toBe("/auth/sign-in");
  expect(url.searchParams.get("next")).toBe(
    "/session/new?sample=ai-inequality",
  );

  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(
    page.getByRole("heading", { name: "Create your account" }),
  ).toBeVisible();
  url = new URL(page.url());
  expect(url.pathname).toBe("/auth/sign-up");
  expect(url.searchParams.get("next")).toBe(
    "/session/new?sample=ai-inequality",
  );
});

test("malformed error text does not crash auth pages", async ({ page }) => {
  for (const path of ["sign-in", "sign-up"]) {
    await page.goto(`/auth/${path}?error=%25`);
    await expect(page.locator('main [role="alert"]')).toContainText("%");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});

test("real sign-in page hydrates controlled inputs and switches sign-in modes", async ({
  page,
}, testInfo) => {
  const diagnostics: string[] = [];
  const posts: string[] = [];
  page.on("pageerror", (error) =>
    diagnostics.push(`pageerror: ${error.message}`),
  );
  page.on("console", (message) => {
    if (message.type() === "error")
      diagnostics.push(`console: ${message.text()}`);
  });
  page.on("requestfailed", (request) =>
    diagnostics.push(
      `requestfailed: ${request.url()} ${request.failure()?.errorText}`,
    ),
  );
  page.on("response", (response) => {
    if (response.status() >= 400)
      diagnostics.push(`response: ${response.status()} ${response.url()}`);
  });
  await page.route("**/*", (route) => {
    if (route.request().method() === "POST") {
      posts.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  try {
    await page.goto("/auth/sign-in");
    const signIn = page.getByRole("button", { name: "Sign in", exact: true });
    await expect(signIn).toBeDisabled();
    await page
      .getByRole("textbox", { name: "Email", exact: true })
      .fill("fixture@example.test");
    await page
      .locator('input[type="password"]')
      .fill("local-only-hydration-test");
    await expect(signIn).toBeEnabled();
    await page.getByRole("button", { name: "Email me a code instead" }).click();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(
      page.getByRole("textbox", { name: "Email", exact: true }),
    ).toHaveValue("fixture@example.test");
    expect(posts).toEqual([]);
  } finally {
    await testInfo.attach("browser-diagnostics", {
      body: diagnostics.join("\n") || "No browser errors or failed requests.",
      contentType: "text/plain",
    });
  }
});

test("deferred auth client handles the first sign-in failure without losing form values", async ({
  page,
}) => {
  let attempts = 0;
  await page.route("**/*", (route) => {
    const request = route.request();
    if (request.url().includes("/auth/v1/token")) {
      if (request.method() === "OPTIONS")
        return route.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "POST, OPTIONS",
            "access-control-allow-headers": "*",
          },
        });
      attempts++;
      return route.fulfill({
        status: 400,
        headers: { "access-control-allow-origin": "*" },
        json: {
          code: "invalid_credentials",
          message: "Fixture sign-in rejected",
        },
      });
    }
    if (request.method() === "POST") return route.abort();
    return route.continue();
  });
  await page.goto("/auth/sign-in");
  const email = page.getByRole("textbox", { name: "Email", exact: true });
  const password = page.locator('input[type="password"]');
  await email.fill("fixture@example.test");
  await password.fill("fixture-password-only");
  expect(attempts).toBe(0);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Fixture sign-in rejected",
  );
  expect(attempts).toBe(1);
  await expect(email).toHaveValue("fixture@example.test");
  await expect(password).toHaveValue("fixture-password-only");
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeEnabled();
});
