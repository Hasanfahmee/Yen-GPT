import type { NextRequest } from "next/server";

import { apiError } from "@/lib/server/api-error";
import { errorName, logEvent } from "@/lib/server/audit";
import { bytesMatchMediaType } from "@/lib/server/attachments";
import { refreshCourseStarters } from "@/lib/server/course-chat";
import { guardCourse } from "@/lib/server/course-guard";
import {
  claimMaterialProcessing,
  countChunks,
  deleteChunksForMaterial,
  downloadMaterialBytes,
  getMaterial,
  insertChunkRows,
  nextPendingChunks,
  releaseMaterialProcessing,
  saveChunkEmbeddings,
  setMaterialStatus,
} from "@/lib/server/course-materials";
import { MAP_REDUCE_CHARS, sizeTier } from "@/lib/server/ai/reading";
import {
  advanceReadingGeneration,
  savePageText,
  type ReadingPhase,
} from "@/lib/server/reading";
import {
  chunkPages,
  chunkPlainText,
  EMBED_BATCH_SIZE,
  EMBEDDING_MODEL,
  embedTexts,
  type ChunkInput,
} from "@/lib/server/rag";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import {
  beginUsage,
  deleteUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";

export const maxDuration = 60;

const PROCESS_CALLS_PER_MINUTE = 60;

type Progress = {
  status: "processing" | "ready" | "failed";
  embedded: number;
  total: number;
  phase?: string;
  error?: string | null;
  retryAfterMs?: number;
};

function describeError(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    parts.push(`${current.name}: ${current.message.slice(0, 200)}`);
    current = current.cause;
  }
  return parts.join(" <- ") || String(err).slice(0, 200);
}

