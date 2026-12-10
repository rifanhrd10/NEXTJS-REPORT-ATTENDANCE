import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { RequestsAdminPanel } from "./app/operations/requests-panel.tsx";
      export { createElement } from "react";
      export { renderToStaticMarkup } from "react-dom/server";
    `,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  loader: { ".css": "empty" },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { RequestsAdminPanel, createElement, renderToStaticMarkup } = compiled.exports;

test("RequestsAdminPanel renders unified header, period capsule, mode switch, and shimmer skeleton", () => {
  const html = renderToStaticMarkup(createElement(RequestsAdminPanel, {
    initialDate: "2026-12-10",
  }));
  assert.match(html, /Cuti &amp; persetujuan/);
  assert.match(html, /requests-period-capsule/);
  assert.match(html, /requests-mode-switch/);
  assert.match(html, /Persetujuan/);
  assert.match(html, /Saldo/);
  assert.match(html, /requests-skeleton/);
  assert.match(html, /requests-shimmer/);
});
