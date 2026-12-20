import type { ChatHistoryState } from "@/lib/chat-history";
import type { ChatMessage } from "./chat-types";

export type ChatHistoryCacheEntry = {
  messages: ChatMessage[];
  history: ChatHistoryState;
  anchor: { messageId: string; offset: number } | null;
  scrollTop: number;
  pinned: boolean;
};
type StoredEntry = ChatHistoryCacheEntry & { savedAt: number; bytes: number };
const MAX_CHATS = 5;
const MAX_MESSAGES = 2000;
const MAX_BYTES = 4 * 1024 * 1024;
const TTL_MS = 30 * 60 * 1000;
const entries = new Map<string, StoredEntry>();
let activeUser: string | null = null;

/** Memory only: switching accounts must never inherit another user's history. */
export function activateChatHistoryUser(userId: string) {
  if (activeUser !== userId) {
    entries.clear();
    activeUser = userId;
  }
}
function prune(now: number) {
  for (const [key, entry] of entries)
    if (now - entry.savedAt >= TTL_MS) entries.delete(key);
}
export function readChatHistoryCache(
  userId: string,
  chatId: string,
  now = Date.now(),
): ChatHistoryCacheEntry | null {
  activateChatHistoryUser(userId);
  prune(now);
  const entry = entries.get(chatId);
  if (!entry) return null;
  entries.delete(chatId);
  entries.set(chatId, entry);
  return entry;
}
export function removeChatHistoryCache(userId: string, chatId: string) {
  if (activeUser === userId) entries.delete(chatId);
}
export function writeChatHistoryCache(
  userId: string,
  chatId: string,
  value: ChatHistoryCacheEntry,
  now = Date.now(),
) {
  if (activeUser !== userId) return;
  prune(now);
  entries.delete(chatId);
  // Saved timestamps distinguish reconciled records from optimistic messages
  // that have received an ID header but are still streaming locally.
  const messages = value.messages.filter(
    (message) => message.id && message.createdAt,
  );
  if (messages.length > MAX_MESSAGES) return;
  // Avoid copying an oversized transcript on the navigation critical path.
  let contentBytes = 0;
  for (const message of messages) {
    contentBytes += message.content.length * 2;
    if (contentBytes > MAX_BYTES) return;
  }
  const snapshot = structuredClone({ ...value, messages });
  const bytes = JSON.stringify(snapshot).length * 2;
  if (bytes > MAX_BYTES) return;
  entries.set(chatId, { ...snapshot, savedAt: now, bytes });
  const overBudget = () =>
    entries.size > MAX_CHATS ||
    [...entries.values()].reduce(
      (sum, entry) => sum + entry.messages.length,
      0,
    ) > MAX_MESSAGES ||
    [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0) >
      MAX_BYTES;
  while (overBudget()) entries.delete(entries.keys().next().value!);
}
