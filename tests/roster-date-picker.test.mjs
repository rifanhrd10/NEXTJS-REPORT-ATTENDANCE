import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { PasswordInput } from "./app/password-input.tsx";
      export { RosterDatePicker } from "./app/operations/roster-date-picker.tsx";
      export { RosterEmployeeMultiSelect } from "./app/operations/roster-employee-picker.tsx";
      export { RosterHistoryPanel } from "./app/operations/roster-history.tsx";
      export { buildQuickPatternEntries, listDateRange, MAX_ROSTER_PLAN_DAYS, mergeRosterPlanDays } from "./app/operations/roster-plan.ts";
      export { createElement } from "react";
      export { renderToStaticMarkup } from "react-dom/server";
    `,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
});
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const {
  PasswordInput,
  RosterDatePicker,
  RosterEmployeeMultiSelect,
  RosterHistoryPanel,
  buildQuickPatternEntries,
  listDateRange,
  MAX_ROSTER_PLAN_DAYS,
  mergeRosterPlanDays,
  createElement,
  renderToStaticMarkup,
} = compiled.exports;

test("listDateRange supports forward, backward, and single-day drags", () => {
  assert.deepEqual(listDateRange("2026-12-08", "2026-12-10"), ["2026-12-08", "2026-12-09", "2026-12-10"]);
  assert.deepEqual(listDateRange("2026-12-10", "2026-12-08"), ["2026-12-08", "2026-12-09", "2026-12-10"]);
  assert.deepEqual(listDateRange("2026-12-08", "2026-12-08"), ["2026-12-08"]);
  assert.equal(listDateRange("2026-12-08", "2026-12-31").length, 24);
});

test("mergeRosterPlanDays enforces max day cap while allowing slot updates and removals", () => {
  const fullMonth = listDateRange("2026-12-01", "2026-12-31").map((workDate) => ({ workDate, slot: "shift1" }));
  const initial = mergeRosterPlanDays([], fullMonth);
  assert.equal(initial.days.length, MAX_ROSTER_PLAN_DAYS);
  assert.equal(initial.skippedByLimit, 0);

  // Updating an existing date and adding a 32nd date caps the new date.
  const updated = mergeRosterPlanDays(initial.days, [
    { workDate: "2026-12-06", slot: "off" },
    { workDate: "2027-01-01", slot: "shift1" },
  ]);
  assert.equal(updated.days.length, MAX_ROSTER_PLAN_DAYS);
  assert.equal(updated.skippedByLimit, 1);
  assert.equal(updated.days.find((d) => d.workDate === "2026-12-06")?.slot, "off");
  assert.equal(updated.days.some((d) => d.workDate === "2027-01-01"), false);

  // Removing a date frees capacity.
  const cleared = mergeRosterPlanDays(updated.days, [
    { workDate: "2026-12-01", slot: null },
    { workDate: "2027-01-01", slot: "shift2" },
  ]);
  assert.equal(cleared.days.length, MAX_ROSTER_PLAN_DAYS);
  assert.equal(cleared.skippedByLimit, 0);
  assert.equal(cleared.days.at(-1)?.workDate, "2027-01-01");
});

test("buildQuickPatternEntries builds weekday, weekend-off, and sunday-off schedules", () => {
  // Dec 2026: Saturdays = 5,12,19,26; Sundays = 6,13,20,27
  const weekdaysOff = buildQuickPatternEntries({
    month: "2026-12-01",
    fromDay: 8,
    toDay: 31,
    pattern: "weekdays_weekend_off",
    workSlot: "shift1",
  });
  assert.equal(weekdaysOff.length, 24);
  const byDate = new Map(weekdaysOff.map((e) => [e.workDate, e.slot]));
  assert.equal(byDate.get("2026-12-08"), "shift1"); // Tue
  assert.equal(byDate.get("2026-12-12"), "off");    // Sat
  assert.equal(byDate.get("2026-12-13"), "off");    // Sun
  assert.equal(byDate.get("2026-12-31"), "shift1"); // Thu

  // Drag 8..31 all shift1, then apply weekend_off without touching weekdays or dates 1..7.
  const dragged = mergeRosterPlanDays(
    [],
    listDateRange("2026-12-08", "2026-12-31").map((workDate) => ({ workDate, slot: "shift1" })),
  ).days;
  const weekendEntries = buildQuickPatternEntries({
    month: "2026-12-01",
    fromDay: 8,
    toDay: 31,
    pattern: "weekend_off",
    workSlot: "shift1",
  });
  const afterWeekendOff = mergeRosterPlanDays(dragged, weekendEntries).days;
  assert.equal(afterWeekendOff.length, 24);
  assert.equal(afterWeekendOff.find((d) => d.workDate === "2026-12-12")?.slot, "off");
  assert.equal(afterWeekendOff.find((d) => d.workDate === "2026-12-13")?.slot, "off");
  assert.equal(afterWeekendOff.find((d) => d.workDate === "2026-12-14")?.slot, "shift1");

  // weekdays_only clears Sat/Sun in range.
  const weekdaysOnlyEntries = buildQuickPatternEntries({
    month: "2026-12-01",
    fromDay: 8,
    toDay: 31,
    pattern: "weekdays_only",
    workSlot: "shift2",
  });
  const afterWeekdaysOnly = mergeRosterPlanDays(afterWeekendOff, weekdaysOnlyEntries).days;
  assert.equal(afterWeekdaysOnly.some((d) => d.workDate === "2026-12-12" || d.workDate === "2026-12-13"), false);
  assert.equal(afterWeekdaysOnly.find((d) => d.workDate === "2026-12-14")?.slot, "shift2");

  // mon_sat_sunday_off keeps Saturday working and Sunday off.
  const sixDays = buildQuickPatternEntries({
    month: "2026-12-01",
    fromDay: 1,
    toDay: 31,
    pattern: "mon_sat_sunday_off",
    workSlot: "shift1",
  });
  const sixByDate = new Map(sixDays.map((e) => [e.workDate, e.slot]));
  assert.equal(sixByDate.get("2026-12-05"), "shift1"); // Sat
  assert.equal(sixByDate.get("2026-12-06"), "off");    // Sun

  // mon_sat_only keeps Saturday working and clears Sunday in range.
  const monSatOnly = buildQuickPatternEntries({
    month: "2026-12-01",
    fromDay: 1,
    toDay: 7,
    pattern: "mon_sat_only",
    workSlot: "shift2",
  });
  assert.equal(monSatOnly.find((e) => e.workDate === "2026-12-05")?.slot, "shift2");
  assert.equal(monSatOnly.find((e) => e.workDate === "2026-12-06")?.slot, null);

  // February clamps to 28 days in non-leap year.
  const febEntries = buildQuickPatternEntries({
    month: "2026-02-01",
    fromDay: 1,
    toDay: 31,
    pattern: "all_work",
    workSlot: "shift1",
  });
  assert.equal(febEntries.length, 28);
});

test("RosterDatePicker renders Isi cepat in create mode and omits it in edit mode", () => {
  const options = {
    shift1: { label: "Pagi", hours: "08:00–16:00" },
    shift2: { label: "Sore", hours: "14:00–22:00" },
    shiftFull: { label: "Shift Full", hours: "08:00–22:00" },
    off: { label: "Libur" },
  };
  const createHtml = renderToStaticMarkup(createElement(RosterDatePicker, {
    today: "2026-12-08",
    initialDate: "2026-12-08",
    days: [{ workDate: "2026-12-08", slot: "shift1" }],
    options,
    onPick: () => {},
    onPickMany: () => {},
  }));
  assert.match(createHtml, /Isi cepat/);
  assert.match(createHtml, /Mulai hari ini \(8–31\)/);
  assert.match(createHtml, /Pilih shift isi cepat/);
  assert.match(createHtml, /14:00–22:00/);
  assert.match(createHtml, /08:00–22:00/);
  assert.match(createHtml, /Sabtu &amp; Minggu/);
  assert.match(createHtml, /23 hari Pagi · 8 hari Libur/);
  assert.match(createHtml, /Terapkan ke kalender/);
  assert.match(createHtml, /8 Des 2026 · Pagi/);
  assert.match(createHtml, /Bersihkan/);

  const editHtml = renderToStaticMarkup(createElement(RosterDatePicker, {
    today: "2026-12-08",
    days: [],
    options,
    onPick: () => {},
    edit: {
      month: "2026-12-01",
      onMonthChange: () => {},
      saved: new Map(),
      deleteMode: false,
    },
  }));
  assert.match(editHtml, /Jadwal tersimpan/);
  assert.doesNotMatch(editHtml, /Isi cepat/);
});

test("RosterEmployeeMultiSelect renders selected chips, count badge, and compact overflow", () => {
  const employees = [
    { id: "e1", name: "Testing", outlet_id: "o1", position: "Kasir" },
    { id: "e2", name: "Budi", outlet_id: "o1", position: "Barista" },
    { id: "e3", name: "Citra", outlet_id: "o1", position: "Supervisor" },
    { id: "e4", name: "Dina", outlet_id: "o1", position: "Crew" },
  ];
  const html = renderToStaticMarkup(createElement(RosterEmployeeMultiSelect, {
    employees,
    selectedIds: ["e1", "e2", "e3", "e4"],
    outletId: "o1",
    outletName: "Mont Blanc",
    outletNamesById: new Map([["o1", "Mont Blanc"]]),
    plannedDaysCount: 10,
    maxCreateRows: 1550,
    onToggle: () => {},
    onSelectMany: () => {},
    onClear: () => {},
  }));
  assert.match(html, /Testing/);
  assert.match(html, /\+1 lainnya/);
  assert.match(html, />4</);
});

test("RosterHistoryPanel groups batch creations and shows shift transitions", () => {
  const history = [
    {
      id: "h1",
      employee_id: "e1",
      employee_name: "Testing",
      work_date: "2026-12-08",
      action: "created",
      before_json: null,
      after_json: JSON.stringify({ outletId: "o1", shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00" }),
      reason: "Jadwal dibuat",
      actor_type: "admin",
      actor_id: "a1",
      actor_name: "Super Admin",
      created_at: "2026-12-08 03:24:00",
    },
    {
      id: "h2",
      employee_id: "e1",
      employee_name: "Testing",
      work_date: "2026-12-09",
      action: "created",
      before_json: null,
      after_json: JSON.stringify({ outletId: "o1", shiftKey: "off", kind: "off", start: "00:00", end: "00:00" }),
      reason: "Jadwal dibuat",
      actor_type: "admin",
      actor_id: "a1",
      actor_name: "Super Admin",
      created_at: "2026-12-08 03:24:00",
    },
    {
      id: "h3",
      employee_id: "e2",
      employee_name: "Budi",
      work_date: "2026-12-10",
      action: "updated",
      before_json: JSON.stringify({ outletId: "o1", shiftKey: "shift1", kind: "work", start: "08:00", end: "16:00" }),
      after_json: JSON.stringify({ outletId: "o1", shiftKey: "shift2", kind: "work", start: "14:00", end: "22:00" }),
      reason: "Jadwal diubah",
      actor_type: "admin",
      actor_id: "a1",
      actor_name: "Super Admin",
      created_at: "2026-12-08 03:25:00",
    },
  ];
  const html = renderToStaticMarkup(createElement(RosterHistoryPanel, {
    history,
    loading: false,
    error: "",
    outletNamesById: new Map([["o1", "Mont Blanc"]]),
    resolveShiftName: (_outletId, key) => ({ shift1: "Pagi", shift2: "Sore", shiftFull: "Shift Full" }[key]),
  }));
  assert.match(html, /Riwayat perubahan/);
  assert.match(html, /2 tanggal/);
  assert.match(html, /Rincian 2 tanggal/);
  assert.match(html, /Pagi · 1/);
  assert.match(html, /Libur · 1/);
  assert.match(html, /Pagi · 08:00–16:00/);
  assert.match(html, /Sore · 14:00–22:00/);
  assert.match(html, /Mont Blanc/);
  assert.match(html, /Super Admin/);
});

test("PasswordInput renders masked input and accessible eye toggle", () => {
  const html = renderToStaticMarkup(createElement(PasswordInput, {
    value: "rahasia123",
    onChange: () => {},
    toggleLabel: "kata sandi",
  }));
  assert.match(html, /type="password"/);
  assert.match(html, /aria-label="Lihat kata sandi"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /class="password-toggle"/);
});
