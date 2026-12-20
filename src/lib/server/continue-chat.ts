import { db, schema } from "@/lib/db";
import { MOVE_LABEL, TOTAL_STEPS, type MoveKind } from "@/lib/guided";
import type { ProofSummary } from "@/lib/server/ai/guided";
import { createChat } from "@/lib/server/chats";
import type { SessionRow, StepRow } from "@/lib/server/sessions";

export async function createContinuationChat(
  userId: string,
  session: SessionRow,
  steps: StepRow[],
): Promise<string> {
  const answered = steps.filter(
    (s) => s.userResponse !== null && s.userResponse.trim().length > 0,
  );

  const summary = (session.summary as ProofSummary | null) ?? null;
  // A student can leave Guided mode at any point. If a step is still open,
  // the chat carries its question forward so the thread is not lost.
  const open = steps.find((s) => s.userResponse === null) ?? null;
  const openLabel = open
    ? (MOVE_LABEL[open.kind as MoveKind] ?? "your current step")
    : null;
  const bridge =
    session.status === "completed" || !open
      ? [
          `This chat picks up from your guided session on: ${session.problemText}`,
          summary?.position ? `Where you landed: ${summary.position}` : null,
          "What do you want to explore from here?",
        ]
      : [
          `This chat picks up from your guided session on: ${session.problemText}`,
          `You were on step ${open.stepNum + 1} of ${TOTAL_STEPS} (${openLabel}). The question was:`,
          open.question,
          "Answer it here in your own words, or take the conversation wherever you like.",
        ];
  const bridgeText = bridge.filter(Boolean).join("\n\n");

  const chatId = await createChat(
    userId,
    session.problemText.trim().slice(0, 80),
  );

  const base = Date.now();
  let offset = 0;
  const rows: (typeof schema.chatMessages.$inferInsert)[] = [];
  for (const s of answered) {
    rows.push({
      chatId,
      role: "assistant",
      content: s.question,
      createdAt: new Date(base + offset++),
    });
    rows.push({
      chatId,
      role: "user",
      content: s.userResponse as string,
      createdAt: new Date(base + offset++),
    });
  }
  rows.push({
    chatId,
    role: "assistant",
    content: bridgeText,
    createdAt: new Date(base + offset++),
  });

  await db.insert(schema.chatMessages).values(rows);
  return chatId;
}
