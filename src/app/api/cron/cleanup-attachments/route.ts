import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { isChatProofAvailable } from "@/lib/server/chat-proof-availability";
import { errorName, logEvent } from "@/lib/server/audit";
import {
  ATTACHMENT_RETENTION_DAYS,
  CHAT_UPLOADS_BUCKET,
  UNTRANSCRIBED_RETENTION_DAYS,
  deleteAttachmentRows,
  listExpiredAttachments,
  listPurgeableAttachments,
  markStoragePurged,
} from "@/lib/server/attachments";
import {
  cleanupExpiredMaterialUploads,
  sweepStalledMaterials,
} from "@/lib/server/course-materials";
import { drainCourseUploadCleanup } from "@/lib/server/course-upload-cleanup";
import { pruneRateLimits } from "@/lib/server/rate-limit";
import { getAdminClient } from "@/lib/supabase/admin";
import {
  drainChatUploadCleanup,
  reconcileChatUploadOrphans,
} from "@/lib/server/chat-upload-ledger";

export const maxDuration = 60;

function safeTokenMatch(provided: string | null, secret: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(`Bearer ${secret}`);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeTokenMatch(req.headers.get("authorization"), secret)) {
    return apiError(401, "unauthorized");
  }

  try {
    if (await isChatProofAvailable()) {
      const { cleanupExpiredChatProofGenerations } =
        await import("@/lib/server/chat-proofs");
      await cleanupExpiredChatProofGenerations();
    }
  } catch (error) {
    logEvent("proof_snapshot_cleanup_failed", { errorName: errorName(error) });
    return apiError(502, "cleanup_failed");
  }

  // Explicit deletions and abandoned uploads are independent of retention.
  // Keep the queue durable if Storage is unavailable so the next run retries.
  let queuedUploadsRemoved = 0;
  try {
    await reconcileChatUploadOrphans(500);
  } catch (error) {
    logEvent("chat_orphan_scan_failed", { errorName: errorName(error) });
  }
  try {
    for (let i = 0; i < 5; i++) {
      const removed = await drainChatUploadCleanup({ limit: 100 });
      queuedUploadsRemoved += removed;
      if (removed < 100) break;
    }
  } catch (error) {
    logEvent("chat_queue_cleanup_failed", { errorName: errorName(error) });
    return apiError(502, "cleanup_failed");
  }

  let expiredMaterialUploads = 0;
  let deletedCourseUploads = 0;
  try {
    expiredMaterialUploads = await cleanupExpiredMaterialUploads();
    deletedCourseUploads = await drainCourseUploadCleanup({ limit: 100 });
  } catch (error) {
    logEvent("course_upload_cleanup_failed", { errorName: errorName(error) });
    return apiError(502, "cleanup_failed");
  }

  if (
    !Number.isFinite(ATTACHMENT_RETENTION_DAYS) ||
    ATTACHMENT_RETENTION_DAYS <= 0
  ) {
    return Response.json({
      removed: 0,
      queuedUploadsRemoved,
      expiredMaterialUploads,
      deletedCourseUploads,
      retention: "disabled",
    });
  }

  const admin = getAdminClient();
  let purged = 0;
  let removed = 0;

  try {
    // Transcribed files: drop the bytes, keep the row so the conversation
    // still knows what was shared.
    for (let i = 0; i < 50; i++) {
      const batch = await listPurgeableAttachments(
        ATTACHMENT_RETENTION_DAYS,
        500,
      );
      if (batch.length === 0) break;

      const { error } = await admin.storage
        .from(CHAT_UPLOADS_BUCKET)
        .remove(batch.map((b) => b.storagePath));
      if (error) {
        logEvent("cron_cleanup_failed", { purged, errorName: error.name });
        return apiError(502, "cleanup_failed");
      }

      await markStoragePurged(batch.map((b) => b.id));
      purged += batch.length;
      if (batch.length < 500) break;
    }

    // Never-transcribed files, much older: no text substitute exists, so this
    // does lose the content. Kept as a last resort so storage cannot grow
    // without bound.
    for (let i = 0; i < 50; i++) {
      const batch = await listExpiredAttachments(
        UNTRANSCRIBED_RETENTION_DAYS,
        500,
      );
      if (batch.length === 0) break;

      const { error } = await admin.storage
        .from(CHAT_UPLOADS_BUCKET)
        .remove(batch.map((b) => b.storagePath));
      if (error) {
        logEvent("cron_cleanup_failed", { removed, errorName: error.name });
        return apiError(502, "cleanup_failed");
      }

      await deleteAttachmentRows(batch.map((b) => b.id));
      removed += batch.length;
      if (batch.length < 500) break;
    }
  } catch (err) {
    logEvent("cron_cleanup_failed", { removed, errorName: errorName(err) });
    return apiError(502, "cleanup_failed");
  }

  let prunedRateLimits = 0;
  try {
    prunedRateLimits = await pruneRateLimits();
  } catch (err) {
    logEvent("cron_prune_ratelimits_failed", { errorName: errorName(err) });
  }

  let stalledMaterials = 0;
  try {
    stalledMaterials = await sweepStalledMaterials();
  } catch (err) {
    logEvent("cron_sweep_materials_failed", { errorName: errorName(err) });
  }

  logEvent("cron_cleanup", {
    purged,
    removed,
    prunedRateLimits,
    stalledMaterials,
  });
  return Response.json({
    purged,
    removed,
    queuedUploadsRemoved,
    expiredMaterialUploads,
    deletedCourseUploads,
    prunedRateLimits,
    stalledMaterials,
  });
}
