import type { ReactNode } from "react";

// Render route content immediately, including before hydration. Individual
// controls own their transitions; the reading surface never needs to fade in.
export function ContentTransition({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
