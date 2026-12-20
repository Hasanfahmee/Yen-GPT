import "server-only";

import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  buildChatProofCoverage,
  chatProofContentSchema,
  chatProofRevisionSchema,
  computeChatProofSourceHash,
  savedChatProofSnapshotSchema,
  validateChatProofEvidence,
  type ChatProofRevision,
  type ChatProofSource,
  type ChatProofStatus,
  type SavedChatProofSnapshot,
} from "@/lib/chat-proof";
import { db, schema } from "@/lib/db";
import { isChatProofAvailable } from "@/lib/server/chat-proof-availability";
import {
  CHAT_PROOF_GENERATOR_VERSION,
  CHAT_PROOF_MODEL,
  extractChatProofChunk,
  needsChatProofChunking,
  planChatProofChunks,
  synthesizeChatProof,
  type ChatProofChunkArtifact,
  type ChatProofGeneratorResult,
} from "@/lib/server/ai/chat-proof";
import {
  beginUsage,
  cancelUsage,
  finishUsage,
  isUsageBudgetExceeded,
} from "@/lib/server/usage";
import { checkCustomLimit } from "@/lib/server/rate-limit";
import { logEvent } from "@/lib/server/audit";
import {
  classifyChatProofRuntimeError,
  getChatProofFailureTelemetry,
  type ChatProofFailureStage,
  type ChatProofRuntimeFailure,
} from "@/lib/server/chat-proof-errors";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = typeof db | Tx;
type RevisionRow = typeof schema.chatProofRevisions.$inferSelect;
type RevisionDtoRow = Pick<
  RevisionRow,
  | "id"
  | "proofId"
  | "version"
  | "content"
  | "sourceHash"
  | "sourceMessageIds"
  | "coverage"
  | "createdAt"
>;
type GenerationRow = typeof schema.chatProofGenerations.$inferSelect;
const revisionDtoFields = {
  id: schema.chatProofRevisions.id,
  proofId: schema.chatProofRevisions.proofId,
  version: schema.chatProofRevisions.version,
  content: schema.chatProofRevisions.content,
  sourceHash: schema.chatProofRevisions.sourceHash,
  sourceMessageIds: schema.chatProofRevisions.sourceMessageIds,
  coverage: schema.chatProofRevisions.coverage,
  createdAt: schema.chatProofRevisions.createdAt,
};
// Match JavaScript String.trim() when checking message eligibility in SQL.
const MESSAGE_TRIM_CHARACTERS =
  "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
type CachedChunk = { hash: string; artifact: ChatProofChunkArtifact };
const LEASE_MS = 2 * 60_000;
const RETENTION_MS = 24 * 60 * 60_000;

export class ChatProofError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 409,
    public readonly unavailableAttachments: string[] = [],
  ) {
    super(message);
    this.name = "ChatProofError";
  }
}

const notFound = () =>
  new ChatProofError("not_found", "Chat or proof not found.", 404);

/** One SQL statement captures messages and linked attachments from one MVCC
 * snapshot. No transaction spans a provider call, and no course material is read. */
async function readSnapshot(
  reader: Reader,
  chatId: string,
  userId: string,
): Promise<SavedChatProofSnapshot> {
  const [row] = await reader
    .select({
      chatId: schema.chats.id,
      messages: sql<ChatProofSource["messages"]>`coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'role', m.role,
        'content', m.content, 'createdAt', m.created_at) order by m.created_at, m.id)
      from ${schema.chatMessages} m where m.chat_id = ${chatId}
    ), '[]'::jsonb)`,
      attachments: sql<ChatProofSource["attachments"]>`coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'messageId', a.message_id,
        'fileName', a.file_name, 'mediaType', a.media_type, 'transcript', a.transcript,
        'storageDeletedAt', a.storage_deleted_at) order by a.message_id, a.id)
      from ${schema.chatAttachments} a
      join ${schema.chatMessages} m on m.id = a.message_id and m.chat_id = a.chat_id
      where a.chat_id = ${chatId} and a.user_id = ${userId}
    ), '[]'::jsonb)`,
    })
    .from(schema.chats)
    .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)));
  if (!row) throw notFound();
  const source: ChatProofSource = {
    ...row,
    messages: row.messages.map((m) => ({
      ...m,
      createdAt: new Date(m.createdAt).toISOString(),
    })),
    attachments: row.attachments.map((a) => ({
      ...a,
      storageDeletedAt: a.storageDeletedAt
        ? new Date(a.storageDeletedAt).toISOString()
        : null,
    })),
  };
  return {
    ...source,
    coverage: buildChatProofCoverage(source),
    sourceHash: await computeChatProofSourceHash(source),
  };
}

