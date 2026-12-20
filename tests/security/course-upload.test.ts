import assert from "node:assert/strict";
import { test } from "node:test";

import { bob, courseId, fixture, loadServer } from "./harness";

type CourseMaterials = typeof import("../../src/lib/server/course-materials");

async function setup() {
  const base = await fixture();
  await base.pg.exec(`
    create type material_kind as enum ('reference', 'reading');
    create type material_status as enum ('processing', 'ready', 'failed', 'archived');
    create table course_materials (
      id uuid primary key default gen_random_uuid(),
      course_id uuid not null references courses(id) on delete cascade,
      uploaded_by uuid references users(id) on delete set null,
      storage_path text not null,
      file_name text not null,
      media_type text not null,
      size_bytes integer not null,
      upload_state text not null default 'committed',
      reserved_bytes integer not null default 0,
      upload_expires_at timestamptz,
      finalized_at timestamptz,
      processing_claimed_at timestamptz,
      reading_generation_claimed_at timestamptz,
      content_hash text,
      kind material_kind not null default 'reference',
      status material_status not null default 'processing',
      error text,
      chunk_count integer not null default 0,
      page_text jsonb,
      brief jsonb,
      created_at timestamptz not null default now()
    );
    create table course_chunks (
      id uuid primary key default gen_random_uuid(),
      material_id uuid not null references course_materials(id) on delete cascade,
      course_id uuid not null references courses(id) on delete cascade,
      idx integer not null,
      page integer,
      content text not null,
      embedding text,
      created_at timestamptz not null default now()
    );
    create table reading_sessions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references users(id),
      course_id uuid not null references courses(id),
      material_id uuid not null references course_materials(id),
      coverage jsonb not null default '{}',
      status text not null default 'active',
      started_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      completed_at timestamptz
    );
  `);

  const objects = new Map<string, Uint8Array>();
  const signed: string[] = [];
  const removed: string[] = [];
  let infoOverride:
    | ((
        path: string,
      ) => Promise<{ data: { size: number } | null; error: unknown }>)
    | null = null;
  let downloadOverride:
    | ((path: string) => Promise<{ data: Blob | null; error: unknown }>)
    | null = null;
  let bucket = {
    id: "course-materials",
    name: "course-materials",
    owner: "service",
    public: true,
    file_size_limit: undefined as number | undefined,
    allowed_mime_types: undefined as string[] | undefined,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const storage = {
    getBucket: async () => ({ data: bucket, error: null }),
    updateBucket: async (
      _name: string,
      options: {
        public: boolean;
        fileSizeLimit?: number | string | null;
        allowedMimeTypes?: string[] | null;
      },
    ) => {
      bucket = {
        ...bucket,
        public: options.public,
        file_size_limit: Number(options.fileSizeLimit),
        allowed_mime_types: options.allowedMimeTypes ?? undefined,
      };
      return { data: { message: "ok" }, error: null };
    },
    from: () => ({
      createSignedUploadUrl: async (path: string) => {
        signed.push(path);
        return { data: { path, token: `token-${signed.length}` }, error: null };
      },
      info: async (path: string) => {
        if (infoOverride) return infoOverride(path);
        const bytes = objects.get(path);
        return bytes
          ? { data: { size: bytes.byteLength }, error: null }
          : { data: null, error: { name: "NotFound", message: "missing" } };
      },
      download: async (path: string) => {
        if (downloadOverride) return downloadOverride(path);
        const bytes = objects.get(path);
        return bytes
          ? {
              data: new Blob([bytes.buffer.slice(0) as ArrayBuffer]),
              error: null,
            }
          : { data: null, error: { name: "NotFound", message: "missing" } };
      },
      remove: async (paths: string[]) => {
        for (const path of paths) {
          removed.push(path);
          objects.delete(path);
        }
        return { data: [], error: null };
      },
      createSignedUrl: async () => ({
        data: { signedUrl: "signed" },
        error: null,
      }),
    }),
  };
  base.mocks["@/lib/supabase/admin"] = {
    getAdminClient: () => ({ storage }),
  };
  const materials = loadServer<CourseMaterials>(
    "src/lib/server/course-materials.ts",
    base.mocks,
  );
  return {
    ...base,
    materials,
    objects,
    signed,
    removed,
    getBucket: () => bucket,
    setInfoOverride: (handler: typeof infoOverride) => {
      infoOverride = handler;
    },
    setDownloadOverride: (handler: typeof downloadOverride) => {
      downloadOverride = handler;
    },
  };
}

test("course upload signs only after configuring the bucket and reserving worst-case quota", async (t) => {
  const envBudget = process.env.COURSE_STORAGE_BUDGET_BYTES;
  process.env.COURSE_STORAGE_BUDGET_BYTES = String(200 * 1024 * 1024);
  t.after(() => {
    if (envBudget === undefined) delete process.env.COURSE_STORAGE_BUDGET_BYTES;
    else process.env.COURSE_STORAGE_BUDGET_BYTES = envBudget;
  });
  const ctx = await setup();
  t.after(() => ctx.pg.close());

  const attempts = [];
  for (let i = 0; i < 4; i++) {
    attempts.push(
      await ctx.materials.createMaterialForUpload({
        courseId,
        userId: bob,
        fileName: `${i}.txt`,
        mediaType: "text/plain",
        sizeBytes: 1,
      }),
    );
  }
  assert(attempts.every((attempt) => attempt.ok));
  const refused = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "overflow.txt",
    mediaType: "text/plain",
    sizeBytes: 1,
  });
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.error, /storage space/i);
  assert.equal(ctx.signed.length, 4);
  assert.equal(new Set(ctx.signed).size, 4);
  assert.equal(ctx.getBucket().public, false);
  assert.equal(
    ctx.getBucket().file_size_limit,
    ctx.materials.MAX_MATERIAL_FILE_BYTES,
  );
  assert.deepEqual(ctx.getBucket().allowed_mime_types, [
    "application/pdf",
    "text/plain",
    "text/markdown",
  ]);
  assert.equal(
    await ctx.materials.courseStorageUsedBytes(courseId),
    200 * 1024 * 1024,
  );
});

