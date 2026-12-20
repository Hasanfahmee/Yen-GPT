"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export function DeleteProofButton({ chatId }: { chatId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function deleteProof() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/chat/${chatId}/proof`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("The proof could not be deleted. Please try again.");
      }
      window.dispatchEvent(
        new CustomEvent("qualia:chat-proof-changed", { detail: { chatId } }),
      );
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("qualia-chat-proof");
        channel.postMessage({ chatId });
        channel.close();
      }
      if (active.current) {
        toast.success("Proof and version history deleted.");
        router.replace("/portfolio");
        router.refresh();
      }
    } catch (error) {
      if (active.current) {
        toast.error(
          error instanceof Error
            ? error.message
            : "Could not delete the proof.",
        );
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="min-h-11"
        onClick={() => setOpen(true)}
      >
        Delete proof
      </Button>
      <ConfirmDialog
        open={open}
        title="Delete this proof?"
        description="This permanently removes this card, every saved version, and its stored evidence. The conversation remains in your chats."
        confirmLabel="Delete proof and history"
        busy={busy}
        onConfirm={deleteProof}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