function revisionDto(row: RevisionDtoRow, chatId: string): ChatProofRevision {
  return chatProofRevisionSchema.parse({
    id: row.id,
    proofId: row.proofId,
    chatId,
    version: row.version,
    content: row.content,
    sourceHash: row.sourceHash,
    sourceLastMessageId: Array.isArray(row.sourceMessageIds)
      ? (row.sourceMessageIds.at(-1) ?? null)
      : null,
    coverage: row.coverage,
    createdAt: row.createdAt.toISOString(),
  });
}

/** Expired in-flight calls fail closed: without provider idempotency a retry
 * cannot safely determine whether the old worker already incurred a charge. */
export async function cleanupExpiredChatProofGenerations(): Promise<void> {
  await cleanupExpiredChatProofGenerationsFor(db);
}

async function cleanupExpiredChatProofGenerationsFor(
  reader: Reader,
  scope?: { proofId: string; generationId?: string },
): Promise<void> {
  const scopeFilter = scope
    ? and(
        eq(schema.chatProofGenerations.proofId, scope.proofId),
        scope.generationId
          ? eq(schema.chatProofGenerations.id, scope.generationId)
          : undefined,
      )
    : undefined;
  await reader
    .update(schema.chatProofGenerations)
    .set({
      status: "failed",
      error: "generation_expired",
      reason:
        "This generation expired. Its previous proof is preserved; you can explicitly retry generation.",
      snapshot: null,
      chunkResults: null,
      leaseToken: null,
      leaseExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        scopeFilter,
        inArray(schema.chatProofGenerations.status, ["pending", "running"]),
        or(
          lt(schema.chatProofGenerations.expiresAt, new Date()),
          and(
            eq(schema.chatProofGenerations.status, "running"),
            lt(schema.chatProofGenerations.leaseExpiresAt, new Date()),
          ),
        ),
      ),
    );
}

