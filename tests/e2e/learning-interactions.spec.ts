import { expect, test, type Locator, type Page } from "@playwright/test";

import { uiBundle, uiStyles } from "../ui/build";
import {
  courseFixtures,
  sessionFixture,
  readingFixture,
  proofChatMessages,
  emptyProofStatus,
  readyProofStatus,
  proofLibraryFixtures,
} from "../ui/fixtures";

async function isolatedPage(page: Page) {
  await page.route("https://ui.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: '<!doctype html><html><body><main><div id="app"></div></main></body></html>',
    }),
  );
  await page.goto("https://ui.test/");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addStyleTag({ content: await uiStyles() });
  await page.addScriptTag({ content: await uiBundle() });
}

async function expectFullyOpaque(content: Locator) {
  await expect(content).toBeVisible();
  // Reduced motion does not disable every Framer Motion entrance animation.
  // Inspect the content's actual card ancestors instead of sleeping for a duration.
  await expect
    .poll(() =>
      content.evaluate((element) => {
        for (
          let node: Element | null = element;
          node;
          node = node.parentElement
        ) {
          if (Number(getComputedStyle(node).opacity) < 1) return false;
        }
        return true;
      }),
    )
    .toBe(true);
}

async function renderChat(page: Page, props: Record<string, unknown> = {}) {
  await page.evaluate((overrides) => {
    (
      window as Window & { __renderChat: (props: unknown) => void }
    ).__renderChat({
      initial: { chatId: null, messages: [] },
      userId: "test-user",
      ...overrides,
    });
  }, props);
}

test("general chat introduces the conversation; starters only fill the composer", async ({
  page,
}) => {
  await isolatedPage(page);
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiRequests.push(request.url());
  });

  await renderChat(page);
  await expect(
    page.getByRole("heading", { name: /What are you working on/ }),
  ).toBeVisible();
  await expect(
    page.getByText("Bring a question, a problem, or a draft. Yen GPT helps you reason through it.", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Start a guided session" }),
  ).toHaveAttribute("href", "/session/new");
  await page.getByRole("button", { name: /A math problem/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Message Yen GPT" }),
  ).toHaveValue(/quadratic equation/);
  expect(apiRequests).toEqual([]);
});

test("course chat names its context and uses course starters", async ({
  page,
}) => {
  await isolatedPage(page);
  await renderChat(page, {
    courseTitle: "Astronomy",
    pendingCourseId: "00000000-0000-4000-8000-000000000001",
    courseStarters: ["How do seasons work?"],
  });

  await expect(
    page.getByRole("heading", { name: /in Astronomy/ }),
  ).toBeVisible();
  await expect(
    page.getByText(/Use your course material as context/),
  ).toBeVisible();
  await page.getByRole("button", { name: "How do seasons work?" }).click();
  await expect(
    page.getByRole("textbox", { name: "Message Yen GPT" }),
  ).toHaveValue("How do seasons work?");
});

test("archived and unavailable course contexts are explicit", async ({
  page,
}) => {
  await isolatedPage(page);
  await renderChat(page, {
    courseTitle: "Old course",
    courseArchived: true,
  });
  await expect(page.getByText("This course has been archived.")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Start a general chat" }),
  ).toHaveAttribute("href", "/chat");
  await expect(
    page.getByRole("textbox", { name: "Message Yen GPT" }),
  ).toHaveCount(0);
  await expect(page.getByText("Or start with an example")).toHaveCount(0);

  await renderChat(page, {
    courseNotice: "That course is unavailable to you. This is a general chat.",
  });
  await expect(
    page.getByRole("status").filter({ hasText: "unavailable to you" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Message Yen GPT" }),
  ).toBeVisible();
});

test("guided goal uses a radio group and topic validation prevents an empty submission", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(() => {
    window.__guidedActionPending = new Promise<void>(resolve => { window.__releaseGuidedAction = resolve; });
    (window as Window & { __renderGuided: () => void }).__renderGuided();
  });

  const start = page.getByRole("button", { name: /Start thinking/ });
  await expect(start).toBeDisabled();
  const deep = page.getByRole("radio", { name: /Any subject/ });
  const research = page.getByRole("radio", { name: /^Math/ });
  await expect(deep).toBeChecked();
  await page.getByText("Math", { exact: true }).click();
  await expect(research).toBeChecked();
  await expect(deep).not.toBeChecked();

  const topic = page.getByRole("textbox", { name: /Describe your problem in plain language/ });
  await topic.fill("heat");
  await topic.press("Control+Enter");
  await topic.press("Meta+Enter");
  await expect(start).toBeDisabled();
  expect(await page.evaluate(() => window.__submitted?.length ?? 0)).toBe(0);
  await topic.fill("How can cities reduce summer heat?");
  await expect(start).toBeEnabled();
  await start.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __submitted?: unknown[] }).__submitted
            ?.length ?? 0,
      ),
    )
    .toBe(1);
  const submission = await page.evaluate(
    () =>
      (window as Window & { __submitted: Record<string, string>[] })
        .__submitted[0],
  );
  expect(submission.subject).toBe("math");
  expect(submission.topic).toBe("How can cities reduce summer heat?");
  await expect(research).toBeChecked();
  await expect(topic).toHaveAttribute("readonly", "");
  await expect(research).toBeDisabled();
  await topic.press("Control+Enter");
  await topic.press("Meta+Enter");
  expect(await page.evaluate(() => window.__submitted.length)).toBe(1);
  await expect(research).toBeChecked();
  await page.evaluate(() => window.__releaseGuidedAction?.());
  await expect(page.getByText("Test action intercepted; no session was created.", { exact: true })).toBeVisible();
  await expect(topic).toBeEditable();
  await expect(research).toBeEnabled();
  await expect(topic).toHaveValue("How can cities reduce summer heat?");
  await expect(research).toBeChecked();
  await start.click();
  await expect.poll(() => page.evaluate(() => window.__submitted.length)).toBe(2);

});

