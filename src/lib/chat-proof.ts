import { z } from "zod";

export const CHAT_PROOF_SCHEMA_VERSION = 1 as const;

const boundedId = z.string().trim().min(1).max(128);
const isoDateTime = z.string().datetime({ offset: true });

export const proofEvidenceSchema = z
  .object({
    messageId: boundedId,
    quote: z.string().min(1).max(500),
    supports: z.string().trim().min(1).max(320),
  })
  .strict();

export type ProofEvidence = z.infer<typeof proofEvidenceSchema>;

export const proofClaimSchema = z
  .object({
    text: z.string().trim().min(1).max(400),
    evidence: z.array(proofEvidenceSchema).min(1).max(3),
  })
  .strict();

export type ProofClaim = z.infer<typeof proofClaimSchema>;

export const chatProofContentSchema = z
  .object({
    schemaVersion: z.literal(CHAT_PROOF_SCHEMA_VERSION),
    title: z.string().trim().min(1).max(120),
    position: proofClaimSchema.nullable(),
    contributions: z.array(proofClaimSchema).min(1).max(3),
    development: proofClaimSchema.nullable(),
    limitations: z.array(z.string().trim().min(1).max(280)).max(5),
    assistance: z.string().trim().min(1).max(500),
  })
  .strict();

export type ChatProofContent = z.infer<typeof chatProofContentSchema>;

export const chatProofCoverageSchema = z
  .object({
    messageCount: z.number().int().nonnegative(),
    userMessageCount: z.number().int().nonnegative(),
    firstMessageAt: isoDateTime.nullable(),
    lastMessageAt: isoDateTime.nullable(),
    attachmentCount: z.number().int().nonnegative(),
    unavailableAttachments: z.array(z.string().trim().min(1).max(255)).max(100),
  })
  .strict();

export type ChatProofCoverage = z.infer<typeof chatProofCoverageSchema>;

export const chatProofRevisionSchema = z
  .object({
    id: boundedId,
    proofId: boundedId,
    chatId: boundedId,
    version: z.number().int().positive(),
    content: chatProofContentSchema,
    sourceHash: z.string().trim().min(1).max(128),
    sourceLastMessageId: boundedId.nullable().optional(),
    createdAt: isoDateTime,
    coverage: chatProofCoverageSchema,
  })
  .strict();

export type ChatProofRevision = z.infer<typeof chatProofRevisionSchema>;

export const chatProofGenerationSchema = z
  .object({
    id: boundedId,
    status: z.enum(["pending", "running", "failed", "completed"]),
    phase: z.string().trim().min(1).max(80),
    completedChunks: z.number().int().nonnegative(),
    totalChunks: z.number().int().nonnegative(),
    error: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type ChatProofGeneration = z.infer<typeof chatProofGenerationSchema>;

export const chatProofStatusSchema = z
  .object({
    proof: chatProofRevisionSchema.nullable(),
    generation: chatProofGenerationSchema.nullable(),
    stale: z.boolean(),
    hasUserMessages: z.boolean(),
    sourceHash: z.string().max(128),
    outcome: z
      .enum(["ready", "insufficient_evidence", "no_material_change"])
      .nullable(),
    reason: z.string().trim().min(1).max(500).nullable(),
  })
  .strict();

export type ChatProofStatus = z.infer<typeof chatProofStatusSchema>;

export const savedChatProofMessageSchema = z
  .object({
    id: boundedId,
    role: z.enum(["user", "assistant"]),
    content: z.string().max(100_000),
    createdAt: isoDateTime,
  })
  .strict();

export type SavedChatProofMessage = z.infer<typeof savedChatProofMessageSchema>;

export const savedChatProofAttachmentSchema = z
  .object({
    id: boundedId,
    messageId: boundedId,
    fileName: z.string().trim().min(1).max(255),
    mediaType: z.string().trim().min(1).max(255).optional(),
    transcript: z.string().max(200_000).nullable(),
    storageDeletedAt: isoDateTime.nullable().optional(),
  })
  .strict();

export type SavedChatProofAttachment = z.infer<
  typeof savedChatProofAttachmentSchema
>;

export const savedChatProofSnapshotSchema = z
  .object({
    chatId: boundedId,
    messages: z.array(savedChatProofMessageSchema).max(2_000),
    attachments: z.array(savedChatProofAttachmentSchema).max(100),
    coverage: chatProofCoverageSchema,
    sourceHash: z.string().trim().min(1).max(128),
  })
  .strict();

export type SavedChatProofSnapshot = z.infer<
  typeof savedChatProofSnapshotSchema
>;

export type ChatProofSource = Pick<
  SavedChatProofSnapshot,
  "chatId" | "messages" | "attachments"
>;

export function orderChatProofMessages(
  messages: readonly SavedChatProofMessage[],
): SavedChatProofMessage[] {
  return [...messages].sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) ||
      left.id.localeCompare(right.id),
  );
}

