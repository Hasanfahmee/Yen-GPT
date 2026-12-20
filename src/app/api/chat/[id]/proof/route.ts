import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  deleteChatProof,
  getChatProofStatus,
  startChatProof,
} from "@/lib/server/chat-proofs";
import { parseJsonBody } from "@/lib/server/request-body";
import { guardProof, privateResponse, proofError, uuidInput } from "./http";

export const maxDuration = 60;
const input = z
  .object({ requestId: uuidInput, availableTextOnly: z.boolean().optional() })
  .strict();
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const guard = await guardProof(id);
    if (!guard.ok) return guard.response;
    return privateResponse(
      await getChatProofStatus(id, guard.user.id, {
        lightweightNoProof: true,
      }),
    );
  } catch (error) {
    return proofError(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const guard = await guardProof(id);
    if (!guard.ok) return guard.response;
    const parsed = await parseJsonBody(request, input);
    if (!parsed.ok) {
      parsed.response.headers.set("Cache-Control", "private, no-store");
      return parsed.response;
    }
    return privateResponse(
      await startChatProof(id, guard.user.id, parsed.data),
    );
  } catch (error) {
    return proofError(error);
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const { id } = await context.params;
    const guard = await guardProof(id);
    if (!guard.ok) return guard.response;
    await deleteChatProof(id, guard.user.id);
    return privateResponse({ ok: true });
  } catch (error) {
    return proofError(error);
  }
}
