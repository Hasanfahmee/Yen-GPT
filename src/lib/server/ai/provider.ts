import { google } from "@ai-sdk/google";

export const CHAT_MODEL = "gemini-3.1-flash-lite";

// Reading a page and writing out what is on it is a vision task, not a
// reasoning one, so a lite model is the right value here. This runs once per
// upload in production, so it is the cost-sensitive one of the three. Same
// model as chat, which already handles image and PDF input on every turn.
export const TRANSCRIBE_MODEL = process.env.AI_TRANSCRIBE_MODEL ?? CHAT_MODEL;

// Judging runs only in the eval suite, never in a student request, so its
// volume is tiny and its quality decides whether every other measurement can
// be trusted. Spend here. Deliberately not CHAT_MODEL: a model grading its own
// output scores it too generously.
//
// 3.6 rather than 3.7: 3.7 sheds load for long stretches, and every case whose
// judge call is refused is reported as a failure of the prompt under test,
// which is the one thing an eval must never do.
export const JUDGE_MODEL = process.env.AI_JUDGE_MODEL ?? "gemini-3.6-flash";

export type ChatModelId = typeof CHAT_MODEL;

export const DEFAULT_CHAT_MODEL: ChatModelId = CHAT_MODEL;

export const CHAT_MODELS = [
  {
    id: CHAT_MODEL,
    label: "Gemini 3.1 Flash Lite",
    blurb: "Fast and light.",
  },
] as const;

export const THINKING = {
  minimal: { google: { thinkingConfig: { thinkingLevel: "minimal" } } },
  low: { google: { thinkingConfig: { thinkingLevel: "low" } } },
  medium: { google: { thinkingConfig: { thinkingLevel: "medium" } } },
} as const;

export function isChatModelId(value: unknown): value is ChatModelId {
  return value === CHAT_MODEL;
}

function assertGoogleProvider() {
  const provider = process.env.AI_PROVIDER;
  if (provider && provider !== "google") {
    throw new Error(
      `AI_PROVIDER is set to "${provider}", but only the "google" provider is wired so far. ` +
        `Unset AI_PROVIDER or set it to "google".`,
    );
  }
}

export function getModel() {
  assertGoogleProvider();
  return google(CHAT_MODEL);
}

export function getJudgeModel() {
  assertGoogleProvider();
  return google(JUDGE_MODEL);
}

export function getTranscribeModel() {
  assertGoogleProvider();
  return google(TRANSCRIBE_MODEL);
}
