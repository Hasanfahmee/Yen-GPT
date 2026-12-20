import assert from "node:assert/strict";
import { test } from "node:test";
import type { NextRequest } from "next/server";
import { alice, aliceChat, bobChat, id, loadServer } from "./harness";

type MainRoute = typeof import("../../src/app/api/chat/[id]/proof/route");
type AdvanceRoute =
  typeof import("../../src/app/api/chat/[id]/proof/generation/[generationId]/advance/route");

function routes() {
  const state = { signedIn: true, available: true, calls: [] as string[] };
  class ProofError extends Error {
    constructor(
      public code: string,
      message: string,
      public status = 409,
      public unavailableAttachments: string[] = [],
    ) {
      super(message);
    }
  }
  const status = {
    proof: null,
    generation: null,
    sourceHash: "hash",
    stale: false,
    hasUserMessages: true,
    outcome: null,
    reason: null,
  };
  const mocks: Record<string, unknown> = {
    "@/lib/server/api-error": {
      apiError: (status: number, code: string, message?: string) =>
        Response.json({ error: { code, message } }, { status }),
    },
    "@/lib/server/chat-proof-availability": {
      isChatProofAvailable: async () => state.available,
    },
    "@/lib/server/chat-guard": {
      guardChat: async (chatId: string) => {
        if (!state.signedIn)
          return {
            ok: false,
            response: Response.json(
              { error: { code: "unauthorized" } },
              { status: 401 },
            ),
          };
        if (chatId !== aliceChat)
          return {
            ok: false,
            response: Response.json(
              { error: { code: "not_found" } },
              { status: 404 },
            ),
          };
        return { ok: true, chat: { id: aliceChat }, user: { id: alice } };
      },
    },
    "@/lib/server/chat-proofs": {
      ChatProofError: ProofError,
      getChatProofStatus: async (
        _chat: string,
        _user: string,
        options: unknown,
      ) => {
        assert.deepEqual(options, { lightweightNoProof: true });
        state.calls.push("read");
        return status;
      },
      startChatProof: async (
        _chat: string,
        _user: string,
        body: { availableTextOnly?: boolean },
      ) => {
        state.calls.push("start");
        if (!body.availableTextOnly)
          throw new ProofError(
            "attachments_processing",
            "A file is processing.",
            409,
            ["Notes.pdf"],
          );
        return status;
      },
      deleteChatProof: async () => {
        state.calls.push("delete");
      },
      advanceChatProof: async (
        _chat: string,
        _user: string,
        generationId: string,
      ) => {
        state.calls.push("advance");
        if (generationId !== id(200))
          throw new ProofError("not_found", "Generation not found.", 404);
        return status;
      },
    },
  };
  const http = loadServer("src/app/api/chat/[id]/proof/http.ts", mocks);
  mocks["./http"] = http;
  mocks["../../../http"] = http;
  mocks["@/lib/server/request-body"] = loadServer(
    "src/lib/server/request-body.ts",
    mocks,
  );
  return {
    state,
    main: loadServer<MainRoute>("src/app/api/chat/[id]/proof/route.ts", mocks),
    advance: loadServer<AdvanceRoute>(
      "src/app/api/chat/[id]/proof/generation/[generationId]/advance/route.ts",
      mocks,
    ),
  };
}

const request = (method = "GET", body?: unknown) =>
  new Request("https://example.test/api/chat/proof", {
    method,
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
  }) as NextRequest;
const context = (chatId = aliceChat) => ({
  params: Promise.resolve({ id: chatId }),
});

test("every proof endpoint protects private status, failures and successes from caching", async () => {
  const { state, main, advance } = routes();
  const operations = [
    () => main.GET(request(), context()),
    () =>
      main.POST(
        request("POST", { requestId: id(201), availableTextOnly: true }),
        context(),
      ),
    () => main.DELETE(request("DELETE"), context()),
    () =>
      advance.POST(request("POST"), {
        params: Promise.resolve({ id: aliceChat, generationId: id(200) }),
      }),
  ];
  for (const op of operations) {
    const response = await op();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  }
  state.signedIn = false;
  for (const op of operations) {
    const response = await op();
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  }
  assert.deepEqual(state.calls, ["read", "start", "delete", "advance"]);
});

test("proof routes reject foreign/malformed identifiers and unavailable migration without starting work", async () => {
  const { state, main, advance } = routes();
  for (const chatId of [bobChat, "invalid"]) {
    assert.equal((await main.GET(request(), context(chatId))).status, 404);
    assert.equal(
      (
        await main.POST(
          request("POST", { requestId: id(201) }),
          context(chatId),
        )
      ).status,
      404,
    );
    assert.equal(
      (await main.DELETE(request("DELETE"), context(chatId))).status,
      404,
    );
  }
  assert.equal(
    (
      await advance.POST(request("POST"), {
        params: Promise.resolve({ id: aliceChat, generationId: "invalid" }),
      })
    ).status,
    404,
  );
  state.available = false;
  const unavailable = await main.GET(request(), context());
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error.code, "proof_setup_required");
  assert.deepEqual(state.calls, []);
});

test("proof routes reject client transcripts and expose a typed available-text attachment choice", async () => {
  const { state, main, advance } = routes();
  const invalid = await main.POST(
    request("POST", { requestId: id(201), transcript: "Forged source" }),
    context(),
  );
  assert.equal(invalid.status, 400);
  assert.deepEqual(state.calls, []);
  const pending = await main.POST(
    request("POST", { requestId: id(201) }),
    context(),
  );
  assert.equal(pending.status, 409);
  assert.deepEqual(await pending.json(), {
    error: {
      code: "attachments_processing",
      message: "A file is processing.",
      unavailableAttachments: ["Notes.pdf"],
    },
  });
  assert.equal(pending.headers.get("Cache-Control"), "private, no-store");
  const foreign = await advance.POST(request("POST"), {
    params: Promise.resolve({ id: aliceChat, generationId: id(202) }),
  });
  assert.equal(foreign.status, 404);
  assert.equal(foreign.headers.get("Cache-Control"), "private, no-store");
});
