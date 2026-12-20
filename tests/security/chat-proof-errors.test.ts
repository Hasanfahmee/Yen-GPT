import assert from "node:assert/strict";
import { test } from "node:test";
import { APICallError, NoObjectGeneratedError } from "ai";
import { z } from "zod";
import {
  classifyChatProofRuntimeError,
  getChatProofFailureTelemetry,
} from "../../src/lib/server/chat-proof-errors";

const usage = (inputTokens: number, outputTokens: number) => ({
  inputTokens,
  inputTokenDetails: {
    noCacheTokens: inputTokens,
    cacheReadTokens: undefined,
    cacheWriteTokens: undefined,
  },
  outputTokens,
  outputTokenDetails: { textTokens: outputTokens, reasoningTokens: undefined },
  totalTokens: inputTokens + outputTokens,
});

test("structured output length failures are classified and expose only bounded usage", () => {
  const error = new NoObjectGeneratedError({
    message: "private provider message",
    cause: new Error("private generated object"),
    text: '{"private":"generated text"}',
    response: {
      id: "provider-private-id",
      timestamp: new Date(),
      modelId: "provider-private-model",
    },
    usage: usage(3312, 2400),
    finishReason: "length",
  });
  const failure = classifyChatProofRuntimeError(error, "provider");
  assert.equal(failure.error, "output_limit");
  assert.equal(failure.telemetry.finishReason, "length");
  assert.deepEqual(failure.usage, { inputTokens: 3312, outputTokens: 2400 });
  const serialized = JSON.stringify(failure);
  assert.doesNotMatch(serialized, /private|generated text|provider-private/);
});

test("invalid structured output and Zod diagnostics never log values or messages", () => {
  const schema = z.object({
    content: z.object({ contributions: z.array(z.string()).min(1) }),
  });
  const error = schema.safeParse({ content: { contributions: [] } }).error!;
  const failure = classifyChatProofRuntimeError(error, "commit");
  assert.equal(failure.error, "invalid_output");
  assert.match(failure.telemetry.zodIssueCodes ?? "", /too_small/);
  assert.equal(failure.telemetry.zodSchemaPaths, "content.contributions");
  assert.doesNotMatch(JSON.stringify(failure.telemetry), /Array must contain/);
});

test("provider status, timeout and persistence failures remain distinct", () => {
  const unavailable = new APICallError({
    message: "secret upstream response",
    url: "https://provider.invalid/private",
    requestBodyValues: { apiKey: "secret" },
    statusCode: 503,
    responseHeaders: { authorization: "secret" },
    responseBody: "secret body",
    isRetryable: true,
  });
  const providerFailure = classifyChatProofRuntimeError(
    unavailable,
    "provider",
  );
  assert.equal(providerFailure.error, "provider_unavailable");
  assert.equal(providerFailure.telemetry.statusCode, 503);

  const timeout = new Error("private timeout details");
  timeout.name = "TimeoutError";
  assert.equal(
    classifyChatProofRuntimeError(timeout, "provider").error,
    "provider_timeout",
  );

  const database = Object.assign(new Error("private row contents"), {
    code: "23505",
  });
  const persistence = classifyChatProofRuntimeError(database, "commit");
  assert.equal(persistence.error, "persistence_failed");
  assert.equal(persistence.telemetry.sqlCode, "23505");
  assert.doesNotMatch(
    JSON.stringify({ providerFailure, persistence }),
    /secret|private|apiKey|authorization/,
  );
});

test("telemetry sanitizes custom names and ignores unsafe SQL codes", () => {
  const error = Object.assign(new Error("never logged"), {
    name: "Bad Error\napiKey=secret",
    code: "DROP TABLE private",
    cause: Object.assign(new Error("also private"), {
      name: "Cause<script>",
    }),
  });
  const telemetry = getChatProofFailureTelemetry(error, "prepare");
  assert.equal(telemetry.errorName, "BadErrorapiKeysecret");
  assert.equal(telemetry.causeName, "Causescript");
  assert.equal(telemetry.sqlCode, undefined);
  assert.deepEqual(Object.keys(telemetry).sort(), [
    "causeName",
    "errorName",
    "stage",
  ]);
});