export async function getChatProofStatus(
  chatId: string,
  userId: string,
  options: { lightweightNoProof?: boolean } = {},
): Promise<ChatProofStatus> {
  let available: boolean | undefined;
  let existingProof: typeof schema.chatProofs.$inferSelect | undefined;
  if (options.lightweightNoProof) {
    available = await isChatProofAvailable();
    const hasUserMessages = sql<boolean>`exists (
          select 1 from ${schema.chatMessages} m
          where m.chat_id = ${chatId} and m.role = 'user'
            and btrim(m.content, ${MESSAGE_TRIM_CHARACTERS}) <> ''
        )`;
    const ownedChat = and(
      eq(schema.chats.id, chatId),
      eq(schema.chats.userId, userId),
    );
    const [chat] = available
      ? await db
          .select({ hasUserMessages, proof: schema.chatProofs })
          .from(schema.chats)
          .leftJoin(
            schema.chatProofs,
            eq(schema.chatProofs.chatId, schema.chats.id),
          )
          .where(ownedChat)
      : await db
          .select({ hasUserMessages, proof: sql<null>`null` })
          .from(schema.chats)
          .where(ownedChat);
    if (!chat) throw notFound();
    existingProof = chat.proof ?? undefined;
    if (!existingProof) {
      return {
        proof: null,
        generation: null,
        stale: false,
        hasUserMessages: chat.hasUserMessages,
        // No freshness comparison is needed until a proof exists. Generation
        // and the default status contract always compute the exact hash.
        sourceHash: "",
        outcome: null,
        reason: available
          ? null
          : "Proof storage is being prepared. Please try again later.",
      };
    }
  }
  const snapshot = await readSnapshot(db, chatId, userId);
  const empty: ChatProofStatus = {
    proof: null,
    generation: null,
    stale: false,
    hasUserMessages: snapshot.messages.some(
      (m) => m.role === "user" && m.content.trim().length > 0,
    ),
    sourceHash: snapshot.sourceHash,
    outcome: null,
    reason: null,
  };
  if (!(available ?? (await isChatProofAvailable())))
    return {
      ...empty,
      reason: "Proof storage is being prepared. Please try again later.",
    };
  const proof =
    existingProof ??
    (
      await db
        .select()
        .from(schema.chatProofs)
        .where(eq(schema.chatProofs.chatId, chatId))
    )[0];
  if (!proof) return empty;
  await cleanupExpiredChatProofGenerationsFor(db, { proofId: proof.id });
  const [revision] = proof.currentRevisionId
    ? await db
        .select(revisionDtoFields)
        .from(schema.chatProofRevisions)
        .where(
          and(
            eq(schema.chatProofRevisions.proofId, proof.id),
            eq(schema.chatProofRevisions.id, proof.currentRevisionId),
          ),
        )
    : [];
  const generations = await db
    .select({
      id: schema.chatProofGenerations.id,
      sourceHash: schema.chatProofGenerations.sourceHash,
      generatorVersion: schema.chatProofGenerations.generatorVersion,
      baseRevisionId: schema.chatProofGenerations.baseRevisionId,
      status: schema.chatProofGenerations.status,
      phase: schema.chatProofGenerations.phase,
      completedChunks: schema.chatProofGenerations.completedChunks,
      totalChunks: schema.chatProofGenerations.totalChunks,
      outcome: schema.chatProofGenerations.outcome,
      reason: schema.chatProofGenerations.reason,
      error: schema.chatProofGenerations.error,
    })
    .from(schema.chatProofGenerations)
    .where(eq(schema.chatProofGenerations.proofId, proof.id))
    .orderBy(
      desc(schema.chatProofGenerations.createdAt),
      desc(schema.chatProofGenerations.id),
    );
  const generation =
    generations.find((g) => g.status === "pending" || g.status === "running") ??
    generations.find(
      (g) =>
        g.sourceHash === snapshot.sourceHash &&
        g.generatorVersion === CHAT_PROOF_GENERATOR_VERSION,
    ) ??
    generations[0];
  return {
    ...empty,
    proof: revision ? revisionDto(revision, chatId) : null,
    stale:
      !!revision &&
      revision.sourceHash !== snapshot.sourceHash &&
      !generations.some(
        (g) =>
          g.sourceHash === snapshot.sourceHash &&
          g.status === "completed" &&
          g.outcome === "no_material_change" &&
          g.baseRevisionId === revision.id,
      ),
    generation: generation
      ? {
          id: generation.id,
          status: generation.status as NonNullable<
            ChatProofStatus["generation"]
          >["status"],
          phase: generation.phase,
          completedChunks: generation.completedChunks,
          totalChunks: generation.totalChunks,
          ...(generation.error ? { error: generation.error } : {}),
        }
      : null,
    outcome:
      (generation?.outcome as ChatProofStatus["outcome"]) ??
      (revision ? "ready" : null),
    reason: generation?.reason ?? null,
  };
}

export async function listChatProofs(
  userId: string,
): Promise<ChatProofRevision[]> {
  if (!(await isChatProofAvailable())) return [];
  const rows = await db
    .select({ revision: revisionDtoFields, chatId: schema.chats.id })
    .from(schema.chatProofs)
    .innerJoin(schema.chats, eq(schema.chatProofs.chatId, schema.chats.id))
    .innerJoin(
      schema.chatProofRevisions,
      and(
        eq(schema.chatProofRevisions.proofId, schema.chatProofs.id),
        eq(schema.chatProofRevisions.id, schema.chatProofs.currentRevisionId),
      ),
    )
    .where(eq(schema.chats.userId, userId))
    .orderBy(desc(schema.chatProofRevisions.createdAt));
  return rows.map((row) => revisionDto(row.revision, row.chatId));
}

