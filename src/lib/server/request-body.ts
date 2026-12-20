import type { z } from "zod";

import { apiError } from "@/lib/server/api-error";

export const DEFAULT_JSON_BODY_BYTES = 64 * 1024;

export type ParsedRequestBody<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

export type ParsedJsonBody<T> = ParsedRequestBody<T>;

function jsonContentType(value: string | null): boolean {
  return value?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | "too_large" | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim())) return null;
    if (Number(declared) > maxBytes) return "too_large";
  }

  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "too_large";
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Parses a small JSON API body without allowing chunked transfer encoding to
 * bypass the limit. Zod validates the decoded value after the byte ceiling is
 * enforced, so string length checks never need to allocate an arbitrary body.
 */
export async function parseJsonBody<T>(
  request: Request,
  validator: z.ZodType<T>,
  maxBytes = DEFAULT_JSON_BODY_BYTES,
): Promise<ParsedJsonBody<T>> {
  if (!jsonContentType(request.headers.get("content-type"))) {
    return {
      ok: false,
      response: apiError(
        415,
        "unsupported_media_type",
        "Expected an application/json request body.",
      ),
    };
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("invalid_json_body_limit");
  }

  const bytes = await readBoundedBody(request, maxBytes);
  if (bytes === "too_large") {
    return {
      ok: false,
      response: apiError(
        413,
        "payload_too_large",
        "Request body is too large.",
      ),
    };
  }
  if (bytes === null) {
    return { ok: false, response: apiError(400, "bad_request") };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, response: apiError(400, "bad_request") };
  }

  const parsed = validator.safeParse(raw);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body.";
    return { ok: false, response: apiError(400, "bad_request", message) };
  }
  return { ok: true, data: parsed.data };
}

/** Bound the entire multipart stream before allocating its files/form fields. */
export async function parseMultipartBody(
  request: Request,
  maxBytes: number,
): Promise<ParsedRequestBody<FormData>> {
  const contentType = request.headers.get("content-type");
  if (
    contentType?.split(";", 1)[0]?.trim().toLowerCase() !==
    "multipart/form-data"
  ) {
    return {
      ok: false,
      response: apiError(
        415,
        "unsupported_media_type",
        "Expected a multipart file upload.",
      ),
    };
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("invalid_multipart_body_limit");
  }
  const bytes = await readBoundedBody(request, maxBytes);
  if (bytes === "too_large") {
    return {
      ok: false,
      response: apiError(413, "too_large", "That upload is too large."),
    };
  }
  if (bytes === null)
    return { ok: false, response: apiError(400, "bad_request") };

  try {
    // readBoundedBody constructs a fresh ArrayBuffer-backed Uint8Array. Parse
    // this bounded buffer, never the original unbounded request stream.
    const data = await new Response(bytes.buffer as ArrayBuffer, {
      headers: { "content-type": contentType },
    }).formData();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: apiError(400, "bad_request", "Could not read the file upload."),
    };
  }
}
