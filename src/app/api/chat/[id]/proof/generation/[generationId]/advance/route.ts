import type { NextRequest } from "next/server";
import { advanceChatProof } from "@/lib/server/chat-proofs";
import {
  guardProof,
  privateResponse,
  proofError,
  uuidInput,
} from "../../../http";

export const maxDuration = 60;

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string; generationId: string }> },
) {
  try {
    const { id, generationId } = await context.params;
    const guard = await guardProof(id);
    if (!guard.ok) return guard.response;
    if (!uuidInput.safeParse(generationId).success)
      return privateResponse(
        { error: { code: "not_found", message: "Generation not found." } },
        404,
      );
    return privateResponse(
      await advanceChatProof(id, guard.user.id, generationId),
    );
  } catch (error) {
    return proofError(error);
  }
}
