"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { continueInChatAction } from "@/app/(app)/session/continue-chat-action";
import { emitChatCreated } from "@/components/chat/chat-events";
import { Button } from "@/components/ui/button";

export function ContinueChatButton({
  sessionId,
  variant = "ghost",
  size = "md",
  className,
  children,
}: {
  sessionId: string;
  variant?: "primary" | "secondary" | "ghost" | "subtle";
  size?: "sm" | "md" | "lg";
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await continueInChatAction(sessionId);
      if ("error" in result) {
        toast.error(result.error);
        setBusy(false);
        return;
      }
      emitChatCreated({ id: result.chatId, title: result.title });
      router.push(`/chat/${result.chatId}`);
    } catch {
      toast.error("Could not open the chat. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      loading={busy}
      onClick={() => void onClick()}
      className={className}
    >
      {children}
    </Button>
  );
}
