import { expect, test, type Page, type Route } from "@playwright/test";
import { uiBundle, uiStyles } from "../ui/build";
import { emptyProofStatus } from "../ui/fixtures";

const chatId = "00000000-0000-4000-8000-000000000999";
const id = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
const cursor = (index: number) => `opaque-history-cursor-${index}`;
const messages = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, offset) => {
    const index = first + offset;
    return {
      id: id(index),
      role: index % 2 ? "user" : "assistant",
      content: `Saved turn ${index}: I am comparing shade and evaporation while keeping the location and weather constant.`,
      createdAt: new Date(Date.UTC(2026, 8, 26, 0, index)).toISOString(),
    };
  });
const history = (first: number, hasOlder = first > 1) => ({
  revision: "2026-09-26T00:00:00.000001Z",
  hasOlder,
  olderCursor: hasOlder ? cursor(first) : null,
  startCursor: cursor(first),
});
const payload = (first: number, last = 200, hasOlder = first > 1) => ({
  id: chatId,
  title: "Cooling evidence",
  messages: messages(first, last),
  history: history(first, hasOlder),
});

async function setup(
  page: Page,
  handler: (route: Route) => Promise<void>,
  options: {
    first?: number;
    last?: number;
    hasOlder?: boolean;
    target?: number;
    strictMode?: boolean;
  } = {},
) {
  await page.route("https://ui.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><body><div id="app"></div></body></html>',
    }),
  );
  await page.goto("https://ui.test/");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addStyleTag({ content: await uiStyles() });
  await page.addScriptTag({ content: await uiBundle() });
  await page.route(`**/api/chat/${chatId}/proof`, (route) =>
    route.fulfill({ json: emptyProofStatus }),
  );
  await page.route(`**/api/chat/${chatId}?*`, handler);
  await page.route(`**/api/chat/${chatId}`, handler);
  const first = options.first ?? 181;
  const last = options.last ?? 200;
  await page.evaluate(
    ({ chatId, initial, target, proof, strictMode }) => {
      window.history.replaceState(
        null,
        "",
        `/chat/${chatId}${target ? `#message-${target}` : ""}`,
      );
      window.__renderChatWorkspace({
        initial,
        strictMode,
        userId: "fixture-user",
        initialProofStatus: proof,
      });
    },
    {
      chatId,
      strictMode: options.strictMode ?? false,
      initial: {
        chatId,
        messages: messages(first, last),
        history: history(first, options.hasOlder ?? first > 1),
      },
      target: options.target ? id(options.target) : null,
      proof: emptyProofStatus,
    },
  );
  await expect(page.locator(`#message-${id(last)}`)).toBeAttached();
}
const scroller = (page: Page) => page.locator("#main-content");
async function nearTop(page: Page) {
  await scroller(page).evaluate((el) => {
    el.scrollTop = 450;
    el.dispatchEvent(new Event("scroll"));
  });
}
async function settleFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}
async function visibleAnchor(page: Page) {
  return scroller(page).evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const row = [...el.querySelectorAll<HTMLElement>('[id^="message-"]')].find(
      (item) => item.getBoundingClientRect().bottom > top + 12,
    );
    if (!row) throw new Error("No visible message anchor");
    return { id: row.id, top: row.getBoundingClientRect().top };
  });
}

for (const mobile of [false, true]) {
  test(`older history loads once and preserves the visible message on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    let requested = 0;
    const queries: URLSearchParams[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    await setup(page, async (route) => {
      requested++;
      queries.push(new URL(route.request().url()).searchParams);
      await pending;
      await route.fulfill({
        json: {
          ...payload(161),
          messages: [...messages(161, 180), ...messages(181, 181)],
        },
      });
    });
    await expect(page.locator('[id^="message-"]')).toHaveCount(20);
    await expect(page.locator(`#message-${id(200)}`)).toBeInViewport();
    await settleFrames(page);
    expect(requested).toBe(0);
    await nearTop(page);
    await expect.poll(() => requested).toBe(1);
    expect(queries[0].get("view")).toBe("messages");
    expect(queries[0].get("before")).toBe(cursor(181));
    const anchor = await visibleAnchor(page);
    for (let i = 0; i < 3; i++)
      await scroller(page).evaluate((el) =>
        el.dispatchEvent(new Event("scroll")),
      );
    await settleFrames(page);
    expect(requested).toBe(1);
    release();
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    await expect(page.locator(`#message-${id(181)}`)).toHaveCount(1);
    await expect
      .poll(async () =>
        Math.abs(
          (await page.locator(`#${anchor.id}`).boundingBox())!.y - anchor.top,
        ),
      )
      .toBeLessThan(4);
  });
}

