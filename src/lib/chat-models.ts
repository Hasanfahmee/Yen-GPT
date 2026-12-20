export type ChatModelId = "gemini-3.1-flash-lite";

export const CHAT_MODELS: { id: ChatModelId; label: string; blurb: string }[] =
  [
    {
      id: "gemini-3.1-flash-lite",
      label: "Gemini 3.1 Flash Lite",
      blurb: "Fast and light.",
    },
  ];

export const DEFAULT_CHAT_MODEL: ChatModelId = "gemini-3.1-flash-lite";

export function isChatModelId(value: unknown): value is ChatModelId {
  return value === DEFAULT_CHAT_MODEL;
}
