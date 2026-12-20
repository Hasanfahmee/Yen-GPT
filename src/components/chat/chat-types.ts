export type ChatAttachment = {
  id: string;
  mediaType: string;
  fileName: string;
};

export type ChatSource = {
  file: string;
  pages: number[];
};

export type ChatMessage = {
  /** Present once the message has been reconciled with the saved transcript. */
  id?: string;
  /** Client-only identity kept stable while a saved ID is attached. */
  uiKey?: string;
  createdAt?: string;
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
  sources?: ChatSource[];
};