test("finalization uses trusted object size, commits exact bytes, and rejects mismatches", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());

  const good = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "good.txt",
    mediaType: "text/plain",
    sizeBytes: 3,
  });
  assert(good.ok);
  ctx.objects.set(good.path, new Uint8Array([1, 2, 3]));
  assert.deepEqual(
    await ctx.materials.finalizeMaterialUpload(courseId, good.materialId),
    { ok: true, sizeBytes: 3 },
  );
  assert.equal(await ctx.materials.courseStorageUsedBytes(courseId), 3);
  assert.deepEqual(
    await ctx.materials.finalizeMaterialUpload(courseId, good.materialId),
    { ok: true, sizeBytes: 3 },
  );

  const bad = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "bad.txt",
    mediaType: "text/plain",
    sizeBytes: 4,
  });
  assert(bad.ok);
  ctx.objects.set(bad.path, new Uint8Array([1, 2, 3, 4, 5]));
  const rejected = await ctx.materials.finalizeMaterialUpload(
    courseId,
    bad.materialId,
  );
  assert.equal(rejected.ok, false);
  assert.equal(ctx.objects.has(bad.path), false);
  assert(ctx.removed.includes(bad.path));
  const rows = await ctx.pg.query<{
    upload_state: string;
    reserved_bytes: number;
    size_bytes: number;
  }>(
    "select upload_state,reserved_bytes,size_bytes from course_materials where id=$1",
    [bad.materialId],
  );
  assert.deepEqual(rows.rows, [
    {
      upload_state: "rejected",
      reserved_bytes: 50 * 1024 * 1024,
      size_bytes: 0,
    },
  ]);
  assert.equal(
    await ctx.materials.courseStorageUsedBytes(courseId),
    50 * 1024 * 1024 + 3,
  );

  for (let i = 0; i < 2; i++) {
    assert(
      (
        await ctx.materials.createMaterialForUpload({
          courseId,
          userId: bob,
          fileName: `after-reject-${i}.txt`,
          mediaType: "text/plain",
          sizeBytes: 1,
        })
      ).ok,
    );
  }
  const blocked = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "after-reject-blocked.txt",
    mediaType: "text/plain",
    sizeBytes: 1,
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.ok ? "" : blocked.error, /storage space/i);
});

