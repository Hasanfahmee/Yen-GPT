import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, courseId, id, loadServer } from "./harness";

type TurnRoute =
  typeof import("../../src/app/api/reading/[sessionId]/turn/route");
type EndRoute =
  typeof import("../../src/app/api/reading/[sessionId]/end/route");

const sessionId = id(80);
const materialId = id(81);
const questionId = id(83);
const turnId = id(84);

type Calls = {
  limiter: number;
  retrieval: number;
  turnGeneration: number;
  reportGeneration: number;
  persistence: number;
  usage: number;
};

function calls(): Calls {
  return {
    limiter: 0,
    retrieval: 0,
    turnGeneration: 0,
    reportGeneration: 0,
    persistence: 0,
    usage: 0,
  };
}

function session(overrides?: Record<string, unknown>) {
  return {
    id: sessionId,
    userId: bob,
    courseId,
    materialId,
    coverage: {},
    status: "active",
    report: null,
    pasted: false,
    elapsedSeconds: 0,
    startedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function apiError(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

function sharedMocks(status: string, observed: Calls) {
  const persist = async () => {
    observed.persistence++;
  };
  return {
    "@/lib/reading": {
      FACETS: {
        claims: {
          label: "Claims",
          intent: "Identify the document's central claim.",
        },
      },
      isFacetKey: (value: string) => value === "claims",
    },
    "@/lib/server/api-error": { apiError },
    "@/lib/server/audit": {
      errorName: () => "Error",
      logEvent: () => {},
    },
    "@/lib/server/course-guard": {
      guardCourse: async () => ({
        ok: true,
        user: { id: bob },
        course: { id: courseId, reading: {}, guidance: {} },
        role: "student",
      }),
    },
    "@/lib/server/course-materials": {
      getMaterial: async () => ({
        id: materialId,
        courseId,
        status,
        brief: { thesis: "Stored brief" },
        pageText: ["Stored page"],
        fileName: "reading.pdf",
      }),
    },
    "@/lib/server/courses": {
      parseGuidance: () => ({}),
      parseReadingConfig: () => ({
        probeBudget: 1,
        judgmentTurnBudget: 1,
      }),
    },
    "@/lib/server/rate-limit": {
      checkCustomLimit: async () => {
        observed.limiter++;
        return { allowed: true };
      },
    },
    "@/lib/server/usage": {
      beginUsage: async () => {
        observed.usage++;
        return id(82);
      },
      checkDailyBudget: async () => ({ allowed: true }),
      deleteUsage: async () => {},
      finishUsage: async () => {},
      isUsageBudgetExceeded: () => false,
    },
    "@/lib/server/validators": {
      classifyInjection: () => null,
      looksLikeGibberish: () => false,
    },
    persist,
  };
}

function turnFixture(
  status: string,
  observed: Calls,
  options?: {
    onRetrieval?: () => void;
    onGenerate?: () => void;
    availableAtCommit?: () => boolean;
    pendingTurnNum?: number;
    commitResult?: "committed" | "stale";
  },
): TurnRoute {
  const shared = sharedMocks(status, observed);
  return loadServer<TurnRoute>(
    "src/app/api/reading/[sessionId]/turn/route.ts",
    {
      ...shared,
      "@/lib/server/ai/reading-turn": {
        generateTurn: async () => {
          observed.turnGeneration++;
          options?.onGenerate?.();
          return {
            interpretation: null,
            verdict: null,
            gap: null,
            position: null,
            basis: null,
            tension: null,
            pressure: null,
            citedPages: [],
            advance: false,
            move: "probe",
            reply: "Keep thinking.",
            inputTokens: 1,
            outputTokens: 1,
          };
        },
      },
      "@/lib/server/rag": {
        EMBEDDING_MODEL: "embed-test",
        retrieveCourseChunks: async () => {
          observed.retrieval++;
          options?.onRetrieval?.();
          return [];
        },
      },
      "@/lib/server/reading": {
        commitReadingTurnIfMaterialReady: async () => {
          if (options?.availableAtCommit?.() === false) return "unavailable";
          if (options?.commitResult === "stale") return "stale";
          observed.persistence++;
          return "committed";
        },
        containsDocumentQuote: () => false,
        getReadingSession: async () => session(),
        listQuestions: async () => [
          {
            id: questionId,
            facet: "claims",
            mode: "comprehension",
            anchors: null,
            prompt: "What is the central claim?",
          },
        ],
        listTurns: async () => [
          {
            id: turnId,
            turnNum: options?.pendingTurnNum ?? 0,
            questionId,
            prompt: "What is the central claim?",
            answer: null,
          },
        ],
        parseAnchors: () => null,
        parseBriefRow: () => ({ thesis: "Stored brief" }),
        parseCoverage: () => ({}),
        parsePageText: () => ["Stored page"],
        pendingTurn: () => ({
          id: turnId,
          turnNum: options?.pendingTurnNum ?? 0,
          questionId,
          prompt: "What is the central claim?",
          answer: null,
        }),
        selectNextQuestion: () => null,
      },
    },
  );
}

function endFixture(
  status: string,
  observed: Calls,
  sessionOverrides?: Record<string, unknown>,
  onMaterialRead?: () => void,
  options?: {
    onGenerate?: () => void;
    availableAtCommit?: () => boolean;
    answered?: boolean;
    emptyReport?: boolean;
    commitResult?: "committed" | "stale";
  },
): EndRoute {
  const shared = sharedMocks(status, observed);
  if (onMaterialRead) {
    shared["@/lib/server/course-materials"].getMaterial = async () => {
      onMaterialRead();
      throw new Error("stored report should not read material");
    };
  }
  return loadServer<EndRoute>("src/app/api/reading/[sessionId]/end/route.ts", {
    ...shared,
    "@/lib/server/ai/reading-turn": {
      generateReadingReport: async () => {
        observed.reportGeneration++;
        options?.onGenerate?.();
        return {
          report: {
            understood: options?.emptyReport ? [] : ["Understood"],
            misread: [],
            positions: [],
            openings: [],
          },
          empty: options?.emptyReport ?? false,
        };
      },
    },
    "@/lib/server/reading": {
      finalizeReadingSessionIfMaterialReady: async () => {
        if (options?.availableAtCommit?.() === false) return "unavailable";
        if (options?.commitResult === "stale") return "stale";
        observed.persistence++;
        return "committed";
      },
      getReadingSession: async () => session(sessionOverrides),
      listQuestions: async () =>
        options?.answered
          ? [
              {
                id: questionId,
                facet: "claims",
                mode: "comprehension",
                prompt: "What is the central claim?",
              },
            ]
          : [],
      listTurns: async () =>
        options?.answered
          ? [
              {
                questionId,
                move: "open",
                prompt: "What is the central claim?",
                answer: "The central claim",
                verdict: "accurate",
                position: null,
                pressure: null,
                completedAt: new Date("2026-01-01T00:00:30Z"),
              },
            ]
          : [],
      parseBriefRow: () => ({ thesis: "Stored brief" }),
    },
  });
}

async function invokeTurn(route: TurnRoute) {
  return route.POST(
    new Request("https://example.test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ turnNum: 0, answer: "A considered answer" }),
    }) as never,
    { params: Promise.resolve({ sessionId }) },
  );
}

async function invokeEnd(route: EndRoute) {
  return route.POST(new Request("https://example.test") as never, {
    params: Promise.resolve({ sessionId }),
  });
}

test("a retry for an already answered turn cannot answer the next question", async () => {
  const observed = calls();
  // The first response was lost after its answer was committed. The next
  // question is now pending while the client still carries turn 0's draft.
  const response = await invokeTurn(
    turnFixture("ready", observed, { pendingTurnNum: 1 }),
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: {
      code: "turn_changed",
      message:
        "This reading has moved on. Refresh to see your latest progress.",
    },
  });
  assert.equal(observed.retrieval, 0);
  assert.equal(observed.turnGeneration, 0);
  assert.equal(observed.persistence, 0);
});

test("a concurrent retry cannot append another turn after its answer was committed", async () => {
  const observed = calls();
  const response = await invokeTurn(
    turnFixture("ready", observed, { commitResult: "stale" }),
  );

  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, "turn_changed");
  assert.equal(observed.persistence, 0);
});

