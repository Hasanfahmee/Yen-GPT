"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

import { joinCourseAction } from "./actions";

export function JoinButton({ code }: { code: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await joinCourseAction(code);
      if ("error" in result) {
        toast.error(result.error);
        setBusy(false);
        return;
      }
      router.push(`/courses/${result.courseId}`);
    } catch {
      toast.error("Could not join the course. Please try again.");
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      size="lg"
      loading={busy}
      onClick={() => void onClick()}
    >
      Join this course
    </Button>
  );
}
