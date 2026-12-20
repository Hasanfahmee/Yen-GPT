import { expect, test, type Page } from "@playwright/test";
import { uiBundle, uiStyles } from "../ui/build";

const grants = [
  {
    id: "grant-active",
    email: "alexandra.research.and.teaching@university.example.test",
    courseLimit: 8,
    note: null,
    revoked: false,
    hasAccount: true,
    activeCourses: 3,
    createdAt: "2026-09-20T00:00:00Z",
  },
  {
    id: "grant-pending",
    email: "new.professor@example.test",
    courseLimit: 2,
    note: null,
    revoked: false,
    hasAccount: false,
    activeCourses: 0,
    createdAt: "2026-09-21T00:00:00Z",
  },
  {
    id: "grant-revoked",
    email: "retired.professor@example.test",
    courseLimit: 1,
    note: null,
    revoked: true,
    hasAccount: true,
    activeCourses: 1,
    createdAt: "2026-09-19T00:00:00Z",
  },
];
const courses = [
  {
    id: "course-active",
    title:
      "Environmental evidence and the interpretation of complex urban temperature measurements",
    status: "active",
    ownerEmail: grants[0].email,
    memberCount: 128,
    materialCount: 12,
    materialBytes: 41943040,
    createdAt: "2026-09-21T00:00:00Z",
  },
  {
    id: "course-archived",
    title: "Archived philosophy seminar",
    status: "archived",
    ownerEmail: grants[2].email,
    memberCount: 6,
    materialCount: 2,
    materialBytes: 10240,
    createdAt: "2026-09-19T00:00:00Z",
  },
  {
    id: "course-empty",
    title: "New evidence workshop",
    status: "active",
    ownerEmail: grants[1].email,
    memberCount: 0,
    materialCount: 0,
    materialBytes: 0,
    createdAt: "2026-09-22T00:00:00Z",
  },
];
const totals = {
  aiRequests: 146,
  tokens: 98500,
  activeUsers: 32,
  messages: 284,
};
const usage = {
  aiCallsToday: 12,
  tokensToday: 7200,
  activeUsersToday: 9,
  messagesToday: 24,
  totalUsers: 182,
  newUsersThisWeek: 12,
  totalChats: 463,
  courseChats: 328,
  totalSessions: 84,
  completedSessions: 51,
  activeCourses: 2,
  courseMembers: 134,
  courseStorageBytes: 41953280,
  chatStorageBytes: 12582912,
  generatedAt: "2026-09-26T12:00:00Z",
  week: {
    start: "2026-09-21T00:00:00Z",
    end: "2026-09-28T00:00:00Z",
    comparisonEnd: "2026-09-19T12:00:00Z",
    current: totals,
    previous: {
      aiRequests: 100,
      tokens: 100000,
      activeUsers: 24,
      messages: 240,
    },
    days: [32, 25, 41, 16, 20, 12, 0].map((count, index) => ({
      date: `2026-09-${21 + index}`,
      aiRequests: count,
      tokens: count * 675,
      activeUsers: count ? Math.round(count / 2) : 0,
      messages: count * 2,
      isFuture: index === 6,
    })),
  },
};
async function setup(page: Page, customUsage = usage) {
  await page.route("https://ui.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><body><div id="app"></div></body></html>',
    }),
  );
  await page.goto("https://ui.test/admin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addStyleTag({ content: await uiStyles() });
  await page.addScriptTag({ content: await uiBundle() });
  await page.route("**/api/admin/usage", (route) =>
    route.fulfill({ json: { usage: customUsage } }),
  );
  await page.evaluate((props) => window.__renderAdmin(props), {
    initialGrants: grants,
    initialCourses: courses,
  });
  await expect(
    page.getByRole("heading", { name: "Professor access", exact: true }),
  ).toBeVisible();
}

