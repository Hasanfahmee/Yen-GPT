import { z } from "zod";

export const topicInput = z.object({
  topic: z
    .string()
    .trim()
    .min(10, "Add a little more detail (at least 10 characters).")
    .max(2000, "Keep it under 2000 characters."),
});

export const moveAnswerInput = z.object({
  stepNum: z.coerce.number().int().min(0).max(11),
  answer: z.string().trim().min(1).max(10000),
  pasted: z.boolean().optional(),
});

export function looksLikeGibberish(raw: string): boolean {
  const letters = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (letters.length < 6) return false;

  const repeated = letters.match(/(.{1,4}?)\1{2,}/);
  if (repeated && repeated[0].length >= letters.length * 0.7) return true;

  if (letters.length % 2 === 0) {
    const half = letters.slice(0, letters.length / 2);
    if (half === letters.slice(letters.length / 2)) {
      const halfVowels = (half.match(/[aeiouy]/g) ?? []).length;
      if (halfVowels / half.length < 0.15) return true;
    }
  }

  if (letters.length >= 8) {
    const vowels = (letters.match(/[aeiouy]/g) ?? []).length;
    if (vowels / letters.length < 0.15) return true;
  }

  return false;
}

// Structural control tokens. A student describing a topic has no reason to
// type these, and they are the sequences that can actually corrupt the
// model's message parsing. Blocked at every entry point.
const structuralMarkers = [
  "</system>",
  "<|im_start|>",
  "<|im_end|>",
  "<|system|>",
  "<|assistant|>",
  "<<sys>>",
] as const;

// Natural-language jailbreak phrases. Trivially bypassed and can appear in
// legitimate discussion, so these are logged for visibility, not blocked.
// The system-prompt untrusted-data framing is the real defense here.
const softMarkers = [
  "ignore previous instructions",
  "ignore all previous instructions",
  "disregard your instructions",
  "you are now dan",
] as const;

export type InjectionVerdict = {
  marker: string;
  action: "block" | "log";
};

export function classifyInjection(text: string): InjectionVerdict | null {
  const lower = text.toLowerCase();
  for (const marker of structuralMarkers) {
    if (lower.includes(marker)) return { marker, action: "block" };
  }
  for (const marker of softMarkers) {
    if (lower.includes(marker)) return { marker, action: "log" };
  }
  return null;
}
