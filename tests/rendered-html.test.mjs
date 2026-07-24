import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the attendance application shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Attendance Control<\/title>/i);
  assert.match(html, /Login admin absensi/);
  assert.match(html, /Guardrail absensi/);
  assert.match(html, /admin@attendance\.local/);
  assert.doesNotMatch(html, /Your site is taking shape|codex-preview/i);
  assert.doesNotMatch(html, /react-loading-skeleton/i);
});

test("attendance app includes requested product modules", async () => {
  const app = await readFile(
    new URL("../app/attendance-app.tsx", import.meta.url),
    "utf8",
  );

  assert.match(app, /CRUD karyawan/);
  assert.match(app, /CRUD outlet dan dua shift/);
  assert.match(app, /Login dan CRUD admin/);
  assert.match(app, /Aturan potongan telat/);
  assert.match(app, /Verifikasi wajah dan lokasi/);
  assert.match(app, /anti-photo\/video spoofing/);
});