export async function getChatProof(
  proofId: string,
  userId: string,
  version?: number,
): Promise<{
  revision: ChatProofRevision;
  versions: { version: number; createdAt: string }[];
  stale: boolean;
} | null> {
  if (!z.string().uuid().safeParse(proofId).success) return null;
  if (!(await isChatProofAvailable())) return null;
  const [proof] = await db
    .select({ proof: schema.chatProofs })
    .from(schema.chatProofs)
    .innerJoin(schema.chats, eq(schema.chatProofs.chatId, schema.chats.id))
    .where(
      and(eq(schema.chatProofs.id, proofId), eq(schema.chats.userId, userId)),
    );
  if (!proof) return null;
  if (version === undefined && !proof.proof.currentRevisionId) return null;
  const [[row], revisions] = await Promise.all([
    db
      .select(revisionDtoFields)
      .from(schema.chatProofRevisions)
      .where(
        and(
          eq(schema.chatProofRevisions.proofId, proofId),
          version === undefined
            ? eq(schema.chatProofRevisions.id, proof.proof.currentRevisionId!)
            : eq(schema.chatProofRevisions.version, version),
        ),
      )
      .limit(1),
    db
      .select({
        version: schema.chatProofRevisions.version,
        createdAt: schema.chatProofRevisions.createdAt,
      })
      .from(schema.chatProofRevisions)
      .where(eq(schema.chatProofRevisions.proofId, proofId))
      .orderBy(desc(schema.chatProofRevisions.version)),
  ]);
  if (!row) return null;
  const snapshot = await readSnapshot(db, proof.proof.chatId, userId);
  const [assessed] = await db
    .select({ id: schema.chatProofGenerations.id })
    .from(schema.chatProofGenerations)
    .where(
      and(
        eq(schema.chatProofGenerations.proofId, proofId),
        eq(schema.chatProofGenerations.baseRevisionId, row.id),
        eq(schema.chatProofGenerations.sourceHash, snapshot.sourceHash),
        eq(schema.chatProofGenerations.status, "completed"),
        eq(schema.chatProofGenerations.outcome, "no_material_change"),
      ),
    )
    .limit(1);
  return {
    revision: revisionDto(row, proof.proof.chatId),
    versions: revisions.map((r) => ({
      version: r.version,
      createdAt: r.createdAt.toISOString(),
    })),
    stale: row.sourceHash !== snapshot.sourceHash && !assessed,
  };
}

export async function deleteChatProof(
  chatId: string,
  userId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [chat] = await tx
      .select({ id: schema.chats.id })
      .from(schema.chats)
      .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
      .for("update");
    if (!chat) throw notFound();
    await tx
      .delete(schema.chatProofs)
      .where(eq(schema.chatProofs.chatId, chatId));
  });
}

