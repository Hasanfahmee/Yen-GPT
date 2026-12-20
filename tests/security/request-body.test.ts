import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";

import {
  DEFAULT_JSON_BODY_BYTES,
  parseJsonBody,
  parseMultipartBody,
} from "../../src/lib/server/request-body";

const input = z.object({ value: z.string().max(100) });

test("bounded multipart parsing preserves a normal uploaded file", async () => {
  const form = new FormData();
  form.set("file", new Blob(["example"], { type: "image/png" }), "work.png");
  const request = new Request("https://example.test/upload", {
    method: "POST",
    body: form,
  });
  assert.equal(request.headers.has("content-length"), false);
  const parsed = await parseMultipartBody(request, 4096);
  assert(parsed.ok);
  const file = parsed.data.get("file");
  assert(file instanceof File);
  assert.equal(file.name, "work.png");
  assert.equal(file.type, "image/png");
  assert.equal(await file.text(), "example");
});

test("multipart uploads cannot bypass the byte cap by omitting or understating Content-Length", async () => {
  for (const declared of [undefined, "1"]) {
    let cancelled = false;
    let reads = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        reads++;
        controller.enqueue(new Uint8Array(32));
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("https://example.test/upload", {
      method: "POST",
      body,
      duplex: "half",
      headers: {
        "content-type": "multipart/form-data; boundary=test",
        ...(declared ? { "content-length": declared } : {}),
      },
    } as RequestInit & { duplex: "half" });
    const parsed = await parseMultipartBody(request, 64);
    assert(!parsed.ok);
    assert.equal(parsed.response.status, 413);
    assert.equal(cancelled, true);
    assert(
      reads <= 4,
      "stop pulling instead of buffering the remaining stream",
    );
  }
});

test("malformed and declared oversized multipart requests are rejected", async () => {
  const bad = await parseMultipartBody(
    new Request("https://example.test/upload", {
      method: "POST",
      body: "bad",
      headers: { "content-type": "multipart/form-data" },
    }),
    64,
  );
  assert(!bad.ok);
  assert.equal(bad.response.status, 400);
  const request = new Request("https://example.test/upload", {
    method: "POST",
    body: "bad",
    headers: {
      "content-type": "multipart/form-data; boundary=test",
      "content-length": "65",
    },
  });
  const large = await parseMultipartBody(request, 64);
  assert(!large.ok);
  assert.equal(large.response.status, 413);
  assert.equal(request.bodyUsed, false);
});

test("bounded JSON parsing accepts a valid small body", async () => {
  const parsed = await parseJsonBody(
    new Request("https://example.test/api", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ value: "ok" }),
    }),
    input,
  );
  assert.deepEqual(parsed, { ok: true, data: { value: "ok" } });
});

test("bounded JSON parsing rejects a declared oversized body before reading", async () => {
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array([123, 125]));
      controller.close();
    },
  });
  const request = new Request("https://example.test/api", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "content-length": String(DEFAULT_JSON_BODY_BYTES + 1),
    },
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });

  const parsed = await parseJsonBody(request, input);
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.response.status, 413);
  assert.equal(request.bodyUsed, false);
});

test("bounded JSON parsing stops an oversized body with no Content-Length", async () => {
  const parsed = await parseJsonBody(
    new Request("https://example.test/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ value: "x".repeat(DEFAULT_JSON_BODY_BYTES) }),
    }),
    input,
  );
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.response.status, 413);
});

test("bounded JSON parsing rejects non-JSON and malformed bodies", async () => {
  const wrongType = await parseJsonBody(
    new Request("https://example.test/api", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ value: "ok" }),
    }),
    input,
  );
  assert.equal(wrongType.ok, false);
  if (!wrongType.ok) assert.equal(wrongType.response.status, 415);

  const malformed = await parseJsonBody(
    new Request("https://example.test/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }),
    input,
  );
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.response.status, 400);
});
