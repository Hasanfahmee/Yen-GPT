export const DEFAULT_CHAT_TITLE = "New chat";

export function fallbackChatTitle(firstUserMessage: string): string {
  const condensed = firstUserMessage.replace(/\s+/g, " ").trim();
  const words = condensed.split(" ").slice(0, 6).join(" ").slice(0, 48).trim();
  return words.length > 0 ? words : DEFAULT_CHAT_TITLE;
}

type PollChatTitleOptions = {
  signal: AbortSignal;
  isCurrent: () => boolean;
  onTitle: (title: string) => void;
  fetcher?: typeof fetch;
  attempts?: number;
  intervalMs?: number;
};

function waitForNextPoll(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollChatTitle(
  chatId: string,
  {
    signal,
    isCurrent,
    onTitle,
    fetcher = fetch,
    attempts = 7,
    intervalMs = 2000,
  }: PollChatTitleOptions,
): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0 && !(await waitForNextPoll(intervalMs, signal))) return;
    if (signal.aborted || !isCurrent()) return;

    try {
      const response = await fetcher(
        `/api/chat/${encodeURIComponent(chatId)}?view=metadata`,
        { cache: "no-store", signal },
      );
      if (!response.ok) continue;
      const data = (await response.json()) as { id?: unknown; title?: unknown };
      if (
        signal.aborted ||
        !isCurrent() ||
        data.id !== chatId ||
        typeof data.title !== "string"
      ) {
        return;
      }
      const title = data.title.trim();
      if (title.length > 0 && title !== DEFAULT_CHAT_TITLE) {
        onTitle(title);
        return;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
}