export async function startChatProof(
  chatId: string,
  userId: string,
  args: { requestId: string; availableTextOnly?: boolean },
): Promise<ChatProofStatus> {
  const generationId = await db.transaction(async (tx) => {
    const [chat] = await tx
      .select({ id: schema.chats.id })
      .from(schema.chats)
      .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
      .for("update");
    if (!chat) throw notFound();
    await tx.insert(schema.chatProofs).values({ chatId }).onConflictDoNothing();
    const [proof] = await tx
      .select()
      .from(schema.chatProofs)
      .where(eq(schema.chatProofs.chatId, chatId));
    await cleanupExpiredChatProofGenerationsFor(tx, { proofId: proof.id });
    const existing = await tx
      .select({
        id: schema.chatProofGenerations.id,
        requestId: schema.chatProofGenerations.requestId,
        requestIds: schema.chatProofGenerations.requestIds,
        sourceHash: schema.chatProofGenerations.sourceHash,
        generatorVersion: schema.chatProofGenerations.generatorVersion,
        status: schema.chatProofGenerations.status,
      })
      .from(schema.chatProofGenerations)
      .where(eq(schema.chatProofGenerations.proofId, proof.id));
    const sameRequest = existing.find(
      (g) =>
        g.requestId === args.requestId ||
        (g.requestIds as string[]).includes(args.requestId),
    );
    if (sameRequest) return sameRequest.id;
    const active = existing.find(
      (g) => g.status === "pending" || g.status === "running",
    );
    if (active) {
      await tx
        .update(schema.chatProofGenerations)
        .set({
          requestIds: [...(active.requestIds as string[]), args.requestId],
        })
        .where(eq(schema.chatProofGenerations.id, active.id));
      return active.id;
    }
    const snapshot = await readSnapshot(tx, chatId, userId);
    const sameSource = existing.find(
      (g) =>
        g.sourceHash === snapshot.sourceHash &&
        g.generatorVersion === CHAT_PROOF_GENERATOR_VERSION,
    );
    if (sameSource && sameSource.status !== "failed") {
      await tx
        .update(schema.chatProofGenerations)
        .set({
          requestIds: [...(sameSource.requestIds as string[]), args.requestId],
        })
        .where(eq(schema.chatProofGenerations.id, sameSource.id));
      return sameSource.id;
    }
    if (
      snapshot.coverage.unavailableAttachments.length &&
      !args.availableTextOnly
    ) {
      const pending = snapshot.attachments.some(
        (a) => a.transcript === null && !a.storageDeletedAt,
      );
      throw new ChatProofError(
        pending ? "attachments_processing" : "attachments_unavailable",
        pending
          ? "Some linked files do not yet have extracted text. Wait for processing or explicitly use available sent text."
          : "Some linked files no longer have readable source text. You can explicitly use available sent text.",
        409,
        snapshot.coverage.unavailableAttachments,
      );
    }
    const validated = savedChatProofSnapshotSchema.safeParse(snapshot);
    if (!validated.success)
      throw new ChatProofError(
        "source_limit_exceeded",
        "This conversation exceeds the supported proof source limits.",
        422,
      );
    let totalChunks = 0;
    try {
      totalChunks = needsChatProofChunking(snapshot)
        ? planChatProofChunks(snapshot).length
        : 0;
    } catch {
      throw new ChatProofError(
        "source_limit_exceeded",
        "This conversation exceeds the supported proof source limits.",
        422,
      );
    }
    const hasUserMessages = snapshot.messages.some(
      (m) => m.role === "user" && m.content.trim().length > 0,
    );
    if (sameSource) {
      // Only an explicitly new request key retries a failed attempt. Keep the
      // complete key history so late retries of old HTTP requests never charge
      // again. A live token cannot reach this branch.
      await tx
        .update(schema.chatProofGenerations)
        .set({
          requestIds: [...(sameSource.requestIds as string[]), args.requestId],
          baseRevisionId: proof.currentRevisionId,
          status: "pending",
          phase: totalChunks ? "extract" : "generate",
          snapshot,
          chunkResults: [],
          completedChunks: 0,
          totalChunks,
          expiresAt: new Date(Date.now() + RETENTION_MS),
          leaseToken: null,
          leaseExpiresAt: null,
          outcome: null,
          reason: null,
          error: null,
          updatedAt: new Date(),
        })
        .where(eq(schema.chatProofGenerations.id, sameSource.id));
      return sameSource.id;
    }
    const [generation] = await tx
      .insert(schema.chatProofGenerations)
      .values({
        proofId: proof.id,
        requestId: args.requestId,
        requestIds: [args.requestId],
        sourceHash: snapshot.sourceHash,
        generatorVersion: CHAT_PROOF_GENERATOR_VERSION,
        baseRevisionId: proof.currentRevisionId,
        status: hasUserMessages ? "pending" : "completed",
        phase: totalChunks ? "extract" : "generate",
        snapshot: hasUserMessages ? snapshot : null,
        chunkResults: hasUserMessages ? [] : null,
        totalChunks,
        expiresAt: new Date(Date.now() + RETENTION_MS),
        outcome: hasUserMessages ? null : "insufficient_evidence",
        reason: hasUserMessages
          ? null
          : "Share some reasoning in a sent message before generating a proof.",
      })
      .returning();
    return generation.id;
  });
  return advanceChatProof(chatId, userId, generationId);
}