for (const count of [0, 1, courseFixtures.length]) {
  test(`New chat starts immediately with ${count} available courses`, async ({
    page,
  }) => {
    await isolatedPage(page);
    await page.evaluate(
      (courses) => window.__renderStartControls(courses),
      courseFixtures.slice(0, count),
    );
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => window.__pushed?.at(-1)))
      .toMatch(/^\/chat\?fresh=/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("listbox")).toHaveCount(0);
  });
}

test("New chat preserves the current course context without opening a chooser", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(
    (courses) => window.__renderStartControls(courses, courses[0].id),
    courseFixtures,
  );
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__pushed?.at(-1)))
    .toContain(`/chat?course=${courseFixtures[0].id}&fresh=`);
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("optional course selector searches and supports keyboard and outside dismissal", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(
    (courses) => window.__renderStartControls(courses),
    courseFixtures,
  );
  const trigger = page.getByRole("button", {
    name: "Chat context: General chat",
    exact: true,
  });
  await trigger.click();
  const list = page.getByRole("listbox", { name: "Chat context" });
  await expect(list).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Find a course" });
  await expect(search).toBeFocused();
  await search.fill("astronomy");
  await search.press("Home");
  await expect(search).toBeFocused();
  await expect(page.getByRole("option", { name: /Astronomy/ })).toHaveCount(1);
  await expect(page.getByRole("option", { name: /Biology/ })).toHaveCount(0);
  await search.press("ArrowDown");
  await expect(
    page.getByRole("option", { name: /General chat/ }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: /Astronomy/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("selected-context")).toHaveText(
    courseFixtures[0].id,
  );
  await expect(list).toHaveCount(0);
  const courseTrigger = page.getByRole("button", {
    name: /Chat context: Astronomy/,
  });
  await courseTrigger.click();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(courseTrigger).toBeFocused();
  await courseTrigger.click();
  await search.fill("no such course");
  await expect(page.getByText("No matching courses")).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(list).toHaveCount(0);
  await courseTrigger.focus();
  await courseTrigger.press("ArrowDown");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("option", { name: /Biology/ })).toBeVisible();
});

