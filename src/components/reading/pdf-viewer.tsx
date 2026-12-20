"use client";

import {
  forwardRef,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Document, Page, pdfjs } from "react-pdf";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

// Served from /public by scripts/copy-pdf-worker.mjs. pdf.js will not load a
// worker cross-origin and this app pulls no external assets.
pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

// Fetch the file once instead of streaming page ranges. A reading session runs
// far longer than a signed URL is comfortable holding open for repeated range
// requests, and an article is a few megabytes, so one download up front is
// both simpler and immune to the URL expiring mid-read.
const DOC_OPTIONS = { disableRange: true, disableStream: true } as const;

const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.35, 1.6, 2];

export type PdfViewerHandle = {
  goToPage: (page: number) => void;
};

export const PdfViewer = forwardRef<
  PdfViewerHandle,
  {
    url: string;
    fileName: string;
    targetPage?: number | null;
    onRetry?: () => void;
    className?: string;
  }
>(function PdfViewer({ url, fileName, targetPage, onRetry, className }, ref) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollFrame = useRef<number | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [numPages, setNumPages] = useState(0);
  const [current, setCurrent] = useState(1);
  const [zoomIdx, setZoomIdx] = useState(2);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<number | null>(null);

  const goToPage = useCallback((page: number) => {
    const el = pageRefs.current.get(page);
    const container = scrollRef.current;
    if (!el || !container) return;
    const top =
      el.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop;
    container.scrollTo({ top, behavior: "smooth" });
    setCurrent(page);
    setFlash(page);
    if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 1400);
  }, []);

  useImperativeHandle(ref, () => ({ goToPage }), [goToPage]);

  useEffect(() => {
    if (targetPage && numPages >= targetPage && width > 0) {
      const frame = requestAnimationFrame(() => goToPage(targetPage));
      return () => cancelAnimationFrame(frame);
    }
  }, [goToPage, numPages, targetPage, width]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Track which page is in view so the counter stays honest while scrolling.
  const onScroll = useCallback(() => {
    if (scrollFrame.current !== null) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const container = scrollRef.current;
      if (!container) return;
      const position =
        container.getBoundingClientRect().top + container.clientHeight / 3;
      let best = 1;
      for (const [page, el] of pageRefs.current) {
        if (el.getBoundingClientRect().top <= position)
          best = Math.max(best, page);
      }
      setCurrent(best);
    });
  }, []);

  useEffect(
    () => () => {
      if (scrollFrame.current !== null)
        cancelAnimationFrame(scrollFrame.current);
      if (flashTimer.current !== null) clearTimeout(flashTimer.current);
    },
    [],
  );

  const registerPage = useCallback(
    (page: number, element: HTMLDivElement | null) => {
      if (element) pageRefs.current.set(page, element);
      else pageRefs.current.delete(page);
    },
    [],
  );

  const pageWidth = Math.max(
    240,
    Math.min(width - 32, 900) * ZOOM_STEPS[zoomIdx],
  );

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-[color:var(--border-soft)] bg-[color:var(--surface-1)] px-4 py-2">
        <span
          className="min-w-0 truncate text-[length:var(--text-xs)] font-medium text-[color:var(--color-ink)]"
          title={fileName}
        >
          Document
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <span
            aria-label={
              numPages > 0 ? `Page ${current} of ${numPages}` : "Loading pages"
            }
            className="px-1 text-[length:var(--text-2xs)] text-[color:var(--color-ink-subtle)] tabular-nums"
          >
            {numPages > 0 ? `Page ${current} of ${numPages}` : "..."}
          </span>
          <ZoomButton
            label="Zoom out"
            disabled={zoomIdx === 0}
            onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
          >
            &minus;
          </ZoomButton>
          <ZoomButton
            label="Zoom in"
            disabled={zoomIdx === ZOOM_STEPS.length - 1}
            onClick={() =>
              setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))
            }
          >
            +
          </ZoomButton>
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-auto bg-[color:var(--surface-2)] px-3 py-5 sm:px-5"
      >
        {error ? (
          <div role="alert" className="flex flex-col items-start gap-3 p-4">
            <p className="text-[length:var(--text-xs)] text-[color:var(--color-ink-muted)]">
              {error}
            </p>
            {onRetry && (
              <Button size="sm" variant="secondary" onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        ) : (
          <Document
            file={url}
            options={DOC_OPTIONS}
            onLoadSuccess={(pdf) => {
              setNumPages(pdf.numPages);
              setError(null);
            }}
            onLoadError={() =>
              setError(
                "Could not open this file. Reload the page to try again.",
              )
            }
            loading={
              <div className="flex flex-col gap-3 p-2">
                <Skeleton className="h-[520px] w-full bg-[color:var(--surface-2)]" />
              </div>
            }
            className="flex flex-col items-center gap-4"
          >
            {Array.from({ length: numPages }, (_, i) => i + 1).map((page) => (
              <ReadingPdfPage
                key={page}
                page={page}
                width={pageWidth}
                measured={width > 0}
                highlighted={flash === page}
                scrollRoot={scrollRef}
                registerPage={registerPage}
              />
            ))}
          </Document>
        )}
      </div>
    </div>
  );
});

// Keep every text layer and page anchor mounted for browser Find, selection,
// assistive technology, and citation jumps. Only raster canvases are windowed.
const ReadingPdfPage = memo(function ReadingPdfPage({
  page,
  width,
  measured,
  highlighted,
  scrollRoot,
  registerPage,
}: {
  page: number;
  width: number;
  measured: boolean;
  highlighted: boolean;
  scrollRoot: RefObject<HTMLDivElement | null>;
  registerPage: (page: number, element: HTMLDivElement | null) => void;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState(
    page <= 2 || typeof IntersectionObserver === "undefined",
  );
  const [aspectRatio, setAspectRatio] = useState(Math.SQRT2);
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      elementRef.current = element;
      registerPage(page, element);
    },
    [page, registerPage],
  );
  useEffect(() => {
    const element = elementRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => setNearViewport(entry.isIntersecting),
      {
        root: scrollRoot.current,
        rootMargin: "1200px 0px",
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRoot]);
  const onPageLoaded = useCallback(
    (pdfPage: {
      getViewport: (options: { scale: number }) => {
        width: number;
        height: number;
      };
    }) => {
      const viewport = pdfPage.getViewport({ scale: 1 });
      setAspectRatio(viewport.height / viewport.width);
    },
    [],
  );
  return (
    <div
      ref={attach}
      data-page={page}
      style={{ width, minHeight: width * aspectRatio }}
      className={cn(
        "shrink-0 rounded-[var(--radius-sm)] bg-white shadow-sm ring-1 transition-shadow duration-500",
        highlighted
          ? "ring-2 ring-[color:var(--lavender-400)]"
          : "ring-[color:var(--border-soft)]",
      )}
    >
      {measured && (
        <Page
          pageNumber={page}
          width={width}
          renderMode={nearViewport ? "canvas" : "none"}
          renderAnnotationLayer={false}
          onLoadSuccess={onPageLoaded}
          loading={
            <div style={{ height: width * aspectRatio }}>
              <Skeleton className="h-full w-full bg-[color:var(--surface-2)]" />
            </div>
          }
        />
      )}
    </div>
  );
});

function ZoomButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[color:var(--color-ink-subtle)] transition-colors hover:bg-[color:var(--surface-2)] hover:text-[color:var(--color-ink)] disabled:opacity-40"
    >
      {children}
    </button>
  );
}
