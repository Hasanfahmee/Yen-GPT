import type { ChatMessage } from "@/components/chat/chat-types";

export const CHAT_HISTORY_PAGE_SIZE = 20;

export type ChatHistoryState = {
  hasOlder: boolean;
  olderCursor: string | null;
  /** First visible saved message, even when the full conversation is loaded. */
  startCursor: string | null;
  /** Exact database conversation revision for validating cached visible rows. */
  revision?: string;
};

export type ChatHistoryPage = {
  messages: ChatMessage[];
  history: ChatHistoryState;
};
