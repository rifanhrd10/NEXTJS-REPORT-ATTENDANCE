import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

// Render the real TSX components without a browser or a running app/database.
const { outputFiles } = await build({
  stdin: {
    contents: `export { PreviewResults } from "./app/operations/payroll-admin-details.tsx";
      export { createElement } from "react";
      export { renderToStaticMarkup } from "react-dom/server";`,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { PreviewResults, createElement, renderToStaticMarkup } = compiled.exports;

test("payroll cannot navigate to settings while a preview mutation is pending", () => {
  const preview = {
    period: { outletName: "Outlet test", dateFrom: "2020-01-01", dateTo: "2020-01-31" },
    missingRateEmployees: [{ id: "employee", code: "1001", name: "Test employee", uncoveredWorkDates: ["2020-01-01"] }],
    inactiveMonthlyEmployees: [], unassignedAdditions: [], slips: [],
  };
  const render = (busy) => renderToStaticMarkup(createElement(PreviewResults, {
    preview, busy, canEdit: true,
  }));
  assert.match(render(true), /<button[^>]*disabled=""[^>]*>Buka pengaturan gaji<\/button>/);
  assert.match(render(false), /<button(?![^>]*disabled)[^>]*>Buka pengaturan gaji<\/button>/);
});
