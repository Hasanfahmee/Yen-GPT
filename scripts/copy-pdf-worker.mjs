// pdf.js refuses to run its worker from a different origin, and the app loads
// no external assets, so the worker is served from /public. Copied on install
// rather than committed so it can never drift from the pdfjs-dist version
// react-pdf actually resolves.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

try {
  const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));
  const src = join(pdfjs, "build", "pdf.worker.min.mjs");
  mkdirSync("public", { recursive: true });
  copyFileSync(src, join("public", "pdf.worker.min.mjs"));
  console.log("Copied pdf.worker.min.mjs to public/");
} catch (err) {
  // A missing worker breaks the reading viewer, not the whole app, so a fresh
  // clone without pdfjs-dist yet should still finish installing.
  console.warn(`Could not copy pdf worker: ${err.message}`);
}
