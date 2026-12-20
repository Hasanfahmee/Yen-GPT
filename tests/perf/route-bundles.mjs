import { readFile, writeFile } from "node:fs/promises";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
const routes = [
  "auth/sign-in",
  "(app)/chat/[[...chatId]]",
  "(app)/courses/[id]/read/[materialId]",
  "(app)/portfolio",
  "(app)/admin",
];
const results = [];
for (const route of routes) {
  const sandbox = {};
  vm.runInNewContext(
    await readFile(
      `.next/server/app/${route}/page_client-reference-manifest.js`,
      "utf8",
    ),
    sandbox,
  );
  const manifest = Object.values(sandbox.__RSC_MANIFEST)[0];
  const files = [...new Set(Object.values(manifest.entryJSFiles).flat())];
  const chunks = await Promise.all(
    files.map(async (file) => {
      const bytes = await readFile(`.next/${file}`);
      return {
        file,
        rawBytes: bytes.length,
        gzipBytes: gzipSync(bytes).length,
      };
    }),
  );
  const sourceModules = Object.entries(manifest.clientModules)
    .filter(([name]) => name.includes("/src/"))
    .map(([name, value]) => ({
      name,
      chunks: value.chunks,
      async: value.async,
    }));
  results.push({
    route,
    directEntryRawBytes: chunks.reduce((n, c) => n + c.rawBytes, 0),
    directEntryGzipBytes: chunks.reduce((n, c) => n + c.gzipBytes, 0),
    chunks: chunks.sort((a, b) => b.rawBytes - a.rawBytes),
    sourceModules,
  });
}
await writeFile(
  process.argv[2] ?? "/tmp/qualia-route-bundles.json",
  JSON.stringify(
    {
      note: "Manifest direct entry chunks only. Runtime/framework transitive chunks and async dependency loading are not a complete network budget.",
      results,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify(
    results.map(
      ({
        route,
        directEntryRawBytes,
        directEntryGzipBytes,
        sourceModules,
      }) => ({
        route,
        directEntryRawBytes,
        directEntryGzipBytes,
        modules: sourceModules.map((x) => x.name),
      }),
    ),
    null,
    2,
  ),
);
