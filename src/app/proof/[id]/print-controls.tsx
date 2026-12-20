"use client";

import { useEffect } from "react";

import { Button, LinkButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PrintControls({ className }: { className?: string }) {
  useEffect(() => {
    const openedForPrint = new Set<HTMLDetailsElement>();
    const expandEvidence = () => {
      document
        .querySelectorAll<HTMLDetailsElement>("details[data-proof-evidence]")
        .forEach((details) => {
          if (!details.open) {
            openedForPrint.add(details);
            details.open = true;
          }
        });
    };
    const restoreEvidence = () => {
      openedForPrint.forEach((details) => {
        details.open = false;
      });
      openedForPrint.clear();
    };
    window.addEventListener("beforeprint", expandEvidence);
    window.addEventListener("afterprint", restoreEvidence);
    return () => {
      window.removeEventListener("beforeprint", expandEvidence);
      window.removeEventListener("afterprint", restoreEvidence);
      restoreEvidence();
    };
  }, []);

  return (
    <div
      data-no-print
      className={cn(
        "mx-auto flex w-full max-w-[560px] flex-wrap items-center justify-between gap-3",
        className,
      )}
    >
      <LinkButton
        href="/portfolio"
        variant="ghost"
        size="sm"
        className="min-h-11 px-2"
      >
        <span aria-hidden="true">←</span>
        Back to portfolio
      </LinkButton>
      <Button
        variant="secondary"
        size="sm"
        className="min-h-11"
        onClick={() => window.print()}
      >
        Print or save as PDF
      </Button>
    </div>
  );
}
