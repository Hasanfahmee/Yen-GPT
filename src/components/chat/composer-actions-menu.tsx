"use client";

import { memo, useEffect, useId, useRef, useState } from "react";

import { cn } from "@/lib/utils";

type ComposerActionsMenuProps = {
  attachDisabled?: boolean;
  onAttach: () => void;
  proofLabel: string;
  proofDescription?: string;
  proofDisabled?: boolean;
  onProof: () => void;
};

export const ComposerActionsMenu = memo(function ComposerActionsMenu({
  attachDisabled = false,
  onAttach,
  proofLabel,
  proofDescription,
  proofDisabled = false,
  onProof,
}: ComposerActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function focusItem(index: number) {
    const available = itemRefs.current.filter(
      (item): item is HTMLButtonElement => Boolean(item && !item.disabled),
    );
    if (available.length === 0) return;
    available[(index + available.length) % available.length]?.focus();
  }

  function openAndFocus(index = 0) {
    setOpen(true);
    requestAnimationFrame(() => focusItem(index));
  }

  function close({ restoreFocus = true } = {}) {
    setOpen(false);
    if (restoreFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  }

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown, true);
  }, [open]);

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const enabled = itemRefs.current.filter((item): item is HTMLButtonElement =>
      Boolean(item && !item.disabled),
    );
    const current = enabled.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (event.key === "ArrowDown") {
      event.preventDefault();
      enabled[(current + 1 + enabled.length) % enabled.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      enabled[(current - 1 + enabled.length) % enabled.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      enabled[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      enabled.at(-1)?.focus();
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Add to this message or create proof"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close({ restoreFocus: false }) : openAndFocus())}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            openAndFocus(0);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            openAndFocus(1);
          }
        }}
        className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[color:var(--color-ink-muted)] transition-colors hover:bg-[color:var(--surface-2)] hover:text-[color:var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--mint-700)]"
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path
            d="M9 3.25v11.5M3.25 9h11.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Composer actions"
          onKeyDown={handleMenuKeyDown}
          className="glass-strong absolute bottom-12 left-0 z-40 max-h-[70dvh] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-[var(--radius-md)] border border-[color:var(--border-soft)] p-1.5 shadow-[var(--shadow-card)]"
        >
          <MenuItem
            ref={(node) => {
              itemRefs.current[0] = node;
            }}
            disabled={attachDisabled}
            label="Attach files"
            description="Images or PDFs, up to 10 MB each"
            onClick={() => {
              close({ restoreFocus: false });
              onAttach();
            }}
          />
          <MenuItem
            ref={(node) => {
              itemRefs.current[1] = node;
            }}
            disabled={proofDisabled}
            label={proofLabel}
            description={proofDescription}
            onClick={() => {
              close();
              onProof();
            }}
          />
        </div>
      ) : null}
    </div>
  );
});

function MenuItem({
  ref,
  label,
  description,
  disabled,
  onClick,
}: {
  ref: React.Ref<HTMLButtonElement>;
  label: string;
  description?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full flex-col items-start rounded-[var(--radius-sm)] px-3 py-2 text-left transition-colors",
        "hover:bg-[color:var(--surface-2)] focus:bg-[color:var(--surface-2)] focus:outline-none",
        "disabled:cursor-not-allowed",
      )}
    >
      <span
        className={cn(
          "text-[length:var(--text-sm)] font-medium",
          disabled
            ? "text-[color:var(--color-ink-muted)]"
            : "text-[color:var(--color-ink)]",
        )}
      >
        {label}
      </span>
      {description ? (
        <span className="mt-0.5 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)]">
          {description}
        </span>
      ) : null}
    </button>
  );
}
