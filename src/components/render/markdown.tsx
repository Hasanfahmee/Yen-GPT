"use client";

import { lazy, memo, Suspense } from "react";
import { cn } from "@/lib/utils";

const MarkdownContent = lazy(() =>
  import("./markdown-content").then((module) => ({
    default: module.MarkdownContent,
  })),
);

export const Markdown = memo(function Markdown({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <Suspense
      fallback={
        <div className={cn("md-body whitespace-pre-wrap", className)}>
          {children}
        </div>
      }
    >
      <MarkdownContent className={className}>{children}</MarkdownContent>
    </Suspense>
  );
});
