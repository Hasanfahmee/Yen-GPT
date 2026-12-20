"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

export function RouteAnnouncer() {
  const pathname = usePathname();
  const firstRender = useRef(true);
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const main = document.getElementById("main-content");
    const active = document.activeElement;
    if (
      main &&
      (!active || active === document.body || !main.contains(active))
    ) {
      main.focus({ preventScroll: true });
    }
    const t = window.setTimeout(() => setTitle(document.title), 150);
    return () => window.clearTimeout(t);
  }, [pathname]);

  return (
    <div role="status" aria-live="polite" className="sr-only">
      {title}
    </div>
  );
}
