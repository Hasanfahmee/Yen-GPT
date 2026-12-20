import { APICallError, NoObjectGeneratedError } from "ai";
import { ZodError } from "zod";

export type ChatProofFailureStage =
  | "prepare"
  | "provider"
  | "accounting"
  | "commit";

export type ChatProofFailureTelemetry = {
  stage: ChatProofFailureStage;
  errorName: string;
  causeName?: string;
  statusCode?: number;
  sqlCode?: string;
  finishReason?: string;
  zodIssueCodes?: string;
  zodSchemaPaths?: string;
};

export type ChatProofRuntimeFailure = {
  error: string;
  reason: string;
  telemetry: ChatProofFailureTelemetry;
  usage?: { inputTokens: number; outputTokens: number };
};

const safeName = (value: unknown, fallback: string) => {
  if (typeof value !== "string") return fallback;
  const safe = value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80);
  return safe || fallback;
};

const errorCause = (error: unknown): unknown =>
  error && typeof error === "object" && "cause" in error
    ? (error as { cause?: unknown }).cause
    : undefined;

const errorName = (error: unknown) =>
  error && typeof error === "object" && "name" in error
    ? safeName((error as { name?: unknown }).name, "UnknownError")
    : "UnknownError";

const numberField = (value: unknown, min: number, max: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max
    ? Math.trunc(value)
    : undefined;

const sqlCode = (error: unknown) => {
  if (!error || typeof error !== "object" || !("code" in error))
    return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z0-9]{2,10}$/i.test(code)
    ? code.toUpperCase()
    : undefined;
};

const timeoutInChain = (error: unknown) => {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    const name = errorName(current).toLowerCase();
    if (name === "aborterror" || name.includes("timeout")) return true;
    current = errorCause(current);
  }
  return false;
};

const safePath = (path: PropertyKey[]) =>
  path
    .slice(0, 8)
    .map((part) => safeName(String(part), "?"))
    .join(".")
    .slice(0, 160);

export function getChatProofFailureTelemetry(
  error: unknown,
  stage: ChatProofFailureStage,
): ChatProofFailureTelemetry {
  const cause = errorCause(error);
  const telemetry: ChatProofFailureTelemetry = {
    stage,
    errorName: errorName(error),
  };
  if (cause) telemetry.causeName = errorName(cause);

  const apiError = APICallError.isInstance(error)
    ? error
    : APICallError.isInstance(cause)
      ? cause
      : undefined;
  const status = numberField(apiError?.statusCode, 100, 599);
  if (status !== undefined) telemetry.statusCode = status;

  const databaseCode = sqlCode(error) ?? sqlCode(cause);
  if (databaseCode) telemetry.sqlCode = databaseCode;

  if (NoObjectGeneratedError.isInstance(error) && error.finishReason)
    telemetry.finishReason = safeName(error.finishReason, "other");

  let validationError: ZodError | undefined;
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (current instanceof ZodError) {
      validationError = current;
      break;
    }
    current = errorCause(current);
  }
  if (validationError) {
    telemetry.zodIssueCodes = validationError.issues
      .slice(0, 8)
      .map((issue) => safeName(issue.code, "unknown"))
      .join(",");
    telemetry.zodSchemaPaths = validationError.issues
      .slice(0, 8)
      .map((issue) => safePath(issue.path))
      .join(",")
      .slice(0, 640);
  }
  return telemetry;
}

function generatedUsage(error: unknown) {
  if (!NoObjectGeneratedError.isInstance(error)) return undefined;
  const inputTokens = numberField(error.usage?.inputTokens, 0, 10_000_000);
  const outputTokens = numberField(error.usage?.outputTokens, 0, 10_000_000);
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0 };
}

export function classifyChatProofRuntimeError(
  error: unknown,
  stage: ChatProofFailureStage,
): ChatProofRuntimeFailure {
  const telemetry = getChatProofFailureTelemetry(error, stage);
  const usage = generatedUsage(error);
  if (NoObjectGeneratedError.isInstance(error)) {
    const outputLimited = error.finishReason === "length";
    return {
      error: outputLimited ? "output_limit" : "invalid_output",
      reason: outputLimited
        ? "The proof response reached its output limit before it could be validated. Your previous proof is preserved; you can explicitly retry generation."
        : "The proof response could not be validated. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
      ...(usage ? { usage } : {}),
    };
  }

  if (
    (error instanceof ZodError || telemetry.errorName.includes("Validation")) &&
    (stage === "provider" || stage === "commit")
  )
    return {
      error: "invalid_output",
      reason:
        "The proof response could not be validated. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };

  if (stage === "accounting" || stage === "commit")
    return {
      error: "persistence_failed",
      reason:
        "The proof result could not be saved. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };

  if (timeoutInChain(error))
    return {
      error: "provider_timeout",
      reason:
        "The proof provider timed out. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };

  const status = telemetry.statusCode;
  if (status === 429)
    return {
      error: "provider_rate_limited",
      reason:
        "The proof provider is temporarily busy. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };
  if (status === 503 || status === 502 || status === 504)
    return {
      error: "provider_unavailable",
      reason:
        "The proof provider is temporarily unavailable. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };

  if (stage === "prepare")
    return {
      error: "preparation_failed",
      reason:
        "The proof attempt could not be prepared. Your previous proof is preserved; you can explicitly retry generation.",
      telemetry,
    };

  return {
    error: "provider_failed",
    reason:
      "The proof provider could not complete this attempt. Your previous proof is preserved. You can explicitly retry generation.",
    telemetry,
  };
}