test("failed older page can retry without clearing the unsent draft", async ({
  page,
}) => {
  let attempts = 0;
  await setup(page, async (route) => {
    attempts++;
    await route.fulfill(
      attempts === 1
        ? {
            status: 503,
            json: { error: { message: "History temporarily unavailable" } },
          }
        : { json: payload(161) },
    );
  });
  const draft = page.getByRole("textbox", { name: "Message Yen GPT" });
  await draft.fill("My next comparison is still a draft.");
  await nearTop(page);
  const retry = page.getByRole("button", { name: /retry/i });
  await expect(retry).toBeVisible();
  await expect(draft).toHaveValue("My next comparison is still a draft.");
  await retry.click();
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  await expect(draft).toHaveValue("My next comparison is still a draft.");
  expect(attempts).toBe(2);
});

test("a proof deep link fetches its missing saved message and scrolls to the excerpt", async ({
  page,
}) => {
  const queries: URLSearchParams[] = [];
  await setup(
    page,
    async (route) => {
      queries.push(new URL(route.request().url()).searchParams);
      await route.fulfill({ json: payload(50, 200, false) });
    },
    { target: 50 },
  );
  await expect(page.locator(`#message-${id(50)}`)).toBeInViewport();
  await expect(page.locator(`#message-${id(200)}`)).not.toBeInViewport();
  expect(queries.some((query) => query.get("target") === id(50))).toBe(true);
  await expect(page.locator('[id^="message-"]')).toHaveCount(151);
});

test("short chat scrolls without requesting history pages", async ({
  page,
}) => {
  const requests: string[] = [];
  await setup(
    page,
    async (route) => {
      requests.push(route.request().url());
      await route.fulfill({ json: payload(1, 4, false) });
    },
    { first: 1, last: 4, hasOlder: false },
  );
  await nearTop(page);
  await settleFrames(page);
  await page
    .getByRole("textbox", { name: "Message Yen GPT" })
    .fill("Another thought");
  await settleFrames(page);
  expect(requests).toEqual([]);
});

test("an older page resolved during tail reconciliation remains in the visible transcript", async ({
  page,
}) => {
  let releaseCanonical!: () => void;
  const pendingCanonical = new Promise<void>(
    (resolve) => (releaseCanonical = resolve),
  );
  let canonicalStarted = false;
  let olderStarted = false;
  await setup(page, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("before")) {
      olderStarted = true;
      await route.fulfill({
        json: { ...payload(161), messages: messages(161, 180) },
      });
      return;
    }
    canonicalStarted = true;
    await pendingCanonical;
    await route.fulfill({ json: payload(181) });
  });
  await page
    .getByRole("textbox", { name: "Message Yen GPT" })
    .fill("Keep my next thought unsent.");
  await page
    .getByRole("button", { name: "Add to this message or create proof" })
    .click();
  await page
    .getByRole("menuitem", { name: /Generate portfolio of proof/ })
    .click();
  await expect.poll(() => canonicalStarted).toBe(true);
  await nearTop(page);
  await expect.poll(() => olderStarted).toBe(true);
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  const generationRequest = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/chat/${chatId}/proof`) &&
      request.method() === "POST",
  );
  releaseCanonical();
  await generationRequest;
  // Proof generation starts only after its canonical transcript reconciliation.
  await expect(
    page.getByRole("button", { name: "Add to this message or create proof" }),
  ).toBeEnabled();
  await settleFrames(page);
  await expect(page.locator(`#message-${id(161)}`)).toBeAttached();
  await expect(page.locator(`#message-${id(200)}`)).toBeAttached();
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  await expect(
    page.getByRole("textbox", { name: "Message Yen GPT" }),
  ).toHaveValue("Keep my next thought unsent.");
});

