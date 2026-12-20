import type { ChatMessage } from "@/components/chat/chat-types";

let nextUiKey = 0;

export function createMessageUiKey(): string {
  nextUiKey += 1;
  return `chat-message-${nextUiKey}`;
}

function savedMessageUiKey(id: string): string {
  return `saved-message-${id}`;
}

export function ensureMessageUiKey(message: ChatMessage): ChatMessage {
  if (message.uiKey) return message;
  return {
    ...message,
    uiKey: message.id ? savedMessageUiKey(message.id) : createMessageUiKey(),
  };
}

export function ensureMessageUiKeys(messages: ChatMessage[]): ChatMessage[] {
  return messages.map(ensureMessageUiKey);
}

function sameUserIdentity(a: ChatMessage, b: ChatMessage): boolean {
  if (a.role !== b.role || a.content !== b.content) return false;
  const aAttachments = a.attachments?.map((attachment) => attachment.id) ?? [];
  const bAttachments = b.attachments?.map((attachment) => attachment.id) ?? [];
  return (
    aAttachments.length === bAttachments.length &&
    aAttachments.every((id, index) => id === bAttachments[index])
  );
}

function sameAssistantIdentity(a: ChatMessage, b: ChatMessage): boolean {
  return (
    a.role === "assistant" &&
    b.role === "assistant" &&
    (a.content === b.content ||
      (a.content.length > 0 &&
        b.content.length > 0 &&
        (a.content.startsWith(b.content) || b.content.startsWith(a.content))))
  );
}

/**
 * Carry local render identity into a canonical transcript without replacing
 * server IDs. Saved IDs form hard anchors. Messages between adjacent anchors
 * inherit identity only through an ordered user-content match and its assistant
 * reply. Prefix-compatible assistant text covers partial persistence on stop.
 */
export function reconcileMessageUiKeys(
  currentMessages: ChatMessage[],
  canonicalMessages: ChatMessage[],
): ChatMessage[] {
  const current = ensureMessageUiKeys(currentMessages);
  const canonical: ChatMessage[] = canonicalMessages.map((message) => ({
    ...message,
    uiKey: undefined,
  }));
  const canonicalIndexById = new Map<string, number>();
  canonical.forEach((message, index) => {
    if (message.id) canonicalIndexById.set(message.id, index);
  });

  const anchors: Array<[number, number]> = [[-1, -1]];
  let lastCanonicalIndex = -1;
  current.forEach((message, currentIndex) => {
    if (!message.id) return;
    const canonicalIndex = canonicalIndexById.get(message.id);
    if (canonicalIndex === undefined || canonicalIndex <= lastCanonicalIndex) {
      return;
    }
    canonical[canonicalIndex].uiKey = message.uiKey;
    anchors.push([currentIndex, canonicalIndex]);
    lastCanonicalIndex = canonicalIndex;
  });
  anchors.push([current.length, canonical.length]);

  for (let anchorIndex = 1; anchorIndex < anchors.length; anchorIndex++) {
    const [previousCurrent, previousCanonical] = anchors[anchorIndex - 1];
    const [nextCurrent, nextCanonical] = anchors[anchorIndex];
    const currentGap = current
      .slice(previousCurrent + 1, nextCurrent)
      .filter((message) => !message.id);
    const canonicalGap = canonical
      .slice(previousCanonical + 1, nextCanonical)
      .filter((message) => !message.uiKey);

    let searchFrom = 0;
    const previousCurrentMessage = current[previousCurrent];
    const previousCanonicalMessage = canonical[previousCanonical];
    let matchedUserTurn =
      previousCurrentMessage?.role === "user" &&
      previousCanonicalMessage?.role === "user";
    for (const message of currentGap) {
      const matchOffset =
        message.role === "user"
          ? canonicalGap
              .slice(searchFrom)
              .findIndex(
                (candidate) =>
                  !candidate.uiKey && sameUserIdentity(message, candidate),
              )
          : matchedUserTurn &&
              canonicalGap[searchFrom] &&
              !canonicalGap[searchFrom].uiKey &&
              sameAssistantIdentity(message, canonicalGap[searchFrom])
            ? 0
            : -1;
      if (matchOffset === -1) {
        matchedUserTurn = false;
        continue;
      }
      const matchIndex = searchFrom + matchOffset;
      canonicalGap[matchIndex].uiKey = message.uiKey;
      searchFrom = matchIndex + 1;
      matchedUserTurn = message.role === "user";
    }
  }

  return canonical.map(ensureMessageUiKey);
}