test("an empty generated report leaves answers available for a later retry", async () => {
  const observed = calls();
  const response = await invokeEnd(
    endFixture("ready", observed, undefined, undefined, {
      answered: true,
      emptyReport: true,
    }),
  );

  assert.equal(response.status, 502);
  assert.equal((await response.json()).error.code, "ai_failed");
  assert.equal(observed.reportGeneration, 1);
  assert.equal(observed.persistence, 0);
});

test("a report made from an outdated transcript cannot finalize the session", async () => {
  const observed = calls();
  const response = await invokeEnd(
    endFixture("ready", observed, undefined, undefined, {
      answered: true,
      commitResult: "stale",
    }),
  );

  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, "reading_changed");
  assert.equal(observed.reportGeneration, 1);
  assert.equal(observed.persistence, 0);
});

for (const status of ["archived", "processing", "failed"]) {
  test(`reading turn rejects ${status} material before limiter, retrieval, generation, or persistence`, async () => {
    const observed = calls();
    const response = await invokeTurn(turnFixture(status, observed));

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: {
        code: "reading_unavailable",
        message: "This reading is no longer available.",
      },
    });
    assert.deepEqual(observed, calls());
  });

  test(`reading end rejects ${status} material before limiter, generation, or persistence`, async () => {
    const observed = calls();
    const response = await invokeEnd(endFixture(status, observed));

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: {
        code: "reading_unavailable",
        message: "This reading is no longer available.",
      },
    });
    assert.deepEqual(observed, calls());
  });
}

test("archival during turn retrieval prevents generated output from being persisted or returned", async () => {
  const observed = calls();
  let archived = false;
  const response = await invokeTurn(
    turnFixture("ready", observed, {
      onRetrieval: () => {
        archived = true;
      },
      availableAtCommit: () => !archived,
    }),
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: {
      code: "reading_unavailable",
      message: "This reading is no longer available.",
    },
  });
  assert.equal(observed.limiter, 1);
  assert.equal(observed.retrieval, 1);
  assert.equal(observed.turnGeneration, 1);
  assert.equal(observed.persistence, 0);
});

test("archival during report generation prevents the report from being persisted or returned", async () => {
  const observed = calls();
  let archived = false;
  const response = await invokeEnd(
    endFixture("ready", observed, undefined, undefined, {
      answered: true,
      onGenerate: () => {
        archived = true;
      },
      availableAtCommit: () => !archived,
    }),
  );

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: {
      code: "reading_unavailable",
      message: "This reading is no longer available.",
    },
  });
  assert.equal(observed.limiter, 1);
  assert.equal(observed.reportGeneration, 1);
  assert.equal(observed.persistence, 0);
});

test("a completed session keeps access to its stored report after material archival", async () => {
  const observed = calls();
  let materialReads = 0;
  const report = {
    understood: ["You identified the thesis."],
    misread: [],
    positions: [],
    openings: [],
  };
  const route = endFixture(
    "archived",
    observed,
    { status: "completed", report, elapsedSeconds: 90 },
    () => {
      materialReads++;
    },
  );

  const response = await invokeEnd(route);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { report, elapsedSeconds: 90 });
  assert.equal(materialReads, 0);
  assert.deepEqual(observed, calls());
});