for (const mobile of [false, true]) {
  test(`returning to a chat restores history and reading position on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    let olderRequests = 0;
    let transcriptRequests = 0;
    await setup(page, async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get("view") === "revision") {
        await route.fulfill({
          json: { id: chatId, revision: history(181).revision },
        });
        return;
      }
      transcriptRequests++;
      if (query.has("before")) olderRequests++;
      await route.fulfill({
        json: { ...payload(161), messages: messages(161, 180) },
      });
    });
    await nearTop(page);
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    await scroller(page).evaluate((el) => {
      el.scrollTop = 1400;
      el.dispatchEvent(new Event("scroll"));
    });
    await settleFrames(page);
    const anchor = await visibleAnchor(page);
    const otherChatId = "00000000-0000-4000-8000-000000000998";
    await page.evaluate(
      ({ otherChatId, proof, messages, history }) => {
        window.history.replaceState(null, "", `/chat/${otherChatId}`);
        window.__renderChatWorkspace({
          initial: { chatId: otherChatId, messages, history },
          userId: "fixture-user",
          initialProofStatus: proof,
        });
      },
      {
        otherChatId,
        proof: emptyProofStatus,
        messages: messages(1, 4),
        history: history(1, false),
      },
    );
    await expect(page.locator('[id^="message-"]')).toHaveCount(4);
    await expect(page.locator(`#${anchor.id}`)).not.toBeAttached();
    await page.evaluate(
      ({ chatId, proof, messages, history }) => {
        window.history.replaceState(null, "", `/chat/${chatId}`);
        window.__renderChatWorkspace({
          initial: { chatId, messages, history },
          userId: "fixture-user",
          initialProofStatus: proof,
        });
      },
      {
        chatId,
        proof: emptyProofStatus,
        messages: messages(181, 200),
        history: history(181),
      },
    );
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    await expect
      .poll(async () =>
        Math.abs(
          (await page.locator(`#${anchor.id}`).boundingBox())!.y - anchor.top,
        ),
      )
      .toBeLessThan(4);
    await settleFrames(page);
    expect(olderRequests).toBe(1);
    expect(transcriptRequests).toBe(1);
  });
}