test("changing general and course context preserves the unsent chat draft", async ({
  page,
}) => {
  await isolatedPage(page);
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) apiRequests.push(request.url());
  });
  await renderChat(page, { courseOptions: courseFixtures });
  const composer = page.getByRole("textbox", { name: "Message Yen GPT" });
  await composer.fill("I want to understand why seasons happen.");
  await page
    .getByRole("button", { name: "Chat context: General chat", exact: true })
    .click();
  await page.getByRole("option", { name: /Astronomy/ }).click();
  await expect(composer).toHaveValue(
    "I want to understand why seasons happen.",
  );
  await expect(
    page.getByRole("button", { name: /Chat context: Astronomy/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Chat context: Astronomy/ }).click();
  await page.getByRole("option", { name: /General chat/ }).click();
  await expect(composer).toHaveValue(
    "I want to understand why seasons happen.",
  );
  await expect(
    page.getByRole("button", {
      name: "Chat context: General chat",
      exact: true,
    }),
  ).toBeVisible();
  expect(apiRequests).toEqual([]);
  expect(await page.evaluate(() => window.__pushed ?? [])).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`context selector fits ${theme} ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await isolatedPage(page);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await renderChat(page, { courseOptions: courseFixtures });
      await page
        .getByRole("button", {
          name: "Chat context: General chat",
          exact: true,
        })
        .click();
      const list = page.getByRole("listbox", { name: "Chat context" });
      await expect(list).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const box = await list.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`context-selector-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("active guided response survives a next-move error with a retry action", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.route("https://ui.test/api/session/**", (route) =>
    route.fulfill({
      status: route.request().url().endsWith("/answer") ? 200 : 503,
      contentType: "application/json",
      body: route.request().url().endsWith("/answer")
        ? '{"ok":true}'
        : '{"error":{"message":"Test move failed"}}',
    }),
  );
  await page.evaluate(
    (initial) =>
      (
        window as Window & { __renderSession: (initial: unknown) => void }
      ).__renderSession(initial),
    sessionFixture,
  );
  await page
    .getByRole("textbox", { name: "Your response", exact: true })
    .fill("Trees provide shade and cool streets through evaporation.");
  await page
    .getByRole("button", { name: "Submit response", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Your progress is safe");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: /Step 1/ }).click();
  await expect(
    page.getByText("Trees provide shade and cool streets through evaporation."),
  ).toBeVisible();
});

test("completed guided session offers saved proof and follow-up paths", async ({
  page,
}) => {
  await isolatedPage(page);
  const completed = {
    ...sessionFixture,
    session: {
      ...sessionFixture.session,
      status: "completed",
      summary: {
        position: "Shade improves urban comfort.",
        contributions: ["Compared two cooling approaches"],
        qualiaDid: "asked questions",
        persist: true,
        articulate: true,
      },
    },
  };
  await page.evaluate(
    (initial) =>
      (
        window as Window & { __renderSession: (initial: unknown) => void }
      ).__renderSession(initial),
    completed,
  );
  await expect(
    page.getByRole("heading", { name: "You reasoned it through." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View portfolio" }),
  ).toHaveAttribute("href", "/portfolio");
  await expect(page.getByRole("link", { name: "View full record" })).toHaveAttribute(
    "href",
    "/proof/test-session",
  );
});

test("Reading availability never removes Guided navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await isolatedPage(page);
  for (const courseId of [null, "reading-course"]) {
    await page.evaluate(
      (id) =>
        (
          window as Window & { __renderNavigation: (id: string | null) => void }
        ).__renderNavigation(id),
      courseId,
    );
    for (const label of ["Mode", "Primary"]) {
      const navigation = page.getByRole("navigation", {
        name: label,
        exact: true,
      });
      await expect(
        navigation.getByRole("link", { name: "Guided", exact: true }),
      ).toHaveAttribute("href", "/session/new");
      await expect(
        navigation.getByRole("link", { name: "Reading", exact: true }),
      ).toHaveCount(courseId ? 1 : 0);
    }
  }
});

for (const width of [390, 1280]) {
  test(`dark navigation keeps an identifiable active mode at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await isolatedPage(page);
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
      window.history.replaceState(null, "", "/chat");
      window.__renderNavigation("reading-course");
    });
    const mode = page.getByRole("navigation", { name: "Mode", exact: true });
    await expect(
      mode.getByRole("link", { name: "Chat", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      mode.getByRole("link", { name: "Guided", exact: true }),
    ).toBeVisible();
    await expect(
      mode.getByRole("link", { name: "Reading", exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`navigation-dark-${width}.png`),
      fullPage: true,
    });
  });
}

test("sidebar New chat follows the selected course while context locks on existing chats", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(
    (courses) =>
      window.__renderChatWithSidebar({
        initial: { chatId: null, messages: [] },
        userId: "test-user",
        courseOptions: courses,
      }),
    courseFixtures,
  );
  await page
    .getByRole("button", { name: "Chat context: General chat", exact: true })
    .click();
  await page.getByRole("option", { name: /Astronomy/ }).click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__pushed?.at(-1)))
    .toContain("course=astronomy&fresh=");

  await page.reload();
  await page.addStyleTag({ content: await uiStyles() });
  await page.addScriptTag({ content: await uiBundle() });
  await renderChat(page, {
    initial: { chatId: "saved-chat", messages: [] },
    courseOptions: courseFixtures,
    pendingCourseId: "astronomy",
    courseTitle: courseFixtures[0].title,
  });
  await expect(
    page.getByRole("button", { name: /^Chat context:/ }),
  ).toHaveCount(0);
});

async function renderReading(
  page: Page,
  overrides: Record<string, unknown> = {},
) {
  await page.route("**/api/course/*/material/*/file", (route) =>
    route.fulfill({ json: { url: "https://ui.test/test.pdf" } }),
  );
  await page.evaluate((initial) => window.__renderReading(initial), {
    ...readingFixture,
    ...overrides,
  });
}

test("reading keeps a response after a failed send and retries the same answer", async ({
  page,
}) => {
  await isolatedPage(page);
  const answers: string[] = [];
  await page.route("**/api/reading/test-reading/turn", (route) => {
    answers.push(route.request().postDataJSON().answer);
    return route.fulfill({
      status: 503,
      json: {
        error: { message: "Reading service is temporarily unavailable." },
      },
    });
  });
  await renderReading(page);
  const answer = page.getByRole("textbox", { name: "Your answer" });
  await expect(
    page.getByRole("button", { name: /Send answer/ }),
  ).toBeDisabled();
  await answer.fill("The comparison across six sites supports the claim.");
  await page.getByRole("button", { name: /Send answer/ }).click();
  await expect(page.getByRole("alert")).toContainText(
    "temporarily unavailable",
  );
  await expect(answer).toHaveValue(
    "The comparison across six sites supports the claim.",
  );
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(answer).toHaveValue(
    "The comparison across six sites supports the claim.",
  );
  await page.getByRole("button", { name: /Send answer/ }).click();
  await expect.poll(() => answers.length).toBe(2);
  expect(answers[0]).toBe(answers[1]);
});

for (const width of [390, 1280]) {
  test(`reading questions and completed record fit ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await isolatedPage(page);
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "dark"),
    );
    await renderReading(page);
    await expect(
      page.getByRole("textbox", { name: "Your answer" }),
    ).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "Reading progress" }),
    ).toBeVisible();
    await expectFullyOpaque(
      page.getByText(readingFixture.turns[0].prompt, { exact: true }),
    );
    if (width >= 768)
      await expect(page.getByLabel("Test document")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`reading-active-dark-${width}.png`),
      fullPage: true,
    });
    if (width < 768) {
      await page.getByRole("button", { name: "Document", exact: true }).click();
      await expect(page.getByLabel("Test document")).toBeVisible();
      await page
        .getByRole("button", { name: "Questions", exact: true })
        .click();
      await expect(
        page.getByRole("textbox", { name: "Your answer" }),
      ).toBeVisible();
    }

    await isolatedPage(page);
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "dark"),
    );
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") writes.push(request.url());
    });
    await renderReading(page, {
      status: "completed",
      reviewMode: true,
      answered: 1,
      report: {
        understood: ["Comparing several sites strengthens the evidence."],
        misread: [],
        positions: [],
        openings: ["How would the findings change in winter?"],
      },
      turns: [
        {
          ...readingFixture.turns[0],
          answer: "The six sites provide a useful comparison.",
          interpretation:
            "You connected the method to the strength of the evidence.",
        },
      ],
    });
    await expect(
      page.getByRole("heading", { name: "What you worked out" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Your answer" }),
    ).toHaveCount(0);
    await page.getByText(/Your conversation · 1 response/).click();
    await expect(
      page.getByText("The six sites provide a useful comparison.", {
        exact: true,
      }),
    ).toBeVisible();
    expect(writes).toEqual([]);
    await expectFullyOpaque(
      page.getByRole("heading", { name: "What you worked out" }),
    );
    await expectFullyOpaque(
      page.getByText("The six sites provide a useful comparison.", {
        exact: true,
      }),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`reading-complete-dark-${width}.png`),
      fullPage: true,
    });
  });
}

