import { execFileSync } from "node:child_process";
import path from "node:path";
import { build } from "esbuild";

/** Exercise Next's Flight serializer; ordinary renderToString misses this error. */
export async function checkServerButtonSerialization() {
  const result = await build({
    entryPoints: [path.resolve("src/components/ui/button.tsx")],
    tsconfig: path.resolve("tsconfig.json"),
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    external: ["react", "react/jsx-runtime"],
    plugins: [
      {
        name: "next-link-client-boundary",
        setup(plugin) {
          // Link is irrelevant to the server form and normally compiled as a
          // client reference by Next. Do not execute its client hooks in Node.
          plugin.onResolve({ filter: /^next\/link$/ }, () => ({
            path: "next-link",
            namespace: "client-boundary",
          }));
          plugin.onLoad({ filter: /.*/, namespace: "client-boundary" }, () => ({
            contents:
              "export default function Link(){ throw new Error('Link not used in server Button regression'); }",
            loader: "js",
          }));
        },
      },
    ],
  });
  const check = `
const assert = require('node:assert/strict');
const React = require('react');
const { renderToReadableStream } = require('next/dist/compiled/react-server-dom-webpack/server.node');
async function flight(element) {
  const errors = [];
  const stream = renderToReadableStream(element, {}, { onError(error) { errors.push(error.message); } });
  return { payload: await new Response(stream).text(), errors };
}
(async () => {
  const invalid = await flight(React.createElement('button', { onClick() {} }, 'Invalid server closure'));
  assert.ok(invalid.errors.some(error => error.includes('Event handlers cannot be passed')), 'Serializer must detect the original server-handler failure');
  const Button = actualButton;
  const form = React.createElement('form', { method: 'get' },
    React.createElement('select', { name: 'version', defaultValue: '1' }, React.createElement('option', { value: '1' }, 'Version 1')),
    React.createElement(Button, { type: 'submit' }, 'Open saved version'),
    React.createElement(Button, { type: 'submit', loading: true }, 'Saving version'));
  const rendered = await flight(form);
  assert.deepEqual(rendered.errors, [], 'Server form must serialize without event handler errors');
  assert.ok(rendered.payload.includes('Open saved version'));
  assert.ok(rendered.payload.includes('"disabled":true'), 'Busy button must remain natively disabled');
  assert.ok(rendered.payload.includes('"type":"submit"'), 'Form submission semantics must remain intact');
  console.log('Next Flight server Button regression passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
`;
  return execFileSync(
    process.execPath,
    ["--conditions=react-server", "--input-type=commonjs", "-"],
    {
      input: `const actualButton = (() => { const module = { exports: {} }; ${result.outputFiles![0].text}; return module.exports.Button; })();\n${check}`,
      encoding: "utf8",
      cwd: process.cwd(),
      timeout: 20_000,
    },
  );
}

export async function checkProofPageSerialization() {
  const { readyProofStatus } = await import("./fixtures");
  const result = await build({
    entryPoints: [path.resolve("src/app/proof/chat/[proofId]/page.tsx")],
    tsconfig: path.resolve("tsconfig.json"),
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    external: [
      "react",
      "react/jsx-runtime",
      "next/dist/compiled/react-server-dom-webpack/server.node",
    ],
    plugins: [
      {
        name: "proof-page-isolated-boundaries",
        setup(plugin) {
          plugin.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({
            path: "auth",
            namespace: "server-fixture",
          }));
          plugin.onResolve({ filter: /^@\/lib\/server\/chat-proofs$/ }, () => ({
            path: "proof",
            namespace: "server-fixture",
          }));
          plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: "navigation",
            namespace: "server-fixture",
          }));
          plugin.onLoad(
            { filter: /.*/, namespace: "server-fixture" },
            (args) => ({
              contents:
                args.path === "auth"
                  ? "export async function getCurrentUser(){return {id:'fixture-owner'}}"
                  : args.path === "navigation"
                    ? "export function notFound(){throw new Error('Unexpected notFound')} export function redirect(){throw new Error('Unexpected redirect')}"
                    : `export async function getChatProof(id,userId,version){ if(userId!=='fixture-owner')throw new Error('Wrong fixture owner');const revision=${JSON.stringify(readyProofStatus.proof)};revision.version=version||2;return {revision,versions:[{version:1,createdAt:revision.createdAt},{version:2,createdAt:revision.createdAt}],stale:false};}`,
              loader: "js",
            }),
          );
          plugin.onResolve(
            {
              filter:
                /^(next\/link|.*\/(print-controls|delete-proof-button|update-proof-control))$/,
            },
            (args) => ({ path: args.path, namespace: "client-reference" }),
          );
          plugin.onLoad(
            { filter: /.*/, namespace: "client-reference" },
            (args) => {
              const name =
                args.path === "next/link"
                  ? "default"
                  : args.path.endsWith("print-controls")
                    ? "PrintControls"
                    : args.path.endsWith("delete-proof-button")
                      ? "DeleteProofButton"
                      : "UpdateProofControl";
              return {
                contents: `import {registerClientReference} from 'next/dist/compiled/react-server-dom-webpack/server.node'; const reference=registerClientReference(()=>{},${JSON.stringify(args.path)},${JSON.stringify(name)}); export {reference as ${name}};`,
                loader: "js",
              };
            },
          );
        },
      },
    ],
  });
  const check = `
const assert = require('node:assert/strict');
const React = require('react');
const { renderToReadableStream } = require('next/dist/compiled/react-server-dom-webpack/server.node');
(async()=>{
  for (const version of [undefined,'1']) {
    const errors=[];
    const manifest=new Proxy({}, {get(_target,key){return {id:String(key),chunks:[],name:String(key).split('#').at(-1)}}});
    const stream=renderToReadableStream(React.createElement(actualPage,{params:Promise.resolve({proofId:'proof-record-1'}),searchParams:Promise.resolve(version?{version}:{})}),manifest,{onError(error){errors.push(error.message)}});
    const payload=await new Response(stream).text();
    assert.deepEqual(errors,[], 'Actual proof page must serialize current and historical versions');
    assert.ok(payload.includes('Portfolio of proof'));
    assert.ok(payload.includes('Version history'));
    assert.ok(payload.includes('Saved proof versions'));
    assert.ok(payload.includes('?version=1'));
    assert.ok(payload.includes('\"aria-current\":\"page\"'));
    assert.ok(payload.includes('Separating shade from evaporation'));
    if(version) assert.ok(payload.includes('View latest proof'));
  }
  console.log('Actual proof page Flight serialization passed');
})().catch(error=>{console.error(error);process.exitCode=1});
`;
  return execFileSync(
    process.execPath,
    ["--conditions=react-server", "--input-type=commonjs", "-"],
    {
      input: `const actualPage=(()=>{const module={exports:{}};${result.outputFiles![0].text};return module.exports.default})();\n${check}`,
      encoding: "utf8",
      cwd: process.cwd(),
      timeout: 20_000,
    },
  );
}
