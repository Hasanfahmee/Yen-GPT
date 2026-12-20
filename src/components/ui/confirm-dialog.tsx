"use client";

import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";

import { Button } from "@/components/ui/button";
import { useFocusTrap } from "@/lib/hooks/use-focus-trap";
import { fade, scaleIn } from "@/lib/motion";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  busy = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useFocusTrap(dialogRef, {
    active: open,
    onEscape: () => {
      if (!busy) onCancel();
    },
  });

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          role="presentation"
        >
          <motion.div
            variants={fade}
            initial="hidden"
            animate="visible"
            exit="hidden"
            onClick={() => {
              if (!busy) onCancel();
            }}
            aria-hidden="true"
            className="absolute inset-0 bg-black/45 backdrop-blur-sm"
          />

          <motion.div
            ref={dialogRef}
            variants={scaleIn}
            initial="hidden"
            animate="visible"
            exit="hidden"
            tabIndex={-1}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-desc`}
            className="relative flex max-h-[90dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[var(--radius-lg)] border p-[var(--space-6)] shadow-[var(--shadow-card)]"
            style={{
              background: "var(--surface-strong)",
              borderColor: "var(--border-soft)",
            }}
          >
            <h2
              id={`${id}-title`}
              className="text-[length:var(--text-lg)] font-semibold tracking-[-0.01em] text-[color:var(--color-ink)]"
            >
              {title}
            </h2>

            <div
              id={`${id}-desc`}
              className="text-[length:var(--text-sm)] leading-relaxed text-[color:var(--color-ink-muted)]"
            >
              {description}
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="ghost"
                onClick={onCancel}
                disabled={busy}
              >
                {cancelLabel}
              </Button>
              <Button
                type="button"
                variant="subtle"
                onClick={onConfirm}
                loading={busy}
                disabled={confirmDisabled}
              >
                {confirmLabel}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