async function renderSignedInShell(
  page: Page,
  screen: "home" | "chat" | "guided",
) {
  await page.evaluate((screen) => {
    history.replaceState(
      null,
      "",
      screen === "home" ? "/" : screen === "chat" ? "/chat" : "/session/new",
    );
    window.__renderSignedInShell(screen);
  }, screen);
}

test("mobile Home uses the account menu for navigation while retaining its desktop sidebar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await isolatedPage(page);
  await renderSignedInShell(page, "home");
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Open menu|history/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Saved home fixture" }),
  ).toBeHidden();
  const account = page.getByRole("button", { name: "Account menu" });
  await account.click();
  const menu = page.getByRole("menu", { name: "Account", exact: true });
  for (const [name, href] of [
    ["Courses", "/courses"],
    ["Portfolio of proof", "/portfolio"],
    ["Settings", "/settings"],
  ]) {
    await expect(
      menu.getByRole("menuitem", { name, exact: true }),
    ).toBeVisible();
    await expect(
      menu.getByRole("menuitem", { name, exact: true }),
    ).toHaveAttribute("href", href);
  }
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(account).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(
    page.getByRole("link", { name: "Saved home fixture" }),
  ).toBeVisible();
});

for (const screen of ["chat", "guided"] as const) {
  test(`mobile ${screen} retains labeled history access with close and Escape`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await isolatedPage(page);
    await renderSignedInShell(page, screen);
    const label = screen === "chat" ? "Chat history" : "Guided history";
    const trigger = page.getByRole("button", {
      name: label,
      exact: true,
    });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const drawer = page.getByRole("dialog", { name: label, exact: true });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("link", { name: `Saved ${screen} fixture` }),
    ).toBeVisible();
    await drawer
      .getByRole("button", { name: `Close ${label}`, exact: true })
      .click();
    await expect(drawer).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

const proofMenuTrigger = (page: Page) =>
  page.getByRole("button", { name: "Add to this message or create proof" });

async function renderProofChat(
  page: Page,
  initialProofStatus: unknown = emptyProofStatus,
) {
  await page.route("**/api/chat/proof-chat", (route) =>
    route.fulfill({
      json: {
        id: "proof-chat",
        title: "Testing cooling mechanisms",
        messages: proofChatMessages,
      },
    }),
  );
  await page.evaluate(
    (props) => {
      history.replaceState(null, "", "/chat/proof-chat");
      window.__renderChatWorkspace(props);
    },
    {
      initial: { chatId: "proof-chat", messages: proofChatMessages },
      userId: "test-user",
      initialProofStatus,
    },
  );
}

test("composer actions keep drafts separate from proof and retain file attachment access", async ({
  page,
}) => {
  await isolatedPage(page);
  await renderChat(page);
  const composer = page.getByRole("textbox", { name: "Message Yen GPT" });
  await composer.fill("This is an unsent thought, not proof evidence.");
  await proofMenuTrigger(page).click();
  const menu = page.getByRole("menu", { name: "Composer actions" });
  await expect(
    menu.getByRole("menuitem", { name: /Generate portfolio of proof/ }),
  ).toBeDisabled();
  await expect(
    menu.getByText(/Send some of your own reasoning first/),
  ).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: /Attach files/ }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(proofMenuTrigger(page)).toBeFocused();
  await expect(composer).toHaveValue(
    "This is an unsent thought, not proof evidence.",
  );
  await proofMenuTrigger(page).click();
  const chooser = page.waitForEvent("filechooser");
  await menu.getByRole("menuitem", { name: /Attach files/ }).click();
  expect((await chooser).isMultiple()).toBe(true);
  await expect(composer).toHaveValue(
    "This is an unsent thought, not proof evidence.",
  );
});

