import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { uiStyles } from "../ui/build";

type PerformanceWindow = Window & {
  __markdownParses: number;
  renderTranscript: (draft: string, changed?: boolean) => void;
  renderPdf: () => void;
  jumpPdf: (page: number) => void;
};

const root = process.cwd();
async function bundle() {
  const result = await build({
    stdin: {
      resolveDir: root,
      loader: "tsx",
      contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {flushSync} from 'react-dom';
      import {Markdown} from './src/components/render/markdown';
      import {PdfViewer} from './src/components/reading/pdf-viewer';
      const root=createRoot(document.getElementById('root'));
      const pdfRef=React.createRef(); window.jumpPdf=(page)=>pdfRef.current.goToPage(page);
      window.__markdownParses=0;
      window.renderTranscript=(draft,changed=false)=>flushSync(()=>root.render(<div><input value={draft} readOnly />{Array.from({length:20},(_,i)=><Markdown key={i}>{'Reasoning '+i+' with $x^2$'+(changed&&i===19?' revised':'')}</Markdown>)}</div>));
      window.renderPdf=()=>flushSync(()=>root.render(<div style={{height:600,display:'flex'}}><PdfViewer ref={pdfRef} url="/sample.pdf" fileName="Twenty pages" className="w-full" /></div>));
    `,
    },
    loader: { ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    tsconfig: path.join(root, "tsconfig.json"),
    bundle: true,
    write: false,
    outdir: "/tmp/qualia-performance-bundle",
    format: "iife",
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "measure-markdown",
        setup(plugin) {
          plugin.onResolve({ filter: /^react-markdown$/ }, () => ({
            path: "instrumented-markdown",
            namespace: "measurement",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "measurement" }, () => ({
            loader: "js",
            resolveDir: root,
            contents: `import React from '${path.join(root, "node_modules/react/index.js")}'; import Original from '${path.join(root, "node_modules/react-markdown/index.js")}'; export default function Markdown(props){window.__markdownParses++;return React.createElement(Original,props);}`,
          }));
          plugin.onResolve({ filter: /^next\/link$/ }, () => ({
            path: path.join(root, "tests/ui/next-link.tsx"),
          }));
        },
      },
    ],
  });
  return {
    js: result.outputFiles.find((f) => f.path.endsWith(".js"))!.text,
    css:
      (await uiStyles()) +
      (result.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? ""),
  };
}
function samplePdf(pages: number) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ")}] >>`,
  ];
  for (let i = 0; i < pages; i++) {
    const stream = `BT /F1 14 Tf 50 740 Td (Evidence on page ${i + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
      .join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

test("unchanged transcript math is not reparsed while composing; changed content still updates", async ({
  page,
}) => {
  const { js, css } = await bundle();
  await page.setContent(`<style>${css}</style><div id="root"></div>`);
  await page.addScriptTag({ content: js });
  await page.evaluate(() => {
    const w = window as unknown as PerformanceWindow;
    w.renderTranscript("");
  });
  await expect(page.locator(".katex")).toHaveCount(20);
  await page.evaluate(() => {
    const w = window as unknown as PerformanceWindow;
    for (let i = 0; i < 25; i++) w.renderTranscript("draft " + i);
  });
  expect(
    await page.evaluate(
      () => (window as unknown as PerformanceWindow).__markdownParses,
    ),
  ).toBe(20);
  await expect(page.locator(".katex")).toHaveCount(20);
  await page.evaluate(() =>
    (window as unknown as PerformanceWindow).renderTranscript("draft", true),
  );
  expect(
    await page.evaluate(
      () => (window as unknown as PerformanceWindow).__markdownParses,
    ),
  ).toBe(21);
  await expect(page.getByText(/revised/)).toBeVisible();
});

test("PDF keeps every text layer and anchor while rasterizing only nearby pages", async ({
  page,
}) => {
  const { js, css } = await bundle();
  await page.route("http://performance.test/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/pdf.worker.min.mjs")
      return route.fulfill({
        contentType: "text/javascript",
        body: await readFile(
          path.join(root, "public/pdf.worker.min.mjs"),
          "utf8",
        ),
      });
    if (pathname === "/sample.pdf")
      return route.fulfill({
        contentType: "application/pdf",
        body: samplePdf(20),
      });
    return route.fulfill({
      contentType: "text/html",
      body: `<style>${css}</style><div id="root"></div>`,
    });
  });
  await page.goto("http://performance.test/");
  await page.addScriptTag({ content: js });
  await page.evaluate(() =>
    (window as unknown as PerformanceWindow).renderPdf(),
  );
  await expect(page.locator("[data-page]")).toHaveCount(20);
  await expect(
    page.getByText("Evidence on page 20", { exact: true }),
  ).toHaveCount(1);
  await expect.poll(() => page.locator("canvas").count()).toBeGreaterThan(0);
  expect(await page.locator("canvas").count()).toBeLessThan(8);
  await page.evaluate(() =>
    (window as unknown as PerformanceWindow).jumpPdf(20),
  );
  await expect(page.locator('[data-page="20"] canvas')).toHaveCount(1);
  await expect.poll(() => page.locator("canvas").count()).toBeLessThan(8);
  await expect(page.locator(".react-pdf__Page__textContent")).toHaveCount(20);
});
