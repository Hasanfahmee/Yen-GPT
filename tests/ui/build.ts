import path from "node:path";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

const directory = __dirname;
const root = path.resolve(directory, "../..");

let bundle: Promise<string> | undefined;
let styles: Promise<string> | undefined;

export function uiBundle(): Promise<string> {
  bundle ??= build({
    entryPoints: [path.join(directory, "entry.tsx")],
    absWorkingDir: root,
    tsconfig: path.join(root, "tsconfig.json"),
    bundle: true,
    write: false,
    outdir: "/tmp/qualia-ui-test-bundle",
    loader: { ".woff": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    platform: "browser",
    format: "iife",
    target: "es2022",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [
      {
        name: "isolated-ui-stubs",
        setup(plugin) {
          plugin.onResolve(
            { filter: /^@\/lib\/(auth|server\/chat-proofs)$/ },
            (args) => ({ path: args.path, namespace: "proof-server-fixture" }),
          );
          plugin.onLoad(
            { filter: /.*/, namespace: "proof-server-fixture" },
            (args) => ({
              loader: "js",
              contents: args.path.endsWith("/auth")
                ? "export async function getCurrentUser(){ return {id:'fixture-owner'}; }"
                : "export async function getChatProof(){ return window.__proofPageRecord; }",
            }),
          );
          plugin.onResolve(
            { filter: /components\/reading\/pdf-viewer$/ },
            () => ({ path: path.join(directory, "pdf-viewer.tsx") }),
          );
          plugin.onResolve({ filter: /^next\/link$/ }, () => ({
            path: path.join(directory, "next-link.tsx"),
          }));
          plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: path.join(directory, "next-navigation.ts"),
          }));
          plugin.onResolve({ filter: /^\.\/actions$/ }, (args) => {
            if (args.resolveDir.endsWith(path.join("courses", "[id]")))
              return { path: path.join(directory, "course-actions.ts") };
            if (args.resolveDir.endsWith(path.join("read", "[materialId]")))
              return { path: path.join(directory, "reading-action.ts") };
            if (args.resolveDir.endsWith(path.join("session", "new"))) {
              return { path: path.join(directory, "session-action.ts") };
            }
            return undefined;
          });
          plugin.onResolve(
            { filter: /session\/continue-chat-action$/ },
            () => ({
              path: path.join(directory, "session-action.ts"),
            }),
          );
        },
      },
    ],
  }).then((result) => {
    const js = result.outputFiles!.find((file) =>
      file.path.endsWith(".js"),
    )!.text;
    const css = result
      .outputFiles!.filter((file) => file.path.endsWith(".css"))
      .map((file) => file.text)
      .join("\n");
    return `const fixtureStyle=document.createElement("style");fixtureStyle.textContent=${JSON.stringify(css)};document.head.appendChild(fixtureStyle);\n${js}`;
  });
  return bundle;
}

export function uiStyles(): Promise<string> {
  const source = path.join(root, "src/app/globals.css");
  styles ??= readFile(source, "utf8")
    .then((css) =>
      postcss([tailwindcss({ base: root })]).process(css, { from: source }),
    )
    .then((result) => result.css);
  return styles;
}
