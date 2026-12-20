"use client";

import Link from "next/link";
import { memo } from "react";

import { Button } from "@/components/ui/button";
import type { ChatProofController } from "@/components/chat/chat-proof-controller";

export const ChatProofStatusPanel = memo(function ChatProofStatusPanel({
  controller,
}: {
  controller: ChatProofController;
}) {
  const { status } = controller;
  const generation = status?.generation;
  const active =
    controller.working ||
    generation?.status === "pending" ||
    generation?.status === "running";
  const showMessage =
    !controller.unavailableAttachments &&
    Boolean(
      controller.error ||
      (controller.message && (!status?.proof || status.outcome !== "ready")),
    );

  if (!active && !showMessage && !controller.unavailableAttachments) {
    return null;
  }

  return (
    <section
      aria-label="Portfolio proof"
      className="mb-2 space-y-2"
      data-chat-proof-status
    >
      {active ? (
        <div
          role="status"
          aria-live="polite"
          className="glass-soft flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-[color:var(--lavender-300)] border-t-[color:var(--mint-700)]"
            />
            <p className="min-w-0 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              <span className="font-medium text-[color:var(--color-ink)]">
                {status?.proof ? "Updating proof" : "Generating proof"}
              </span>{" "}
              ·{" "}
              {generation?.phase === "extract"
                ? `${generation.completedChunks} of ${generation.totalChunks} parts reviewed`
                : generation?.phase === "synthesize"
                  ? "Bringing the evidence together"
                  : "Reviewing your reasoning"}
            </p>
          </div>
          {status?.proof ? (
            <ProofLink
              proofId={status.proof.proofId}
              label="View current proof"
            />
          ) : null}
        </div>
      ) : null}

      {showMessage ? (
        <div
          role={controller.error ? "alert" : "status"}
          aria-live="polite"
          className="glass-soft flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2.5"
        >
          <p className="min-w-0 flex-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            {controller.error ?? controller.message}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {controller.error ? (
              <Button
                size="sm"
                variant="subtle"
                className="h-11 px-3 text-[length:var(--text-xs)]"
                disabled={controller.actionDisabled}
                onClick={controller.retry}
              >
                Retry
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              className="h-11 px-3 text-[length:var(--text-xs)]"
              onClick={controller.clearMessage}
            >
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {controller.unavailableAttachments ? (
        <div
          role="status"
          aria-live="polite"
          className="glass-soft flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2.5"
        >
          <p className="min-w-0 flex-1 text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
            {controller.message ?? "Some attachment text is not available yet."}
            {controller.unavailableAttachments.length > 0
              ? ` Unavailable: ${controller.unavailableAttachments.join(", ")}.`
              : ""}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="subtle"
              className="h-11 px-3 text-[length:var(--text-xs)]"
              disabled={controller.actionDisabled}
              onClick={controller.generateAvailableTextOnly}
            >
              Use available text
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-11 px-3 text-[length:var(--text-xs)]"
              onClick={() => void controller.refresh()}
            >
              Check again
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
});

function ProofLink({ proofId, label }: { proofId: string; label: string }) {
  return (
    <Link
      href={`/proof/chat/${proofId}`}
      className="focus-visible:outline-lavender-400 inline-flex h-11 shrink-0 items-center justify-center rounded-full px-3 text-[length:var(--text-xs)] font-medium text-[color:var(--mint-700)] transition-colors hover:bg-[color:var(--surface-2)] focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {label}
    </Link>
  );
}