function leasePredicate(generationId: string, token: string) {
  return and(
    eq(schema.chatProofGenerations.id, generationId),
    eq(schema.chatProofGenerations.status, "running"),
    eq(schema.chatProofGenerations.leaseToken, token),
    sql`${schema.chatProofGenerations.leaseExpiresAt} > now()`,
  );
}

function failure(
  error: unknown,
  stage: ChatProofFailureStage,
): ChatProofRuntimeFailure {
  if (isUsageBudgetExceeded(error))
    return {
      error: "budget_exceeded",
      reason:
        "Your daily AI allowance has been used. Your previous proof is preserved.",
      telemetry: getChatProofFailureTelemetry(error, stage),
    };
  if (error instanceof ChatProofError)
    return {
      error: error.code,
      reason: error.message,
      telemetry: getChatProofFailureTelemetry(error, stage),
    };
  return classifyChatProofRuntimeError(error, stage);
}

/** One lease admits at most one bounded provider request. Token-conditional
 * commits and database deletion triggers reject late or superseded workers. */
export async function advanceChatProof(
  chatId: string,
  userId: string,
  generationId: string,
): Promise<ChatProofStatus> {
  const token = randomUUID();
  const claimed = await db.transaction(async (tx) => {
    const [owned] = await tx
      .select({ proof: schema.chatProofs })
      .from(schema.chatProofs)
      .innerJoin(schema.chats, eq(schema.chatProofs.chatId, schema.chats.id))
      .where(and(eq(schema.chats.id, chatId), eq(schema.chats.userId, userId)))
      .for("update");
    if (!owned) throw notFound();
    await cleanupExpiredChatProofGenerationsFor(tx, {
      proofId: owned.proof.id,
      generationId,
    });
    const [generation] = await tx
      .select()
      .from(schema.chatProofGenerations)
      .where(
        and(
          eq(schema.chatProofGenerations.id, generationId),
          eq(schema.chatProofGenerations.proofId, owned.proof.id),
        ),
      )
      .for("update");
    if (!generation) throw notFound();
    if (generation.status !== "pending") return null;
    if (generation.baseRevisionId !== owned.proof.currentRevisionId) {
      await tx
        .update(schema.chatProofGenerations)
        .set({
          status: "failed",
          error: "superseded",
          snapshot: null,
          chunkResults: null,
        })
        .where(eq(schema.chatProofGenerations.id, generation.id));
      return null;
    }
    const [row] = await tx
      .update(schema.chatProofGenerations)
      .set({
        status: "running",
        leaseToken: token,
        leaseExpiresAt: new Date(Date.now() + LEASE_MS),
        updatedAt: new Date(),
      })
      .where(eq(schema.chatProofGenerations.id, generationId))
      .returning();
    return row;
  });
  if (!claimed) return getChatProofStatus(chatId, userId);
  const startedAt = Date.now();
  let usageId: string | undefined;
  let providerInvoked = false;
  let stage: ChatProofFailureStage = "prepare";
  try {
    const snapshot = savedChatProofSnapshotSchema.parse(claimed.snapshot);
    const [previousRow] = claimed.baseRevisionId
      ? await db
          .select()
          .from(schema.chatProofRevisions)
          .where(
            and(
              eq(schema.chatProofRevisions.proofId, claimed.proofId),
              eq(schema.chatProofRevisions.id, claimed.baseRevisionId),
            ),
          )
      : [];
    const previousProof = previousRow
      ? revisionDto(previousRow, chatId)
      : undefined;
    const chunkResults = (claimed.chunkResults ?? []) as CachedChunk[];
    const beforeProviderCall = async () => {
      if (usageId)
        throw new ChatProofError(
          "duplicate_provider_call",
          "This phase already invoked the proof provider.",
        );
      stage = "prepare";
      const limit = await checkCustomLimit(`proof:${userId}`, 12);
      if (!limit.allowed)
        throw new ChatProofError(
          "rate_limited",
          "Please wait a minute before generating another proof.",
          429,
        );
      usageId = await beginUsage({
        userId,
        kind: "proof",
        model: CHAT_PROOF_MODEL,
      });
      const [stillOwned] = await db
        .update(schema.chatProofGenerations)
        .set({
          usageIds: sql`${schema.chatProofGenerations.usageIds} || ${JSON.stringify([usageId])}::jsonb`,
        })
        .where(leasePredicate(generationId, token))
        .returning({ id: schema.chatProofGenerations.id });
      if (!stillOwned) {
        await cancelUsage(usageId);
        usageId = undefined;
        throw new ChatProofError(
          "source_deleted",
          "The source was deleted or this generation expired.",
        );
      }
      stage = "provider";
      providerInvoked = true;
    };
    if (claimed.completedChunks < claimed.totalChunks) {
      const chunk = planChatProofChunks(snapshot)[claimed.completedChunks];
      const hash = await computeChatProofSourceHash({
        chatId,
        messages: chunk.messages,
        attachments: chunk.attachments,
      });
      const previousMetadata = previousRow?.metadata as
        | { generatorVersion?: string; chunkCache?: CachedChunk[] }
        | undefined;
      const oldCache =
        previousMetadata?.generatorVersion === CHAT_PROOF_GENERATOR_VERSION
          ? (previousMetadata.chunkCache ?? [])
          : [];
      const cached = oldCache.find((entry) => entry.hash === hash);
      const result = cached
        ? null
        : await extractChatProofChunk({ snapshot, chunk, beforeProviderCall });
      if (result && usageId) {
        stage = "accounting";
        await finishUsage(
          usageId,
          result.usage.inputTokens,
          result.usage.outputTokens,
        );
      }
      logEvent("chat_proof_chunk_assessed", {
        generationId,
        phase: claimed.phase,
        model: CHAT_PROOF_MODEL,
        cached: !!cached,
        inputTokens: result?.usage.inputTokens ?? 0,
        outputTokens: result?.usage.outputTokens ?? 0,
        elapsedMs: Date.now() - startedAt,
      });
      const artifact = cached?.artifact ?? result!.artifact;
      const completedChunks = claimed.completedChunks + 1;
      stage = "commit";
      await db
        .update(schema.chatProofGenerations)
        .set({
          status: "pending",
          phase:
            completedChunks === claimed.totalChunks ? "synthesize" : "extract",
          completedChunks,
          chunkResults: [...chunkResults, { hash, artifact }],
          leaseToken: null,
          leaseExpiresAt: null,
          updatedAt: new Date(),
        })
        .where(leasePredicate(generationId, token));
    } else {
      const result = await synthesizeChatProof({
        snapshot,
        previousProof,
        ...(claimed.totalChunks
          ? { chunks: chunkResults.map((entry) => entry.artifact) }
          : {}),
        beforeProviderCall,
      });
      if (usageId) {
        stage = "accounting";
        await finishUsage(
          usageId,
          result.usage.inputTokens,
          result.usage.outputTokens,
        );
      }
      stage = "commit";
      await commitResult(claimed, token, snapshot, result, chunkResults);
      logEvent("chat_proof_assessed", {
        generationId,
        outcome: result.outcome,
        model: CHAT_PROOF_MODEL,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        elapsedMs: Date.now() - startedAt,
      });
    }
  } catch (error) {
    const failed = failure(error, stage);
    if (usageId && !providerInvoked) {
      try {
        await cancelUsage(usageId);
      } catch {
        // Preserve the preparation failure if the database is unavailable.
      }
    }
    let usageReconciled = false;
    if (usageId && failed.usage) {
      try {
        await finishUsage(
          usageId,
          failed.usage.inputTokens,
          failed.usage.outputTokens,
        );
        usageReconciled = true;
      } catch {
        // Preserve the original provider failure and its safe diagnostics.
      }
    }
    logEvent("chat_proof_failed", {
      generationId,
      errorCode: failed.error,
      providerInvoked,
      model: CHAT_PROOF_MODEL,
      elapsedMs: Date.now() - startedAt,
      usageReconciled,
      ...failed.telemetry,
    });
    await db
      .update(schema.chatProofGenerations)
      .set({
        status: "failed",
        error: failed.error,
        reason: failed.reason,
        snapshot: null,
        chunkResults: null,
        leaseToken: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.chatProofGenerations.id, generationId),
          eq(schema.chatProofGenerations.leaseToken, token),
        ),
      );
  }
  return getChatProofStatus(chatId, userId);
}

