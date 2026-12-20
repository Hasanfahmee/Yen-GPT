import { generateText, smoothStream, streamText } from "ai";

import { CHAT_MODEL, THINKING, getModel, getTranscribeModel } from "./provider";
import { renderPrompt } from "./prompts";
import { beginUsage, finishUsage } from "@/lib/server/usage";

export type ChatFilePart = { data: Uint8Array; mediaType: string };

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  files?: ChatFilePart[];
};

export type ChatFinishInfo = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
};

export type ChatStreamCallbacks = {
  signal?: AbortSignal;
  onFinish?: (info: ChatFinishInfo) => Promise<void> | void;
};

const MAX_HISTORY_MESSAGES = 30;

function windowHistory(history: ChatTurn[]): ChatTurn[] {
  if (history.length <= MAX_HISTORY_MESSAGES) return history;
  return [
    { role: "user", content: "Earlier conversation omitted." },
    ...history.slice(-MAX_HISTORY_MESSAGES),
  ];
}

export function streamChatReply(
  history: ChatTurn[],
  opts?: { system?: string; attachmentBlock?: string } & ChatStreamCallbacks,
) {
  return streamText({
    model: getModel(),
    system:
      opts?.system ??
      renderPrompt("chat", {
        attachmentBlock:
          opts?.attachmentBlock && opts.attachmentBlock.length > 0
            ? opts.attachmentBlock
            : "(the student has not shared any files in this conversation)",
      }),
    messages: windowHistory(history).map((turn) => {
      if (turn.files && turn.files.length > 0) {
        return {
          role: turn.role,
          content: [
            { type: "text" as const, text: turn.content },
            ...turn.files.map((f) => ({
              type: "file" as const,
              data: f.data,
              mediaType: f.mediaType,
            })),
          ],
        };
      }
      return { role: turn.role, content: turn.content };
    }),
    // Tutoring replies have to check the student's algebra, not just sound
    // warm. 0.7 is a prose setting and was producing confident affirmations of
    // wrong work; minimal thinking gave the model no room to actually verify.
    temperature: 0.3,
    // Reasoning tokens are drawn from this budget, so raising the thinking
    // level without raising this starves the reply and it arrives cut off
    // mid-sentence. Replies themselves stay 2 to 5 sentences by instruction;
    // the headroom is for thinking, not length.
    maxOutputTokens: 2500,
    providerOptions: THINKING.medium,
    // Google sheds load with 503 ServiceUnavailable under pressure, and preview
    // models get less headroom than GA ones. Without extra retries that lands on
    // the student as a failed reply, leaving their message with no answer.
    maxRetries: 4,
    experimental_transform: smoothStream({ chunking: "word" }),
    abortSignal: opts?.signal,
    onFinish: async ({ text, usage }) => {
      if (!opts?.onFinish) return;
      await opts.onFinish({
        text,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens: usage.outputTokens ?? 0,
        model: CHAT_MODEL,
      });
    },
  });
}

const TRANSCRIBE_TIMEOUT_MS = 45000;

/**
 * Render an uploaded file as text so later turns can still see it. The raw
 * bytes only reach the model on the turn they are sent, so without a stored
 * transcript a student who uploads their assignment on turn 1 is talking to a
 * tutor that cannot see it by turn 3.
 */
export async function transcribeAttachment(
  file: ChatFilePart,
  fileName: string,
  userId: string,
): Promise<string | null> {
  try {
    const usageId = await beginUsage({
      userId,
      kind: "chat",
      model: CHAT_MODEL,
    });
    const { text, usage } = await generateText({
      model: getTranscribeModel(),
      system:
        "You render a file a student uploaded into text, so it can still be read on " +
        "later turns once the file itself is out of view.\n\n" +
        "Begin with one short line naming what the file is. For example: " +
        "'Typeset assignment page', 'Handwritten working on lined paper', " +
        "'Photo of a whiteboard', 'Plot of a phase portrait', 'Screenshot of a " +
        "spreadsheet', 'Photo of a lab setup'.\n\n" +
        "Then render the content, using whichever of these fit:\n" +
        "- Text and mathematics: transcribe verbatim. Use LaTeX, $...$ inline and " +
        "$$...$$ for display. Keep question numbers, given values, conditions and " +
        "labelling exactly as they appear.\n" +
        "- Diagrams, plots, sketches, circuits: describe the structure. Name the " +
        "axes and their ranges, the curves and their direction, every label, and " +
        "anything needed to reason about it such as intercepts, arrows, or " +
        "asymptotes.\n" +
        "- Photographs and scenes: describe what is shown, and transcribe any text " +
        "visible in it.\n\n" +
        "Always also record:\n" +
        "- Anything circled, boxed, highlighted, underlined or annotated, and in " +
        "what colour. A student usually marks the part they are stuck on.\n" +
        "- Whether content runs off the edge of the image, and on which edge.\n\n" +
        "Ignore application chrome: status bars, toolbars, menus, cursors, battery " +
        "and wifi indicators, browser tabs.\n\n" +
        "Do not solve anything. Do not comment, correct, or summarise. Render only. " +
        "Never use an em-dash.",
      messages: [
        {
          role: "user" as const,
          content: [
            { type: "text" as const, text: `File: ${fileName}` },
            {
              type: "file" as const,
              data: file.data,
              mediaType: file.mediaType,
            },
          ],
        },
      ],
      temperature: 0,
      maxOutputTokens: 3000,
      providerOptions: THINKING.minimal,
      abortSignal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
    });
    await finishUsage(usageId, usage.inputTokens ?? 0, usage.outputTokens ?? 0);
    const cleaned = text.trim();
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    // A missing transcript degrades to the old behaviour rather than failing
    // the student's message.
    return null;
  }
}

function fallbackTitle(firstUserMessage: string): string {
  const condensed = firstUserMessage.replace(/\s+/g, " ").trim();
  const words = condensed.split(" ").slice(0, 6).join(" ").slice(0, 48).trim();
  return words.length > 0 ? words : "New chat";
}

export async function generateChatTitle(
  firstUserMessage: string,
  userId: string,
): Promise<string> {
  try {
    const usageId = await beginUsage({
      userId,
      kind: "chat",
      model: CHAT_MODEL,
    });
    const { text, usage } = await generateText({
      model: getModel(),
      system:
        "You write a 2 to 5 word title for a tutoring conversation based on the student's first message. Output ONLY the title, no quotes, no punctuation at the end. Never use an em-dash.",
      messages: [{ role: "user" as const, content: firstUserMessage }],
      temperature: 0.3,
      maxOutputTokens: 24,
      providerOptions: THINKING.minimal,
    });
    await finishUsage(usageId, usage.inputTokens ?? 0, usage.outputTokens ?? 0);

    const cleaned = text
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60)
      .trim();

    if (cleaned.length > 0) return cleaned;
  } catch {
    // Quota or transient model failure: fall through to the text-derived
    // title rather than leaving the default name behind.
  }
  return fallbackTitle(firstUserMessage);
}