test("proof generation uses saved conversation, inserts a saved card, and opens the proof without sending draft", async ({
  page,
}) => {
  await isolatedPage(page);
  let status: unknown = emptyProofStatus;
  const generationBodies: unknown[] = [];
  await page.route("**/api/chat/proof-chat/proof", (route) => {
    if (route.request().method() === "POST") {
      generationBodies.push(route.request().postDataJSON());
      status = {
        ...emptyProofStatus,
        generation: {
          id: "generation-1",
          status: "pending",
          phase: "extract",
          completedChunks: 0,
          totalChunks: 1,
        },
      };
    }
    return route.fulfill({ json: status });
  });
  await page.route(
    "**/api/chat/proof-chat/proof/generation/generation-1/advance",
    (route) => {
      status = readyProofStatus;
      return route.fulfill({ json: status });
    },
  );
  await renderProofChat(page);
  const draft = "Keep this unsent comparison for later.";
  const composer = page.getByRole("textbox", { name: "Message Yen GPT" });
  await composer.fill(draft);
  await proofMenuTrigger(page).click();
  await page
    .getByRole("menuitem", { name: /Generate portfolio of proof/ })
    .click();
  const card = page.getByRole("article", { name: "Saved portfolio proof" });
  await expect(card).toContainText(readyProofStatus.proof.content.title);
  await expect(card.getByRole("link")).toHaveAttribute(
    "href",
    "/proof/chat/proof-record-1",
  );
  await expect(composer).toHaveValue(draft);
  expect(generationBodies).toHaveLength(1);
  expect(JSON.stringify(generationBodies)).not.toContain(draft);
  await proofMenuTrigger(page).click();
  await page.getByRole("menuitem", { name: /View portfolio of proof/ }).click();
  await expect
    .poll(() => page.evaluate(() => window.__pushed?.at(-1)))
    .toBe("/proof/chat/proof-record-1");
});

test("proof failure can retry without losing the draft or duplicating the saved proof", async ({
  page,
}) => {
  await isolatedPage(page);
  let attempts = 0;
  let status: unknown = emptyProofStatus;
  await page.route("**/api/chat/proof-chat/proof", (route) => {
    if (route.request().method() === "POST") {
      attempts += 1;
      if (attempts === 1)
        return route.fulfill({
          status: 503,
          json: {
            error: {
              code: "temporary_error",
              message: "Proof generation temporarily unavailable.",
            },
          },
        });
      status = readyProofStatus;
    }
    return route.fulfill({ json: status });
  });
  await renderProofChat(page);
  const composer = page.getByRole("textbox", { name: "Message Yen GPT" });
  await composer.fill("I still need to think about the comparison.");
  await proofMenuTrigger(page).click();
  await page
    .getByRole("menuitem", { name: /Generate portfolio of proof/ })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Proof generation temporarily unavailable.",
  );
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    page.getByRole("article", { name: "Saved portfolio proof" }),
  ).toHaveCount(1);
  await expect(composer).toHaveValue(
    "I still need to think about the comparison.",
  );
  expect(attempts).toBe(2);
});

