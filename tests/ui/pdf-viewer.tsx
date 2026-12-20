import React, { forwardRef, useImperativeHandle } from "react";

// Keep document rendering isolated; the real ReadingView owns all interactions.
export const PdfViewer = forwardRef(function TestPdfViewer(_props, ref) {
  useImperativeHandle(ref, () => ({ jumpToPage: () => {} }));
  return (
    <div
      className="h-full min-h-96 overflow-auto bg-neutral-200 p-4 sm:p-8"
      aria-label="Test document"
    >
      <article
        className="mx-auto min-h-[600px] max-w-[620px] bg-white p-6 shadow-md sm:p-10"
        style={{ color: "#171717", backgroundColor: "#ffffff" }}
      >
        <p
          className="mb-8 text-xs font-semibold tracking-wide"
          style={{ color: "#525252" }}
        >
          READING TEST FIXTURE · SAMPLE DOCUMENT
        </p>
        <h2
          className="mb-5 text-2xl leading-tight font-semibold"
          style={{ color: "#171717" }}
        >
          Evidence and the urban environment
        </h2>
        <p className="mb-5 text-base leading-7">
          This invented passage is used to test the reading interface. It does
          not describe a real study.
        </p>
        <p className="text-base leading-7">
          Imagine a study comparing temperature measurements across six
          neighbourhood sites. Some sites have trees and others have little
          shade. Which comparisons would support a claim that trees reduce
          summer heat?
        </p>
        <p
          className="mt-10 border-t border-neutral-300 pt-3 text-xs"
          style={{ color: "#525252" }}
        >
          Sample page 1
        </p>
      </article>
    </div>
  );
});
