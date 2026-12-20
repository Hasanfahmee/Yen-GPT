"use client";

import { useEffect, useRef } from "react";

type FocusTrapOptions = {
  active: boolean;
  onEscape?: () => void;
  initialFocusRef?: { current: HTMLElement | null };
};

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

// Scroll lock is refcounted rather than saved per-trap. React does not
// guarantee that concurrently active traps unmount in the order they
// mounted, so a per-trap snapshot can restore a stale value: whichever
// trap cleans up last wins, which either unlocks the body while a modal
// is still open or pins overflow:hidden inline forever.
const trapStack: symbol[] = [];

function focusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.closest('[inert], [hidden], [aria-hidden="true"]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== "hidden",
  );
}

let scrollLocks = 0;
let overflowBeforeLock = "";

function lockBodyScroll() {
  if (scrollLocks === 0) {
    overflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLocks += 1;
}

function unlockBodyScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1);
  if (scrollLocks === 0) {
    document.body.style.overflow = overflowBeforeLock;
  }
}

export function useFocusTrap(
  containerRef: { current: HTMLElement | null },
  { active, onEscape, initialFocusRef }: FocusTrapOptions,
) {
  const onEscapeRef = useRef(onEscape);
  useEffect(() => {
    onEscapeRef.current = onEscape;
  });

  useEffect(() => {
    if (!active) return;

    const trapId = Symbol("focus-trap");
    trapStack.push(trapId);
    const isTopTrap = () => trapStack.at(-1) === trapId;

    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = window.setTimeout(() => {
      if (!isTopTrap()) return;
      const root = containerRef.current;
      const target =
        initialFocusRef?.current ??
        (root ? focusableElements(root)[0] : null) ??
        root;
      target?.focus();
    }, 0);

    lockBodyScroll();

    function onKeyDown(e: KeyboardEvent) {
      if (!isTopTrap() || e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onEscapeRef.current?.();
        return;
      }
      if (e.key !== "Tab") return;

      const root = containerRef.current;
      if (!root) return;
      const focusables = focusableElements(root);
      if (focusables.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;

      if (e.shiftKey && (current === first || current === root)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && current === last) {
        e.preventDefault();
        first.focus();
      } else if (current instanceof Node && !root.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    }

    function onFocusIn(event: FocusEvent) {
      if (!isTopTrap()) return;
      const root = containerRef.current;
      if (
        root &&
        event.target instanceof Node &&
        !root.contains(event.target)
      ) {
        (focusableElements(root)[0] ?? root).focus({ preventScroll: true });
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn);

    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn);
      const wasTop = isTopTrap();
      const index = trapStack.indexOf(trapId);
      if (index !== -1) trapStack.splice(index, 1);
      unlockBodyScroll();
      if (wasTop && previous?.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [active, containerRef, initialFocusRef]);
}