async function commitResult(
  generation: GenerationRow,
  token: string,
  snapshot: SavedChatProofSnapshot,
  result: ChatProofGeneratorResult,
  chunks: CachedChunk[],
) {
  const content =
    result.outcome === "ready"
      ? chatProofContentSchema.parse(result.content)
      : null;
  if (content && validateChatProofEvidence(content, snapshot).length)
    throw new ChatProofError(
      "invalid_evidence",
      "The generated evidence could not be verified.",
    );
  if (result.outcome === "no_material_change" && !generation.baseRevisionId)
    throw new ChatProofError(
      "invalid_evidence",
      "An initial proof cannot be an unchanged update.",
    );
  await db.transaction(async (tx) => {
    const [proof] = await tx
      .select()
      .from(schema.chatProofs)
      .where(eq(schema.chatProofs.id, generation.proofId))
      .for("update");
    if (!proof || proof.currentRevisionId !== generation.baseRevisionId) return;
    const [active] = await tx
      .select()
      .from(schema.chatProofGenerations)
      .where(leasePredicate(generation.id, token))
      .for("update");
    if (!active) return;
    if (content) {
      const [last] = await tx
        .select({ version: schema.chatProofRevisions.version })
        .from(schema.chatProofRevisions)
        .where(eq(schema.chatProofRevisions.proofId, proof.id))
        .orderBy(desc(schema.chatProofRevisions.version))
        .limit(1);
      const claims = [
        ...(content.position ? [content.position] : []),
        ...content.contributions,
        ...(content.development ? [content.development] : []),
      ];
      const evidence = claims
        .flatMap((claim) => claim.evidence)
        .map((item) => ({
          ...item,
          createdAt: snapshot.messages.find((m) => m.id === item.messageId)!
            .createdAt,
        }));
      const [revision] = await tx
        .insert(schema.chatProofRevisions)
        .values({
          proofId: proof.id,
          version: (last?.version ?? 0) + 1,
          content,
          sourceHash: snapshot.sourceHash,
          coverage: snapshot.coverage,
          sourceMessageIds: snapshot.messages.map((m) => m.id),
          evidence,
          metadata: {
            schemaVersion: 1,
            generatorVersion: CHAT_PROOF_GENERATOR_VERSION,
            promptVersion: result.promptVersion,
            model: result.usage.model,
            chunkCache: chunks,
          },
        })
        .returning({ id: schema.chatProofRevisions.id });
      await tx
        .update(schema.chatProofs)
        .set({ currentRevisionId: revision.id, updatedAt: new Date() })
        .where(eq(schema.chatProofs.id, proof.id));
    }
    await tx
      .update(schema.chatProofGenerations)
      .set({
        status: "completed",
        phase: "complete",
        outcome: result.outcome,
        reason: result.reason,
        snapshot: null,
        chunkResults: null,
        leaseToken: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(leasePredicate(generation.id, token));
  });
}