test("insufficient sent reasoning explains why no proof was created", async ({
  page,
}) => {
  await isolatedPage(page);
  const status = {
    ...emptyProofStatus,
    outcome: "insufficient_evidence",
    reason: "Share your own reasoning before generating a proof.",
  };
  await page.route("**/api/chat/proof-chat/proof", (route) =>
    route.fulfill({ json: status }),
  );
  await renderProofChat(page);
  await proofMenuTrigger(page).click();
  await page
    .getByRole("menuitem", { name: /Generate portfolio of proof/ })
    .click();
  await expect(page.getByText(status.reason, { exact: true })).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Saved portfolio proof" }),
  ).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`saved proof update menu fits ${width}px ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await isolatedPage(page);
      await page.evaluate(
        (theme) => (document.documentElement.dataset.theme = theme),
        theme,
      );
      const status = {
        ...readyProofStatus,
        stale: true,
        proof: {
          ...readyProofStatus.proof,
          content: {
            ...readyProofStatus.proof.content,
            title:
              "Separating shade, evaporation, and neighbourhood conditions when comparing summer temperatures across urban sites",
          },
        },
      };
      await page.route("**/api/chat/proof-chat/proof", (route) =>
        route.fulfill({ json: status }),
      );
      await renderProofChat(page, status);
      const card = page.getByRole("article", { name: "Saved portfolio proof" });
      await expect(card).toBeVisible();
      await expectFullyOpaque(card);
      await page.screenshot({
        path: testInfo.outputPath(`chat-proof-preview-${theme}-${width}.png`),
        fullPage: true,
      });
      await proofMenuTrigger(page).click();
      const menu = page.getByRole("menu", { name: "Composer actions" });
      await expect(
        menu.getByRole("menuitem", { name: /Update portfolio of proof/ }),
      ).toBeEnabled();
      await expect(
        menu.getByRole("menuitem", { name: /Attach files/ }),
      ).toBeEnabled();
      const box = await menu.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(box?.y).toBeGreaterThanOrEqual(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expectFullyOpaque(card);
      await page.screenshot({
        path: testInfo.outputPath(`chat-proof-menu-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("composer menu Escape also works while its trigger has focus", async ({
  page,
}) => {
  await isolatedPage(page);
  await renderChat(page);
  await proofMenuTrigger(page).click();
  await expect(
    page.getByRole("menuitem", { name: /Attach files/ }),
  ).toBeFocused();
  await proofMenuTrigger(page).focus();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("menu", { name: "Composer actions" }),
  ).toHaveCount(0);
  await expect(proofMenuTrigger(page)).toBeFocused();
});

