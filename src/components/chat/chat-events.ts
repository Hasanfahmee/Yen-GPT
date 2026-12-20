export const CHAT_CREATED_EVENT = "structura:chat-created";

export type ChatCreatedDetail = {
  id: string;
  title?: string | null;
  courseTitle?: string | null;
};

// Course and session pages emit creations while no sidebar is mounted, then
// navigate to /chat where the sidebar mounts too late to hear the event.
// Buffer recent creations and replay them to new subscribers so those chats
// appear in the sidebar immediately instead of only after a full reload.
const REPLAY_WINDOW_MS = 2 * 60 * 1000;

type BufferedCreation = { detail: ChatCreatedDetail; at: number };
let recentCreations: BufferedCreation[] = [];

function freshCreations(): BufferedCreation[] {
  const cutoff = Date.now() - REPLAY_WINDOW_MS;
  recentCreations = recentCreations.filter((e) => e.at > cutoff);
  return recentCreations;
}

export function emitChatCreated(detail: ChatCreatedDetail): void {
  if (typeof window === "undefined") return;
  freshCreations();
  recentCreations.push({ detail, at: Date.now() });
  window.dispatchEvent(
    new CustomEvent<ChatCreatedDetail>(CHAT_CREATED_EVENT, { detail }),
  );
}

export function forgetChatCreated(id: string): void {
  recentCreations = recentCreations.filter((e) => e.detail.id !== id);
}

export function onChatCreated(
  handler: (detail: ChatCreatedDetail) => void,
): () => void {
  for (const entry of freshCreations()) handler(entry.detail);
  const listener = (event: Event) => {
    const custom = event as CustomEvent<ChatCreatedDetail>;
    if (custom.detail?.id) handler(custom.detail);
  };
  window.addEventListener(CHAT_CREATED_EVENT, listener);
  return () => window.removeEventListener(CHAT_CREATED_EVENT, listener);
}

export const CHAT_TITLED_EVENT = "structura:chat-titled";

export type ChatTitledDetail = {
  id: string;
  title: string;
};

export function emitChatTitled(detail: ChatTitledDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ChatTitledDetail>(CHAT_TITLED_EVENT, { detail }),
  );
}

export function onChatTitled(
  handler: (detail: ChatTitledDetail) => void,
): () => void {
  const listener = (event: Event) => {
    const custom = event as CustomEvent<ChatTitledDetail>;
    if (custom.detail?.id && custom.detail.title) handler(custom.detail);
  };
  window.addEventListener(CHAT_TITLED_EVENT, listener);
  return () => window.removeEventListener(CHAT_TITLED_EVENT, listener);
}