test("processing quarantines an object whose bytes changed after finalization", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "changed.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));
  assert(
    (await ctx.materials.finalizeMaterialUpload(courseId, signed.materialId))
      .ok,
  );
  const material = await ctx.materials.getMaterial(courseId, signed.materialId);
  assert(material);
  ctx.objects.set(signed.path, new Uint8Array([1, 2, 3]));
  await assert.rejects(
    ctx.materials.downloadMaterialBytes(material),
    /size_mismatch/,
  );
  assert.equal(
    await ctx.materials.getMaterial(courseId, signed.materialId),
    null,
  );
  assert.equal(ctx.objects.has(signed.path), false);
});

test("transient metadata and truncated downloads preserve the upload for retry", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "retry.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));
  ctx.setInfoOverride(async () => ({
    data: null,
    error: Object.assign(new Error("storage unavailable"), { status: 503 }),
  }));
  const delayed = await ctx.materials.finalizeMaterialUpload(
    courseId,
    signed.materialId,
  );
  assert.equal(delayed.ok, false);
  assert.equal(delayed.ok ? "" : delayed.reason, "retryable");
  assert.equal(ctx.objects.has(signed.path), true);
  assert.equal(
    (
      await ctx.pg.query<{ upload_state: string }>(
        "select upload_state from course_materials where id=$1",
        [signed.materialId],
      )
    ).rows[0].upload_state,
    "reserved",
  );

  ctx.setInfoOverride(null);
  assert(
    (await ctx.materials.finalizeMaterialUpload(courseId, signed.materialId))
      .ok,
  );
  const material = await ctx.materials.getMaterial(courseId, signed.materialId);
  assert(material);
  ctx.setDownloadOverride(async () => ({
    data: new Blob([new Uint8Array([1])]),
    error: null,
  }));
  await assert.rejects(
    ctx.materials.downloadMaterialBytes(material),
    /download_incomplete/,
  );
  assert(await ctx.materials.getMaterial(courseId, signed.materialId));
  assert.equal(ctx.objects.has(signed.path), true);
});

test("a failed concurrent metadata check cannot remove an upload another finalizer committed", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "race.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));

  let releaseFirst!: () => void;
  const firstMayFinish = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let markFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    markFirstStarted = resolve;
  });
  let calls = 0;
  ctx.setInfoOverride(async () => {
    calls += 1;
    if (calls === 1) {
      markFirstStarted();
      await firstMayFinish;
      return { data: null, error: new Error("transient metadata failure") };
    }
    return { data: { size: 2 }, error: null };
  });

  const losingFinalizer = ctx.materials.finalizeMaterialUpload(
    courseId,
    signed.materialId,
  );
  await firstStarted;
  const winner = await ctx.materials.finalizeMaterialUpload(
    courseId,
    signed.materialId,
  );
  releaseFirst();
  const loser = await losingFinalizer;
  assert.deepEqual(winner, { ok: true, sizeBytes: 2 });
  assert.deepEqual(loser, { ok: true, sizeBytes: 2 });
  assert.equal(ctx.objects.has(signed.path), true);
  assert.equal(ctx.removed.includes(signed.path), false);
});

test("deletion keeps a tombstone until its upload token expires and cleans up recreation", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  await ctx.pg.query("update courses set starters='[\"stale\"]' where id=$1", [
    courseId,
  ]);
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "delete.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));
  assert(
    (await ctx.materials.finalizeMaterialUpload(courseId, signed.materialId))
      .ok,
  );
  assert.deepEqual(
    await ctx.materials.deleteMaterial(courseId, signed.materialId),
    { ok: true },
  );
  assert.deepEqual(
    (
      await ctx.pg.query<{
        starters: string[] | null;
        material_revision: number;
      }>("select starters, material_revision from courses where id=$1", [
        courseId,
      ])
    ).rows,
    [{ starters: null, material_revision: 1 }],
  );
  assert.equal(ctx.objects.has(signed.path), false);
  assert.equal(
    await ctx.materials.courseStorageUsedBytes(courseId),
    50 * 1024 * 1024,
  );
  assert.deepEqual(
    (
      await ctx.pg.query<{ upload_state: string }>(
        "select upload_state from course_materials where id=$1",
        [signed.materialId],
      )
    ).rows,
    [{ upload_state: "deleted" }],
  );

  // A still-valid signed token may recreate only this attempt's exact path.
  ctx.objects.set(signed.path, new Uint8Array([9, 9]));
  assert.equal(await ctx.materials.cleanupExpiredMaterialUploads(), 0);
  assert.equal(ctx.objects.has(signed.path), true);
  await ctx.pg.query(
    "update course_materials set upload_expires_at=now()-interval '1 second' where id=$1",
    [signed.materialId],
  );
  assert.equal(await ctx.materials.cleanupExpiredMaterialUploads(), 1);
  assert.equal(ctx.objects.has(signed.path), false);
});

