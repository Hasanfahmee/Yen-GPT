import "dotenv/config";

import {
  ATTACHMENT_RETENTION_DAYS,
  CHAT_UPLOADS_BUCKET,
  UNTRANSCRIBED_RETENTION_DAYS,
  deleteAttachmentRows,
  listExpiredAttachments,
  listPurgeableAttachments,
  markStoragePurged,
} from "../src/lib/server/attachments";
import {
  drainChatUploadCleanup,
  reconcileChatUploadOrphans,
} from "../src/lib/server/chat-upload-ledger";
import { cleanupExpiredMaterialUploads } from "../src/lib/server/course-materials";
import { drainCourseUploadCleanup } from "../src/lib/server/course-upload-cleanup";
import { getAdminClient } from "../src/lib/supabase/admin";
import { isChatProofAvailable } from "../src/lib/server/chat-proof-availability";

const BATCH = 500;

async function main() {
  if (await isChatProofAvailable()) {
    const { cleanupExpiredChatProofGenerations } =
      await import("../src/lib/server/chat-proofs");
    await cleanupExpiredChatProofGenerations();
  }

  // Explicit removals and interrupted uploads must be drained even when
  // retention is disabled. The receipt ledger survives chat deletion, unlike
  // the attachment row the old script used as its only cleanup record.
  const queued = await reconcileChatUploadOrphans(BATCH);
  let queuedRemoved = 0;
  for (let i = 0; i < 5; i++) {
    const removed = await drainChatUploadCleanup({ limit: BATCH });
    queuedRemoved += removed;
    if (removed < BATCH) break;
  }

  // Keep the command-line maintenance path aligned with the scheduled route:
  // expired signed upload attempts and course/account deletion queues are
  // independent of attachment retention.
  const expiredMaterialUploads = await cleanupExpiredMaterialUploads();
  const deletedCourseUploads = await drainCourseUploadCleanup({ limit: BATCH });

  if (
    !Number.isFinite(ATTACHMENT_RETENTION_DAYS) ||
    ATTACHMENT_RETENTION_DAYS <= 0
  ) {
    console.log(
      `retention disabled; queued ${queued} orphan objects, removed ${queuedRemoved} queued chat uploads, expired ${expiredMaterialUploads} material uploads, and removed ${deletedCourseUploads} queued course uploads`,
    );
    return;
  }

  const admin = getAdminClient();
  let purged = 0;
  let removed = 0;

  // Transcribed attachments retain their row and transcript after their bytes
  // are removed. This is the same retention contract as the scheduled route.
  for (let i = 0; i < 50; i++) {
    const batch = await listPurgeableAttachments(
      ATTACHMENT_RETENTION_DAYS,
      BATCH,
    );
    if (batch.length === 0) break;
    const { error } = await admin.storage
      .from(CHAT_UPLOADS_BUCKET)
      .remove(batch.map((entry) => entry.storagePath));
    if (error) throw new Error(`storage_cleanup_failed: ${error.message}`);
    await markStoragePurged(batch.map((entry) => entry.id));
    purged += batch.length;
    if (batch.length < BATCH) break;
  }

  // Only untranscribed attachments are eventually deleted altogether, and
  // only after the longer fallback retention window.
  if (
    Number.isFinite(UNTRANSCRIBED_RETENTION_DAYS) &&
    UNTRANSCRIBED_RETENTION_DAYS > 0
  ) {
    for (let i = 0; i < 50; i++) {
      const batch = await listExpiredAttachments(
        UNTRANSCRIBED_RETENTION_DAYS,
        BATCH,
      );
      if (batch.length === 0) break;
      const { error } = await admin.storage
        .from(CHAT_UPLOADS_BUCKET)
        .remove(batch.map((entry) => entry.storagePath));
      if (error) throw new Error(`storage_cleanup_failed: ${error.message}`);
      await deleteAttachmentRows(batch.map((entry) => entry.id));
      removed += batch.length;
      if (batch.length < BATCH) break;
    }
  }

  console.log(
    `purged ${purged} transcribed attachments, removed ${removed} untranscribed attachments, queued ${queued} orphan objects, removed ${queuedRemoved} queued chat uploads, expired ${expiredMaterialUploads} material uploads, and removed ${deletedCourseUploads} queued course uploads`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
