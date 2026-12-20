import { z } from "zod";
import { guardChat } from "@/lib/server/chat-guard";
import { isChatProofAvailable } from "@/lib/server/chat-proof-availability";
import { ChatProofError } from "@/lib/server/chat-proofs";

export const uuidInput = z.string().uuid();

export function privateResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function proofError(error: unknown): Response {
  if (error instanceof ChatProofError)
    return privateResponse(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.unavailableAttachments.length
            ? { unavailableAttachments: error.unavailableAttachments }
            : {}),
        },
      },
      error.status,
    );
  return privateResponse(
    {
      error: {
        code: "proof_failed",
        message: "The proof request could not be completed. Please try again.",
      },
    },
    500,
  );
}

export async function guardProof(chatId: string) {
  if (!uuidInput.safeParse(chatId).success)
    return {
      ok: false as const,
      response: privateResponse(
        { error: { code: "not_found", message: "Chat not found." } },
        404,
      ),
    };
  const guard = await guardChat(chatId);
  if (!guard.ok) {
    guard.response.headers.set("Cache-Control", "private, no-store");
    return guard;
  }
  if (!(await isChatProofAvailable()))
    return {
      ok: false as const,
      response: privateResponse(
        {
          error: {
            code: "proof_setup_required",
            message: "Proof storage is being prepared. Please try again later.",
          },
        },
        503,
      ),
    };
  return guard;
}