test("processing leases admit one worker and block deletion until conditional release", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "lease.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));
  assert(
    (await ctx.materials.finalizeMaterialUpload(courseId, signed.materialId))
      .ok,
  );

  const claim = await ctx.materials.claimMaterialProcessing(
    courseId,
    signed.materialId,
  );
  assert(claim);
  assert.equal(
    await ctx.materials.claimMaterialProcessing(courseId, signed.materialId),
    null,
  );
  assert.deepEqual(
    await ctx.materials.deleteMaterial(courseId, signed.materialId),
    { ok: false, reason: "processing" },
  );
  await ctx.materials.releaseMaterialProcessing(
    signed.materialId,
    new Date(claim.getTime() + 1),
  );
  assert.equal(
    await ctx.materials.claimMaterialProcessing(courseId, signed.materialId),
    null,
  );
  await ctx.materials.releaseMaterialProcessing(signed.materialId, claim);
  const reclaimed = await ctx.materials.claimMaterialProcessing(
    courseId,
    signed.materialId,
  );
  assert(reclaimed);
  await ctx.materials.releaseMaterialProcessing(signed.materialId, reclaimed);

  await ctx.pg.query(
    "update course_materials set reading_generation_claimed_at=now() where id=$1",
    [signed.materialId],
  );
  assert.deepEqual(
    await ctx.materials.deleteMaterial(courseId, signed.materialId),
    { ok: false, reason: "processing" },
  );
  await ctx.pg.query(
    "update course_materials set reading_generation_claimed_at=now()-interval '16 minutes' where id=$1",
    [signed.materialId],
  );
  assert.deepEqual(
    await ctx.materials.deleteMaterial(courseId, signed.materialId),
    { ok: true },
  );
});

test("a processing claim racing deletion cannot leave a worker on a deleted material", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const signed = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "claim-delete-race.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(signed.ok);
  ctx.objects.set(signed.path, new Uint8Array([1, 2]));
  assert(
    (await ctx.materials.finalizeMaterialUpload(courseId, signed.materialId))
      .ok,
  );

  const [claim, deletion] = await Promise.all([
    ctx.materials.claimMaterialProcessing(courseId, signed.materialId),
    ctx.materials.deleteMaterial(courseId, signed.materialId),
  ]);
  if (claim) {
    assert.deepEqual(deletion, { ok: false, reason: "processing" });
    assert(await ctx.materials.getMaterial(courseId, signed.materialId));
  } else {
    assert.deepEqual(deletion, { ok: true });
    assert.equal(
      await ctx.materials.getMaterial(courseId, signed.materialId),
      null,
    );
  }
});

test("expired attempts stay isolated by path and cleanup removes their tombstones", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.pg.close());
  const old = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "old.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(old.ok);
  ctx.objects.set(old.path, new Uint8Array([1, 2]));
  await ctx.pg.query(
    "update course_materials set upload_expires_at=now()-interval '1 second' where id=$1",
    [old.materialId],
  );
  const expired = await ctx.materials.finalizeMaterialUpload(
    courseId,
    old.materialId,
  );
  assert.equal(expired.ok, false);
  assert.equal(ctx.objects.has(old.path), false);

  const fresh = await ctx.materials.createMaterialForUpload({
    courseId,
    userId: bob,
    fileName: "fresh.txt",
    mediaType: "text/plain",
    sizeBytes: 2,
  });
  assert(fresh.ok);
  assert.notEqual(fresh.path, old.path);
  ctx.objects.set(fresh.path, new Uint8Array([3, 4]));
  assert.equal(await ctx.materials.cleanupExpiredMaterialUploads(), 1);
  assert.equal(ctx.objects.has(fresh.path), true);
  assert.equal(
    (
      await ctx.pg.query("select id from course_materials where id=$1", [
        old.materialId,
      ])
    ).rows.length,
    0,
  );
});
