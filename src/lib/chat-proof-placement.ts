import type { ChatProofRevision } from "./chat-proof";

type TimelineMessage = { id?: string; createdAt?: string };

/** Insert after the frozen source boundary, never after subsequently sent turns. */
export function chatProofInsertionIndex(
  messages: readonly TimelineMessage[],
  proof: Pick<ChatProofRevision, "sourceLastMessageId" | "coverage">,
  options?: { hasOlder?: boolean },
): number {
  if (proof.sourceLastMessageId) {
    const index = messages.findIndex(
      (message) => message.id === proof.sourceLastMessageId,
    );
    if (index !== -1) return index + 1;
  }

  // Edited/rolled-back messages may no longer exist. Keep the historical proof
  // after its last surviving source turn, before any replacement/new messages.
  const cutoff = Date.parse(proof.coverage.lastMessageAt ?? "");
  // An unloaded source boundary is not the beginning of the conversation.
  // Keep its card out of this partial timeline until its position is known;
  // the proof remains accessible through the composer and portfolio.
  if (options?.hasOlder) {
    const firstDated = messages.find((message) =>
      Number.isFinite(Date.parse(message.createdAt ?? "")),
    );
    if (
      !Number.isFinite(cutoff) ||
      !firstDated ||
      Date.parse(firstDated.createdAt!) >= cutoff
    ) {
      return -1;
    }
  }
  if (Number.isFinite(cutoff)) {
    let hasDatedMessage = false;
    let insertion = 0;
    messages.forEach((message, index) => {
      const time = Date.parse(message.createdAt ?? "");
      if (!Number.isFinite(time)) return;
      hasDatedMessage = true;
      if (time <= cutoff) insertion = index + 1;
    });
    if (hasDatedMessage) return insertion;
  }

  // Older client snapshots may lack timestamps; their saved coverage still
  // excludes later optimistic messages while canonical state is being loaded.
  return Math.min(proof.coverage.messageCount, messages.length);
}
