import { and, count, eq, gte, ne, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";

export type UsageKind =
  | "scaffold"
  | "feedback"
  | "hint"
  | "judge"
  | "chat"
  | "proof"
  | "embed";

export class UsageBudgetExceededError extends Error {
  readonly used: number;
  readonly budget: number;

  constructor(used: number, budget: number) {
    super("AI daily call budget exceeded");
    this.name = "UsageBudgetExceededError";
    this.used = used;
    this.budget = budget;
  }
}

export function isUsageBudgetExceeded(
  error: unknown,
): error is UsageBudgetExceededError {
  return (
    error instanceof UsageBudgetExceededError ||
    (error instanceof Error && error.name === "UsageBudgetExceededError")
  );
}

function dailyBudget(): number {
  const configured = Number(process.env.AI_DAILY_CALL_BUDGET ?? 80);
  return Number.isFinite(configured) ? Math.max(0, Math.floor(configured)) : 0;
}

function utcDayStart(now = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

export async function beginUsage(args: {
  userId: string;
  sessionId?: string | null;
  kind: UsageKind;
  model: string;
}): Promise<string> {
  if (args.kind === "embed") {
    const [row] = await db
      .insert(schema.usageEvents)
      .values({
        userId: args.userId,
        sessionId: args.sessionId ?? null,
        kind: args.kind,
        model: args.model,
        tokensIn: 0,
        tokensOut: 0,
      })
      .returning({ id: schema.usageEvents.id });
    return row.id;
  }

  const budget = dailyBudget();
  const dayStart = utcDayStart();

  return db.transaction(async (tx) => {
    // Lock one stable row per user so concurrent requests for the same account
    // cannot both observe the last free slot. The lock lives only for the
    // count-and-insert transaction, never for the provider request.
    await tx.execute(
      sql`select id from ${schema.users} where ${schema.users.id} = ${args.userId} for update`,
    );

    const [current] = await tx
      .select({ used: count() })
      .from(schema.usageEvents)
      .where(
        and(
          eq(schema.usageEvents.userId, args.userId),
          gte(schema.usageEvents.createdAt, dayStart),
          ne(schema.usageEvents.kind, "embed"),
        ),
      );
    const used = current?.used ?? 0;
    if (used >= budget) throw new UsageBudgetExceededError(used, budget);

    const [row] = await tx
      .insert(schema.usageEvents)
      .values({
        userId: args.userId,
        sessionId: args.sessionId ?? null,
        kind: args.kind,
        model: args.model,
        tokensIn: 0,
        tokensOut: 0,
      })
      .returning({ id: schema.usageEvents.id });
    return row.id;
  });
}

export async function finishUsage(
  usageId: string,
  inputTokens: number,
  outputTokens: number,
): Promise<void> {
  await db
    .update(schema.usageEvents)
    .set({ tokensIn: inputTokens, tokensOut: outputTokens })
    .where(eq(schema.usageEvents.id, usageId));
}

export async function deleteUsage(usageId: string): Promise<void> {
  // Embeddings retain their existing best-effort accounting semantics. A
  // non-embedding reservation represents an attempted paid call and must stay
  // counted even when the provider or a later persistence step fails.
  await db
    .delete(schema.usageEvents)
    .where(
      and(
        eq(schema.usageEvents.id, usageId),
        eq(schema.usageEvents.kind, "embed"),
      ),
    );
}

/** Release a reservation only when the caller has not invoked a provider. */
export async function cancelUsage(usageId: string): Promise<void> {
  await db.delete(schema.usageEvents).where(eq(schema.usageEvents.id, usageId));
}

export async function checkDailyBudget(
  userId: string,
): Promise<{ allowed: boolean; used: number; budget: number }> {
  const budget = dailyBudget();
  const dayStart = utcDayStart();

  const [row] = await db
    .select({ used: count() })
    .from(schema.usageEvents)
    .where(
      and(
        eq(schema.usageEvents.userId, userId),
        gte(schema.usageEvents.createdAt, dayStart),
        ne(schema.usageEvents.kind, "embed"),
      ),
    );

  const used = row?.used ?? 0;
  return { allowed: used < budget, used, budget };
}
