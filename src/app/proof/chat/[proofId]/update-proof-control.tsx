"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { useChatProofController } from "@/components/chat/chat-proof-controller";
import { ChatProofStatusPanel } from "@/components/chat/chat-proof-status";
import { Button } from "@/components/ui/button";

async function reconcileSavedTranscript() {
  return true;
}

export function UpdateProofControl({
  chatId,
  proofId,
  currentRevisionId,
  stale,
}: {
  chatId: string;
  proofId: string;
  currentRevisionId: string;
  stale: boolean;
}) {
  const router = useRouter();
  const navigatingRef = useRef(false);
  const controller = useChatProofController({
    chatId,
    blocked: false,
    reconcile: reconcileSavedTranscript,
  });
  const generation = controller.status?.generation;
  const active =
    controller.working ||
    generation?.status === "pending" ||
    generation?.status === "running";
  const latestRevisionId = controller.status?.proof?.id;
  const needsUpdate = controller.status ? controller.status.stale : stale;
  const showUpdatePrompt =
    needsUpdate &&
    !active &&
    !controller.error &&
    !controller.message &&
    !controller.unavailableAttachments;

  useEffect(() => {
    if (
      navigatingRef.current ||
      active ||
      !latestRevisionId ||
      latestRevisionId === currentRevisionId
    ) {
      return;
    }
    navigatingRef.current = true;
    router.replace(`/proof/chat/${proofId}`);
    router.refresh();
  }, [active, currentRevisionId, latestRevisionId, proofId, router]);

  if (
    !needsUpdate &&
    !active &&
    !controller.error &&
    !controller.message &&
    !controller.unavailableAttachments
  ) {
    return null;
  }

  return (
    <section
      data-no-print
      aria-label="Update portfolio proof"
      className="w-full"
    >
      {showUpdatePrompt ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[color:var(--mint-200)] bg-[color:var(--mint-50)] px-4 py-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="text-[length:var(--text-sm)] font-medium text-[color:var(--color-ink)]">
              Your conversation has moved on
            </p>
            <p className="mt-1 text-[length:var(--text-xs)] leading-relaxed text-[color:var(--color-ink-muted)]">
              Update this proof to include your latest reasoning. Earlier
              versions stay in your history.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            className="h-11"
            disabled={controller.actionDisabled}
            onClick={controller.activate}
          >
            Update proof
          </Button>
        </div>
      ) : null}
      <ChatProofStatusPanel controller={controller} />
    </section>
  );
}