export function orderChatProofAttachments(
  attachments: readonly SavedChatProofAttachment[],
): SavedChatProofAttachment[] {
  return [...attachments].sort(
    (left, right) =>
      left.messageId.localeCompare(right.messageId) ||
      left.id.localeCompare(right.id),
  );
}

/**
 * Stable source representation used for content fingerprints. The editable
 * chat title and general chat timestamps are deliberately absent.
 */
export function canonicalizeChatProofSource(source: ChatProofSource): string {
  return JSON.stringify({
    schemaVersion: CHAT_PROOF_SCHEMA_VERSION,
    chatId: source.chatId,
    messages: orderChatProofMessages(source.messages).map((message) => ({
      id: message.id,
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
    })),
    attachments: orderChatProofAttachments(source.attachments).map(
      (attachment) => ({
        id: attachment.id,
        messageId: attachment.messageId,
        fileName: attachment.fileName,
        mediaType: attachment.mediaType ?? null,
        transcript: attachment.transcript,
        storageDeletedAt: attachment.storageDeletedAt ?? null,
      }),
    ),
  });
}

export async function computeChatProofSourceHash(
  source: ChatProofSource,
): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalizeChatProofSource(source));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")}`;
}

export function buildChatProofCoverage(
  source: ChatProofSource,
): ChatProofCoverage {
  const messages = orderChatProofMessages(source.messages);
  return {
    messageCount: messages.length,
    userMessageCount: messages.filter((message) => message.role === "user")
      .length,
    firstMessageAt: messages.at(0)?.createdAt ?? null,
    lastMessageAt: messages.at(-1)?.createdAt ?? null,
    attachmentCount: source.attachments.length,
    unavailableAttachments: orderChatProofAttachments(source.attachments)
      .filter((attachment) => attachment.transcript === null)
      .map((attachment) => attachment.fileName),
  };
}

export type ChatProofEvidenceIssue = {
  path: string;
  code:
    | "unknown_message"
    | "non_user_message"
    | "quote_not_found"
    | "duplicate_evidence";
  message: string;
};

function contentClaims(content: ChatProofContent): Array<{
  path: string;
  claim: ProofClaim;
}> {
  return [
    ...(content.position
      ? [{ path: "position", claim: content.position }]
      : []),
    ...content.contributions.map((claim, index) => ({
      path: `contributions.${index}`,
      claim,
    })),
    ...(content.development
      ? [{ path: "development", claim: content.development }]
      : []),
  ];
}

/**
 * Enforces provenance independently of the model. Attachment transcripts and
 * assistant messages can provide context, but can never satisfy a claim's
 * user-authored evidence requirement.
 */
export function validateChatProofEvidence(
  content: ChatProofContent,
  snapshot: Pick<SavedChatProofSnapshot, "messages">,
): ChatProofEvidenceIssue[] {
  const byId = new Map(
    snapshot.messages.map((message) => [message.id, message]),
  );
  const issues: ChatProofEvidenceIssue[] = [];

  for (const { path, claim } of contentClaims(content)) {
    const seen = new Set<string>();
    claim.evidence.forEach((evidence, index) => {
      const evidencePath = `${path}.evidence.${index}`;
      const identity = `${evidence.messageId}\u0000${evidence.quote}`;
      if (seen.has(identity)) {
        issues.push({
          path: evidencePath,
          code: "duplicate_evidence",
          message:
            "The same message excerpt cannot be counted twice for a claim.",
        });
      }
      seen.add(identity);

      const message = byId.get(evidence.messageId);
      if (!message) {
        issues.push({
          path: evidencePath,
          code: "unknown_message",
          message: "Evidence must reference a message in the frozen snapshot.",
        });
        return;
      }
      if (message.role !== "user") {
        issues.push({
          path: evidencePath,
          code: "non_user_message",
          message: "Only user messages can be credited as proof evidence.",
        });
        return;
      }
      if (!message.content.includes(evidence.quote)) {
        issues.push({
          path: evidencePath,
          code: "quote_not_found",
          message:
            "Evidence quotes must match the referenced user message exactly.",
        });
      }
    });
  }

  return issues;
}

export function isChatProofEvidenceValid(
  content: ChatProofContent,
  snapshot: Pick<SavedChatProofSnapshot, "messages">,
): boolean {
  return validateChatProofEvidence(content, snapshot).length === 0;
}
