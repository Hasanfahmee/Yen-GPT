import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, courseId, id, loadServer } from "./harness";

type ProcessRoute =
  typeof import("../../src/app/api/course/[id]/material/[materialId]/process/route");

const materialId = id(50);

function routeFixture(overrides: {
  getMaterial: () => Promise<{ status: string; kind: string } | null>;
  countChunks?: () => Promise<{ total: number; embedded: number }>;
  nextPendingChunks?: () => Promise<{ id: string; content: string }[]>;
  advanceReadingGeneration?: () => Promise<null>;
  onDeleteChunks?: () => void;
  onRelease?: () => void;
}) {
  const mocks: Record<string, unknown> = {
    "@/lib/server/api-error": {
      apiError: (status: number, code: string, message: string) =>
        Response.json({ error: { code, message } }, { status }),
    },
    "@/lib/server/audit": {
      errorName: (error: unknown) =>
        error instanceof Error ? error.name : "UnknownError",
      logEvent: () => {},
    },
    "@/lib/server/attachments": { bytesMatchMediaType: () => false },
    "@/lib/server/course-chat": { refreshCourseStarters: async () => {} },
    "@/lib/server/course-guard": {
      guardCourse: async () => ({
        ok: true,
        user: { id: bob },
        course: { id: courseId },
        role: "instructor",
      }),
    },
    "@/lib/server/course-materials": {
      claimMaterialProcessing: async () => new Date(),
      releaseMaterialProcessing: async () => overrides.onRelease?.(),
      getMaterial: overrides.getMaterial,
      countChunks:
        overrides.countChunks ?? (async () => ({ total: 1, embedded: 1 })),
      deleteChunksForMaterial: async () => overrides.onDeleteChunks?.(),
      downloadMaterialBytes: async () => new Uint8Array([1]),
      insertChunkRows: async () => {},
      nextPendingChunks: overrides.nextPendingChunks ?? (async () => []),
      saveChunkEmbeddings: async () => {},
      setMaterialStatus: async () => {},
    },
    "@/lib/server/ai/reading": {
      MAP_REDUCE_CHARS: 1,
      sizeTier: () => "single-pass",
    },
    "@/lib/server/reading": {
      advanceReadingGeneration:
        overrides.advanceReadingGeneration ?? (async () => null),
      savePageText: async () => {},
    },
    "@/lib/server/rag": {
      chunkPages: () => [],
      chunkPlainText: () => [],
      EMBED_BATCH_SIZE: 10,
      EMBEDDING_MODEL: "embed-test",
      embedTexts: async () => ({ embeddings: [], tokens: 0 }),
    },
    "@/lib/server/rate-limit": {
      checkCustomLimit: async () => ({ allowed: true }),
    },
    "@/lib/server/usage": {
      beginUsage: async () => id(51),
      deleteUsage: async () => {},
      finishUsage: async () => {},
      isUsageBudgetExceeded: () => false,
    },
  };
  return loadServer<ProcessRoute>(
    "src/app/api/course/[id]/material/[materialId]/process/route.ts",
    mocks,
  );
}

function invoke(route: ProcessRoute) {
  return route.POST(new Request("https://example.test") as never, {
    params: Promise.resolve({ id: courseId, materialId }),
  });
}

test("a worker reloads material state after acquiring the processing lease", async () => {
  let reads = 0;
  let deletedChunks = 0;
  let released = 0;
  const route = routeFixture({
    getMaterial: async () => ({
      status: reads++ === 0 ? "failed" : "ready",
      kind: "reference",
    }),
    nextPendingChunks: async () => {
      throw new Error("ready material must not continue processing");
    },
    onDeleteChunks: () => {
      deletedChunks++;
    },
    onRelease: () => {
      released++;
    },
  });

  const response = await invoke(route);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ready");
  assert.equal(reads, 2);
  assert.equal(deletedChunks, 0);
  assert.equal(released, 1);
});

test("the processing lease stays held until asynchronous finish work settles", async () => {
  let finishStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    finishStarted = resolve;
  });
  let finish!: (value: null) => void;
  const finishing = new Promise<null>((resolve) => {
    finish = resolve;
  });
  let released = 0;
  const route = routeFixture({
    getMaterial: async () => ({ status: "processing", kind: "reference" }),
    advanceReadingGeneration: async () => {
      finishStarted();
      return finishing;
    },
    onRelease: () => {
      released++;
    },
  });

  const pending = invoke(route);
  await started;
  assert.equal(released, 0);
  finish(null);
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ready");
  assert.equal(released, 1);
});
