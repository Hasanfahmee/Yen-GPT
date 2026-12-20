"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";

export function StartChatButton({
  courseId,
  variant = "primary",
  size = "md",
  children,
}: {
  courseId: string;
  variant?: "primary" | "secondary" | "ghost" | "subtle";
  size?: "sm" | "md" | "lg";
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  function onClick() {
    if (busy) return;
    setBusy(true);
    router.push(`/chat?course=${courseId}`);
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      loading={busy}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