for (const [freshServerProps, strictMode] of [
  [true, false],
  [false, false],
  [false, true],
]) {
  test(`returning after a saved revision changes refreshes the cached range with ${freshServerProps ? "fresh" : "router-cached"} props${strictMode ? " in StrictMode" : ""}`, async ({
    page,
  }) => {
    const queries: URLSearchParams[] = [];
    let releaseRefresh!: () => void;
    const refreshPending = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });
    await setup(
      page,
      async (route) => {
        const query = new URL(route.request().url()).searchParams;
        queries.push(query);
        if (query.get("view") === "revision") {
          await route.fulfill({
            json: { id: chatId, revision: "2026-09-26T00:00:00.000002Z" },
          });
          return;
        }
        if (query.has("before")) {
          await route.fulfill({
            json: { ...payload(161), messages: messages(161, 180) },
          });
          return;
        }
        await refreshPending;
        await route.fulfill({
          json: {
            ...payload(161),
            messages: [
              ...messages(161, 199),
              {
                ...messages(201, 201)[0],
                role: "assistant",
                content:
                  "Revised answer after correcting the saved comparison.",
              },
            ],
            history: {
              ...history(161),
              revision: "2026-09-26T00:00:00.000002Z",
            },
          },
        });
      },
      { strictMode },
    );
    await nearTop(page);
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    await scroller(page).evaluate((el) => {
      el.scrollTop = 1400;
      el.dispatchEvent(new Event("scroll"));
    });
    await settleFrames(page);
    const otherChatId = "00000000-0000-4000-8000-000000000998";
    await page.evaluate(
      ({ otherChatId, proof, messages, history, strictMode }) => {
        window.history.replaceState(null, "", `/chat/${otherChatId}`);
        window.__renderChatWorkspace({
          initial: { chatId: otherChatId, messages, history },
          strictMode,
          userId: "fixture-user",
          initialProofStatus: proof,
        });
      },
      {
        otherChatId,
        strictMode,
        proof: emptyProofStatus,
        messages: messages(1, 4),
        history: history(1, false),
      },
    );
    await expect(page.locator('[id^="message-"]')).toHaveCount(4);
    await page.evaluate(
      ({ chatId, proof, messages, history, strictMode }) => {
        window.history.replaceState(null, "", `/chat/${chatId}`);
        window.__renderChatWorkspace({
          initial: { chatId, messages, history },
          strictMode,
          userId: "fixture-user",
          initialProofStatus: proof,
        });
      },
      {
        chatId,
        strictMode,
        proof: emptyProofStatus,
        messages: messages(181, 200),
        history: {
          ...history(181),
          revision: freshServerProps
            ? "2026-09-26T00:00:00.000002Z"
            : history(181).revision,
        },
      },
    );
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    await expect
      .poll(() => queries.some((query) => query.get("from") === cursor(161)))
      .toBe(true);
    releaseRefresh();
    await expect(page.locator(`#message-${id(201)}`)).toContainText(
      "Revised answer",
    );
    await expect(page.locator(`#message-${id(200)}`)).not.toBeAttached();
    await expect(page.locator(`#message-${id(161)}`)).toBeAttached();
    await expect(page.locator('[id^="message-"]')).toHaveCount(40);
    expect(queries.filter((query) => query.has("before"))).toHaveLength(1);
  });
}

test("a chat too short to scroll loads older messages only after upward intent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 8000 });
  let requests = 0;
  await setup(page, async (route) => {
    requests++;
    await route.fulfill({
      json: { ...payload(161, 200, false), messages: messages(161, 180) },
    });
  });
  await settleFrames(page);
  expect(
    await scroller(page).evaluate(
      (el) => el.scrollHeight <= el.clientHeight + 1,
    ),
  ).toBe(true);
  expect(requests).toBe(0);
  await scroller(page).dispatchEvent("wheel", { deltaY: -120 });
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  expect(requests).toBe(1);
});

test("an invalidated older request retries at the top without a second user scroll", async ({
  page,
}) => {
  let olderRequests = 0;
  let canonicalStarted = false;
  let releaseOlder!: () => void;
  let releaseCanonical!: () => void;
  const olderPending = new Promise<void>((resolve) => {
    releaseOlder = resolve;
  });
  const canonicalPending = new Promise<void>((resolve) => {
    releaseCanonical = resolve;
  });
  await setup(page, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has("before")) {
      olderRequests++;
      if (olderRequests === 1) await olderPending;
      await route.fulfill({
        json: { ...payload(161), messages: messages(161, 180) },
      });
      return;
    }
    canonicalStarted = true;
    await canonicalPending;
    await route.fulfill({ json: payload(181) });
  });
  await nearTop(page);
  await expect.poll(() => olderRequests).toBe(1);
  await page
    .getByRole("button", { name: "Add to this message or create proof" })
    .click();
  await page
    .getByRole("menuitem", { name: /Generate portfolio of proof/ })
    .click();
  await expect.poll(() => canonicalStarted).toBe(true);
  await scroller(page).evaluate((el) => {
    el.scrollTop = 0;
  });
  await scroller(page).dispatchEvent("wheel", { deltaY: -120 });
  releaseOlder();
  await expect.poll(() => olderRequests).toBe(2);
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  const generated = page.waitForRequest(
    (request) =>
      request.url().endsWith(`/api/chat/${chatId}/proof`) &&
      request.method() === "POST",
  );
  releaseCanonical();
  await generated;
  await expect(page.locator('[id^="message-"]')).toHaveCount(40);
  await expect(page.locator(`#message-${id(161)}`)).toBeAttached();
});