test("updating a stale proof replaces its saved version and preserves unsent text", async ({
  page,
}) => {
  await isolatedPage(page);
  let status = { ...readyProofStatus, stale: true };
  let updates = 0;
  await page.route("**/api/chat/proof-chat/proof", (route) => {
    if (route.request().method() === "POST") {
      updates++;
      status = {
        ...readyProofStatus,
        stale: false,
        proof: {
          ...readyProofStatus.proof,
          id: "proof-revision-2",
          version: 2,
        },
      };
    }
    return route.fulfill({ json: status });
  });
  await renderProofChat(page, status);
  const composer = page.getByRole("textbox", { name: "Message Yen GPT" });
  await composer.fill("I am still working through this idea.");
  await proofMenuTrigger(page).click();
  await page
    .getByRole("menuitem", { name: /Update portfolio of proof/ })
    .click();
  const card = page.getByRole("article", { name: "Saved portfolio proof" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("Version 2");
  await expect(composer).toHaveValue("I am still working through this idea.");
  expect(updates).toBe(1);
});

test("proof supporting excerpts point to the original saved message", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(
    (proof) => window.__renderProofCard(proof),
    readyProofStatus.proof,
  );
  await expect(
    page.getByRole("link", { name: "Go to message" }),
  ).toHaveAttribute("href", "/chat/proof-chat#message-proof-user-2");
  await expect(page.getByRole("blockquote")).toContainText(
    readyProofStatus.proof.content.contributions[0].evidence[0].quote,
  );
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`proof detail remains readable ${theme} ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await isolatedPage(page);
      await page.evaluate(
        (theme) => (document.documentElement.dataset.theme = theme),
        theme,
      );
      await page.evaluate(
        (proof) => window.__renderProofCard(proof, false),
        readyProofStatus.proof,
      );
      await expect(
        page.getByRole("heading", {
          name: readyProofStatus.proof.content.title,
        }),
      ).toBeVisible();
      await expect(page.getByRole("blockquote")).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Go to message" }),
      ).toHaveAttribute("href", "/chat/proof-chat#message-proof-user-2");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`chat-proof-detail-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("opening a proof excerpt lands on the original message rather than the newest reply", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await isolatedPage(page);
  const messages = [
    ...proofChatMessages.map((message) => ({
      ...message,
      id: message.id === "proof-user-2" ? "00000000-0000-4000-8000-000000000002" : message.id,
    })),
    ...Array.from({ length: 20 }, (_, index) => ({
      id: `later-message-${index}`,
      role: index % 2 ? "assistant" : "user",
      content: `Later conversation turn ${index}: Holding the location, time, and weather constant helps interpret the temperature comparison.`,
      createdAt: `2026-09-26T00:${String(index + 4).padStart(2, "0")}:00.000Z`,
    })),
  ];
  await page.route("**/api/chat/proof-chat/proof", (route) =>
    route.fulfill({ json: readyProofStatus }),
  );
  await page.evaluate((messages) => {
    history.replaceState(null, "", "/chat/proof-chat#message-00000000-0000-4000-8000-000000000002");
    window.__renderChatWorkspace({
      initial: { chatId: "proof-chat", messages },
      userId: "test-user",
      initialProofStatus: null,
    });
  }, messages);
  const target = page.locator("#message-00000000-0000-4000-8000-000000000002");
  await expect(target).toBeInViewport();
  await expect(page.locator("#message-later-message-19")).not.toBeInViewport();
  await expect
    .poll(() =>
      target.evaluate((element) => element.closest("main")!.scrollTop),
    )
    .toBeGreaterThan(0);
});

test("error recovery calls the installed Next retry callback without a second client error", async ({
  page,
}) => {
  await isolatedPage(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.evaluate(() => window.__renderErrorPage());
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__retryCalls)).toBe(1);
  expect(errors).toEqual([]);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`complete proof page evidence opens and closes ${theme} ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await isolatedPage(page);
      await page.evaluate(
        (theme) => (document.documentElement.dataset.theme = theme),
        theme,
      );
      await page.route("**/api/chat/proof-chat/proof", (route) =>
        route.fulfill({ json: readyProofStatus }),
      );
      await page.evaluate(
        async (proof) =>
          window.__renderProofPage(
            {
              revision: proof,
              versions: [
                { version: 1, createdAt: proof.createdAt },
                { version: 2, createdAt: proof.createdAt },
              ],
              stale: false,
            },
            "1",
          ),
        readyProofStatus.proof,
      );
      await expect(
        page.getByRole("heading", {
          name: readyProofStatus.proof.content.title,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "View latest proof" }),
      ).toHaveAttribute("href", "/proof/chat/proof-record-1");
      const history = page.locator("details").filter({
        has: page.locator("summary", { hasText: "Version history" }),
      });
      const versions = page.getByRole("navigation", {
        name: "Saved proof versions",
      });
      await expect(versions).toBeHidden();
      await history.locator("summary").click();
      await expect(versions).toBeVisible();
      await expect(
        versions.getByRole("link", { name: /Version 1/ }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        versions.getByRole("link", { name: /Version 2/ }),
      ).toHaveAttribute("href", "/proof/chat/proof-record-1");
      await expect(
        versions.getByRole("link", { name: /Version 1/ }),
      ).toHaveAttribute("href", "/proof/chat/proof-record-1?version=1");
      await history.locator("summary").click();
      const evidence = page.locator("details[data-proof-evidence]").first();
      const summary = evidence.locator("summary");
      if ((await evidence.getAttribute("open")) !== null) await summary.click();
      await expect(evidence.getByRole("blockquote")).toBeHidden();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`proof-full-${theme}-${width}-closed.png`),
        fullPage: true,
      });
      await summary.click();
      await history.locator("summary").click();
      await expect(evidence.getByRole("blockquote")).toBeVisible();
      await expect(
        evidence.getByRole("link", { name: "Go to message" }),
      ).toHaveAttribute("href", "/chat/proof-chat#message-proof-user-2");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`proof-full-${theme}-${width}-open.png`),
        fullPage: true,
      });
    });
  }
}

test("proof library search, sorting, and clearing recover the complete saved collection", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(
    (proofs) => window.__renderProofLibrary(proofs),
    proofLibraryFixtures,
  );
  const search = page.getByRole("searchbox", { name: "Search chat proofs" });
  const sort = page.getByRole("combobox", { name: "Sort by" });
  const links = page.locator('a[href^="/proof/chat/library-proof-"]');
  await expect(links).toHaveCount(4);
  await expect(links.first()).toContainText(
    proofLibraryFixtures[0].content.title,
  );
  await sort.selectOption("oldest");
  await expect(links.first()).toContainText(
    proofLibraryFixtures[3].content.title,
  );
  await search.fill("ASTRONOMY");
  await expect(links).toHaveCount(1);
  await expect(links).toHaveAttribute("href", "/proof/chat/library-proof-1");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search).toBeFocused();
  await expect(links).toHaveCount(4);
  await search.fill("no such saved idea");
  await expect(
    page.getByText("No matching proofs", { exact: true }),
  ).toBeVisible();
  await expect(links).toHaveCount(0);
  await page.getByRole("button", { name: "Show all proofs" }).click();
  await expect(search).toHaveValue("");
  await expect(links).toHaveCount(4);
  await sort.selectOption("newest");
  await expect(links.first()).toContainText(
    proofLibraryFixtures[0].content.title,
  );
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`proof library fits ${theme} ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await isolatedPage(page);
      await page.evaluate(
        (theme) => (document.documentElement.dataset.theme = theme),
        theme,
      );
      await page.evaluate(
        (proofs) => window.__renderProofLibrary(proofs),
        proofLibraryFixtures,
      );
      await expect(
        page.getByRole("searchbox", { name: "Search chat proofs" }),
      ).toBeVisible();
      await expect(
        page.locator('a[href^="/proof/chat/library-proof-"]'),
      ).toHaveCount(4);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`proof-library-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("printing proof expands evidence and restores each disclosure afterward", async ({
  page,
}) => {
  await isolatedPage(page);
  const proof = {
    ...readyProofStatus.proof,
    content: {
      ...readyProofStatus.proof.content,
      contributions: [
        readyProofStatus.proof.content.contributions[0],
        {
          ...readyProofStatus.proof.content.contributions[0],
          text: "Distinguished two possible explanations for cooling.",
        },
      ],
    },
  };
  await page.evaluate(
    async (proof) =>
      window.__renderProofPage(
        {
          revision: proof,
          versions: [
            { version: 1, createdAt: proof.createdAt },
            { version: 2, createdAt: proof.createdAt },
          ],
          stale: false,
        },
        "1",
      ),
    proof,
  );
  const evidence = page.locator("details[data-proof-evidence]");
  await expect(evidence).toHaveCount(2);
  await evidence.nth(1).locator("summary").click();
  await expect(evidence.nth(0).getByRole("blockquote")).toBeHidden();
  await expect(evidence.nth(1).getByRole("blockquote")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(evidence.nth(0).getByRole("blockquote")).toBeVisible();
  await expect(evidence.nth(1).getByRole("blockquote")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(
    page.locator("summary", { hasText: "Version history" }),
  ).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Print or save as PDF" }),
  ).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(evidence.nth(0).getByRole("blockquote")).toBeHidden();
  await expect(evidence.nth(1).getByRole("blockquote")).toBeVisible();
});

test("latest proof detail presents the current record with expandable evidence", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await isolatedPage(page);
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  const proof = { ...readyProofStatus.proof, version: 2 };
  await page.route("**/api/chat/proof-chat/proof", (route) =>
    route.fulfill({ json: { ...readyProofStatus, proof } }),
  );
  await page.evaluate(
    async (proof) =>
      window.__renderProofPage({
        revision: proof,
        versions: [
          { version: 1, createdAt: proof.createdAt },
          { version: 2, createdAt: proof.createdAt },
        ],
        stale: false,
      }),
    proof,
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    proof.content.title,
  );
  await expect(
    page.getByRole("complementary", { name: "Earlier proof version" }),
  ).toHaveCount(0);
  await page.locator("details[data-proof-evidence] summary").click();
  await expect(page.getByRole("blockquote")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.screenshot({
    path: testInfo.outputPath("proof-redesign-dark-desktop.png"),
    fullPage: false,
  });
});

test("lazy workspace overlays open on first use, search, and restore focus on close", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.route("**/api/search?*", (route) =>
    route.fulfill({
      json: {
        sessions: [],
        courses: [],
        chats: [{ id: "fixture-result", title: "Cooling evidence discussion" }],
      },
    }),
  );
  await renderSignedInShell(page, "home");
  const trigger = page.getByRole("button", { name: "Open command palette" });
  await trigger.click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = palette.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("cooling");
  await expect(
    palette.getByText("Cooling evidence discussion", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  const account = page.getByRole("button", { name: "Account menu" });
  await account.click();
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts).toBeVisible();
  await shortcuts.getByRole("button", { name: "Close", exact: true }).click();
  await expect(shortcuts).toHaveCount(0);
  await account.click();
  await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shortcuts).toHaveCount(0);
});

test("lazy course panels preserve unsaved guidance when visiting another tab", async ({
  page,
}) => {
  await isolatedPage(page);
  await page.evaluate(() => window.__renderCourseManage());
  await page.getByRole("tab", { name: "Guidance", exact: true }).click();
  const tone = page.getByRole("textbox", { name: "Tone (optional)" });
  await tone.fill("Patient and precise, with examples from astronomy.");
  await page.getByRole("tab", { name: /^Students/ }).click();
  await expect(tone).toBeHidden();
  await page.getByRole("tab", { name: "Guidance", exact: true }).click();
  await expect(tone).toHaveValue(
    "Patient and precise, with examples from astronomy.",
  );
  await page
    .getByRole("tab", { name: "Guidance", exact: true })
    .press("ArrowLeft");
  await expect(page.getByRole("tab", { name: /^Materials/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});