for (const theme of ["light", "dark"])
  for (const width of [390, 1280]) {
    test(`admin dashboard fits ${theme} at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await setup(page);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.classList.toggle("dark", theme === "dark");
      }, theme);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(1);
      await expect
        .poll(() =>
          page
            .getByRole("heading", { name: "Professor access", exact: true })
            .evaluate((el) => {
              let opacity = 1;
              for (
                let node: Element | null = el;
                node;
                node = node.parentElement
              )
                opacity *= Number(getComputedStyle(node).opacity);
              return opacity;
            }),
        )
        .toBe(1);
      await page.screenshot({
        path: testInfo.outputPath(`admin-dashboard-${theme}-${width}.png`),
        fullPage: true,
      });
      await page.getByRole("tab", { name: "Analytics", exact: true }).click();
      await expect(
        page.getByRole("heading", { name: "This week at a glance" }),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        )
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: testInfo.outputPath(`admin-analytics-${theme}-${width}.png`),
        fullPage: true,
      });
      if (width === 1280) {
        await page
          .getByRole("region", { name: "This week at a glance", exact: true })
          .screenshot({
            path: testInfo.outputPath(`admin-overview-${theme}-${width}.png`),
          });
      }
    });
  }

test("professor and course filters narrow independently and recover from no matches", async ({
  page,
}) => {
  await setup(page);
  const professors = page.getByRole("region", {
    name: "Professor access",
    exact: true,
  });
  const courseRegion = page.getByRole("region", {
    name: "Courses",
    exact: true,
  });
  await page
    .getByRole("searchbox", { name: "Search professors" })
    .fill("new.professor");
  await expect(
    professors.getByText(grants[1].email, { exact: true }),
  ).toBeVisible();
  await expect(
    professors.getByText(grants[0].email, { exact: true }),
  ).not.toBeAttached();
  await page.getByRole("searchbox", { name: "Search professors" }).fill("");
  await page
    .getByRole("combobox", { name: "Professor status" })
    .selectOption("revoked");
  await expect(
    professors.getByText(grants[2].email, { exact: true }),
  ).toBeVisible();
  await expect(
    professors.getByText(grants[0].email, { exact: true }),
  ).not.toBeAttached();
  await page
    .getByRole("searchbox", { name: "Search courses" })
    .fill("no matching course");
  await expect(
    courseRegion.getByText(courses[0].title, { exact: true }),
  ).not.toBeAttached();
  await page.getByRole("searchbox", { name: "Search courses" }).fill("");
  await page
    .getByRole("combobox", { name: "Course status" })
    .selectOption("archived");
  await expect(
    courseRegion.getByText(courses[1].title, { exact: true }),
  ).toBeVisible();
  await expect(
    courseRegion.getByText(courses[0].title, { exact: true }),
  ).not.toBeAttached();
  await page
    .getByRole("combobox", { name: "Course status" })
    .selectOption("all");
  await expect(
    courseRegion.getByText(courses[0].title, { exact: true }),
  ).toBeVisible();
});

test("destructive action waits for confirmation and a failed request preserves the course", async ({
  page,
}) => {
  await setup(page);
  let writes = 0;
  await page.route("**/api/admin/courses", async (route) => {
    writes++;
    await route.fulfill({
      status: 503,
      json: { error: { message: "Fixture service unavailable. Try again." } },
    });
  });
  const trigger = page.getByRole("button", {
    name: `Archive ${courses[0].title}`,
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("alertdialog", {
    name: "Archive this course?",
  });
  await expect(dialog).toBeVisible();
  expect(writes).toBe(0);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(writes).toBe(0);
  await trigger.click();
  await dialog
    .getByRole("button", { name: "Archive course", exact: true })
    .click();
  await expect(
    page.getByText("Fixture service unavailable. Try again.", { exact: true }),
  ).toBeVisible();
  expect(writes).toBe(1);
  await expect(trigger).toBeAttached();
  await expect(
    dialog.getByRole("button", { name: "Archive course", exact: true }),
  ).toBeEnabled();
});

test("dashboard refresh is explicit, reads current data, and recovers after failure", async ({
  page,
}) => {
  await page.clock.install();
  let courseReads = 0;
  await setup(page);
  await page.route("**/api/admin/management", async (route) => {
    expect(route.request().method()).toBe("GET");
    courseReads++;
    if (courseReads === 1)
      await route.fulfill({
        status: 503,
        json: { error: { message: "Fixture refresh failed" } },
      });
    else
      await route.fulfill({
        json: {
          courses: [
            ...courses,
            {
              ...courses[2],
              id: "course-refreshed",
              title: "Refreshed fixture course",
            },
          ],
          grants,
        },
      });
  });
  expect(courseReads).toBe(0);
  const refresh = page.getByRole("button", { name: "Refresh management" });
  await refresh.click();
  await expect.poll(() => courseReads).toBe(1);
  await expect(refresh).toBeEnabled();
  await expect(page.getByText(courses[0].title, { exact: true })).toBeVisible();
  await refresh.click();
  await expect(
    page.getByText("Refreshed fixture course", { exact: true }),
  ).toBeVisible();
  expect(courseReads).toBe(2);
  await expect(
    page.getByRole("status").filter({ hasText: /Management updated at/ }),
  ).toBeVisible();
  await page.clock.fastForward(120_000);
  expect(courseReads).toBe(2);
});

test("weekly chart switches metrics and exposes keyboard day detail without treating future days as zero", async ({
  page,
}) => {
  await setup(page);
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  const tokens = page.getByRole("button", {
    name: "Show tokens trend",
    exact: true,
  });
  await tokens.click();
  await expect(tokens).toHaveAttribute("aria-pressed", "true");
  const chart = page.getByRole("group", { name: "Tokens by day", exact: true });
  const monday = chart.getByRole("button", { name: /Monday 21 September:/ });
  await monday.focus();
  await expect(
    page.getByRole("status").filter({ hasText: /Monday 21 September/ }),
  ).toContainText("21,600");
  await monday.press("ArrowRight");
  await expect(
    chart.getByRole("button", { name: /Tuesday 22 September:/ }),
  ).toBeFocused();
  await expect(
    chart.getByRole("button", { name: /Sunday 27 September: upcoming/ }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Show active users trend", exact: true })
    .click();
  await expect(
    page.getByRole("group", { name: "Active users by day", exact: true }),
  ).toBeVisible();
});

test("empty weekly activity and zero comparison stay legible without invalid percentages", async ({
  page,
}) => {
  const zero = { aiRequests: 0, tokens: 0, activeUsers: 0, messages: 0 };
  const empty = {
    ...usage,
    week: {
      ...usage.week,
      current: zero,
      previous: zero,
      days: usage.week.days.map((day) => ({ ...day, ...zero })),
    },
  };
  await setup(page, empty);
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(
    page.getByText("No change · both periods 0", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/NaN|Infinity/);
  await setup(page, {
    ...empty,
    week: { ...empty.week, current: { ...zero, aiRequests: 5 } },
  });
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(
    page.getByText("+5 · previously 0", { exact: true }),
  ).toBeVisible();
});

test("management opens without analytics; pending analytics is deduplicated and preserves the management draft", async ({
  page,
}) => {
  await setup(page);
  let requests = 0;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/admin/usage", async (route) => {
    requests++;
    await pending;
    await route.fulfill({ json: { usage } });
  });
  expect(requests).toBe(0);
  const email = page.getByRole("textbox", { name: "Professor email" });
  await email.fill("draft@example.test");
  const management = page.getByRole("tab", { name: "Management", exact: true });
  const analytics = page.getByRole("tab", { name: "Analytics", exact: true });
  await management.focus();
  await management.press("ArrowRight");
  await expect(analytics).toBeFocused();
  await expect(
    page.getByText("Loading analytics…", { exact: true }),
  ).toBeVisible();
  await management.click();
  await expect(email).toHaveValue("draft@example.test");
  await analytics.click();
  await management.click();
  await analytics.click();
  expect(requests).toBe(1);
  release();
  const tokens = page.getByRole("button", {
    name: "Show tokens trend",
    exact: true,
  });
  await tokens.click();
  await management.click();
  await analytics.click();
  await expect(tokens).toHaveAttribute("aria-pressed", "true");
  expect(requests).toBe(1);
});

test("analytics errors can retry while management remains available and a later failed refresh retains the chart", async ({
  page,
}) => {
  await setup(page);
  let requests = 0;
  await page.route("**/api/admin/usage", async (route) => {
    requests++;
    if (requests === 2) await route.fulfill({ json: { usage } });
    else
      await route.fulfill({
        status: 503,
        json: { error: { message: "Fixture unavailable" } },
      });
  });
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Analytics couldn’t be loaded",
  );
  await page.getByRole("tab", { name: "Management", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Professor access", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  expect(requests).toBe(1);
  await page
    .getByRole("button", { name: "Retry analytics", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "This week at a glance" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Refresh analytics", exact: true })
    .click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "This week at a glance" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(
    "Your previous snapshot is still shown.",
  );
  expect(requests).toBe(3);
});

test("course changes mark a loaded analytics snapshot stale without fetching metrics", async ({
  page,
}) => {
  await setup(page);
  let analyticsRequests = 0;
  await page.route("**/api/admin/usage", async (route) => {
    analyticsRequests++;
    await route.fulfill({ json: { usage } });
  });
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "This week at a glance" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Management", exact: true }).click();
  await page.route("**/api/admin/courses", async (route) => {
    await route.fulfill({
      json:
        route.request().method() === "GET"
          ? {
              courses: courses.map((course) => ({
                ...course,
                status: "archived",
              })),
            }
          : { ok: true },
    });
  });
  await page
    .getByRole("button", { name: `Archive ${courses[0].title}`, exact: true })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Archive course", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: `Reactivate ${courses[0].title}`,
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(
    page.getByText(
      "Courses have changed. Refresh analytics to update this snapshot.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(analyticsRequests).toBe(1);
});

test("a stalled analytics request times out and leaves management usable", async ({
  page,
}) => {
  await page.clock.install();
  await setup(page);
  let requested = false;
  await page.route("**/api/admin/usage", () => {
    requested = true;
  });
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  await page.clock.fastForward(15_001);
  await expect(page.getByRole("alert")).toContainText(
    "Analytics couldn’t be loaded",
  );
  await expect(
    page.getByRole("button", { name: "Retry analytics", exact: true }),
  ).toBeEnabled();
  await page.getByRole("tab", { name: "Management", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Professor email" }),
  ).toBeEditable();
});

test("a timed-out write explains uncertainty and never retries automatically", async ({
  page,
}) => {
  await page.clock.install();
  await setup(page);
  let writes = 0;
  await page.route("**/api/admin/courses", () => {
    writes++;
  });
  await page
    .getByRole("button", { name: `Archive ${courses[0].title}`, exact: true })
    .click();
  const dialog = page.getByRole("alertdialog", {
    name: "Archive this course?",
  });
  await dialog
    .getByRole("button", { name: "Archive course", exact: true })
    .click();
  await expect.poll(() => writes).toBe(1);
  await page.clock.fastForward(15_001);
  await expect(
    page.getByText(/We couldn’t confirm whether the change was saved/),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeEnabled();
  await page.clock.fastForward(60_000);
  expect(writes).toBe(1);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Refresh management", exact: true }),
  ).toBeEnabled();
});