function progress(p: Progress): Response {
  return Response.json(p);
}

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; materialId: string }> },
) {
  const { id, materialId } = await ctx.params;
  const guard = await guardCourse(id, { instructor: true });
  if (!guard.ok) return guard.response;
  const { user } = guard;

  const limit = await checkCustomLimit(
    `course-process:${user.id}`,
    PROCESS_CALLS_PER_MINUTE,
  );
  if (!limit.allowed) {
    return apiError(429, "rate_limited", "Slow down a moment.", {
      retryAfterSeconds: limit.retryAfterSeconds,
    });
  }

  const initialMaterial = await getMaterial(id, materialId);
  if (!initialMaterial) {
    return apiError(404, "not_found", "That file no longer exists.");
  }

  if (initialMaterial.status === "ready") {
    const counts = await countChunks(materialId);
    return progress({
      status: "ready",
      embedded: counts.embedded,
      total: counts.total,
    });
  }

  const claimedAt = await claimMaterialProcessing(id, materialId);
  if (!claimedAt) {
    const current = await getMaterial(id, materialId);
    if (!current) {
      return apiError(404, "not_found", "That file no longer exists.");
    }
    const currentCounts = await countChunks(materialId);
    return progress({
      status: current.status === "ready" ? "ready" : "processing",
      embedded: currentCounts.embedded,
      total: currentCounts.total,
      phase: "busy",
      retryAfterMs: 1000,
    });
  }

  try {
    // The claim may have waited for another worker to finish. Reload every
    // field used below so this worker cannot act on the pre-claim snapshot.
    const material = await getMaterial(id, materialId);
    if (!material) {
      return apiError(404, "not_found", "That file no longer exists.");
    }
    if (material.status === "ready") {
      const currentCounts = await countChunks(materialId);
      return progress({
        status: "ready",
        embedded: currentCounts.embedded,
        total: currentCounts.total,
      });
    }

    if (material.status === "failed") {
      await deleteChunksForMaterial(materialId);
      await setMaterialStatus(id, materialId, "processing");
    }

    const counts = await countChunks(materialId);

    if (counts.total === 0) {
      try {
        const bytes = await downloadMaterialBytes(material);
        let chunks: ChunkInput[];
        let pages: string[];
        // Branch on the actual bytes, not the declared mediaType. Browsers upload
        // PDFs as application/octet-stream often enough that trusting the header
        // sent real PDFs down the plaintext path, where every chunk is stamped
        // page: null and citations lose their page numbers for good.
        if (bytesMatchMediaType(bytes, "application/pdf")) {
          const { extractText, getDocumentProxy } = await import("unpdf");
          const pdf = await getDocumentProxy(bytes);
          const extracted = await extractText(pdf);
          pages = extracted.text;
          chunks = chunkPages(pages);
        } else if (material.mediaType === "application/pdf") {
          throw new Error("content_mismatch");
        } else {
          const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
          pages = [text];
          chunks = chunkPlainText(text);
        }
        if (chunks.length === 0) {
          await setMaterialStatus(
            id,
            materialId,
            "failed",
            "No readable text found in this file. Scanned image PDFs are not supported yet.",
          );
          return progress({
            status: "failed",
            embedded: 0,
            total: 0,
            error: "No readable text found in this file.",
          });
        }

        // A book-length document is not one reading assignment, and no amount of
        // context engineering makes "did you understand this?" a coherent single
        // session over it. Say so here rather than degrading quietly later.
        if (material.kind === "reading" && sizeTier(pages) === "too-large") {
          await setMaterialStatus(
            id,
            materialId,
            "failed",
            `This document is too long for a single reading session. Split it into chapters or extracts of under ${Math.round(MAP_REDUCE_CHARS / 1000)}k characters and upload those.`,
          );
          return progress({
            status: "failed",
            embedded: 0,
            total: 0,
            error: "This document is too long for a single reading session.",
          });
        }

        // Only reading files need their text kept: it is the input to question
        // generation. Reference files are served by their chunks alone.
        if (material.kind === "reading") {
          await savePageText(materialId, pages);
        }
        await insertChunkRows(materialId, id, chunks);
        logEvent("course_material_extracted", {
          courseId: id,
          materialId,
          chunks: chunks.length,
          pages: pages.length,
        });
        return progress({
          status: "processing",
          embedded: 0,
          total: chunks.length,
        });
      } catch (err) {
        await setMaterialStatus(
          id,
          materialId,
          "failed",
          "Could not read this file. Check that it is a text-based PDF, plain text, or Markdown.",
        );
        logEvent("course_material_extract_failed", {
          courseId: id,
          materialId,
          errorName: errorName(err),
          detail: describeError(err),
        });
        return progress({
          status: "failed",
          embedded: 0,
          total: 0,
          error: "Could not read this file.",
        });
      }
    }

    const finish = async (total: number): Promise<Response> => {
      let phase: ReadingPhase | null;
      try {
        phase = await advanceReadingGeneration({
          course: guard.course,
          materialId,
          userId: user.id,
        });
      } catch (err) {
        if (isUsageBudgetExceeded(err)) {
          return apiError(
            429,
            "budget_exceeded",
            "You have used today's AI budget. It resets at midnight UTC.",
          );
        }
        throw err;
      }
      if (phase) {
        return progress({
          status: "processing",
          embedded: total,
          total,
          phase,
          retryAfterMs: phase === "busy" ? 1000 : undefined,
        });
      }

      await setMaterialStatus(id, materialId, "ready", null);
      logEvent("course_material_ready", {
        courseId: id,
        materialId,
        chunks: total,
      });
      await refreshCourseStarters(guard.course, user.id);
      return progress({ status: "ready", embedded: total, total });
    };

    const batch = await nextPendingChunks(materialId, EMBED_BATCH_SIZE);
    if (batch.length === 0) return await finish(counts.total);

    const usageId = await beginUsage({
      userId: user.id,
      kind: "embed",
      model: EMBEDDING_MODEL,
    });
    try {
      const { embeddings, tokens } = await embedTexts(
        batch.map((p) => p.content),
      );
      await saveChunkEmbeddings(
        batch.map((p, i) => ({ id: p.id, embedding: embeddings[i] })),
      );
      await finishUsage(usageId, tokens, 0);
    } catch (err) {
      await deleteUsage(usageId);
      logEvent("course_material_embed_failed", {
        courseId: id,
        materialId,
        errorName: errorName(err),
        detail: describeError(err),
      });
      return apiError(
        502,
        "embed_failed",
        "Embedding hit a snag. Retry in a moment.",
      );
    }

    const after = await countChunks(materialId);
    if (after.embedded >= after.total) return await finish(after.total);

    return progress({
      status: "processing",
      embedded: after.embedded,
      total: after.total,
    });
  } finally {
    await releaseMaterialProcessing(materialId, claimedAt);
  }
}
