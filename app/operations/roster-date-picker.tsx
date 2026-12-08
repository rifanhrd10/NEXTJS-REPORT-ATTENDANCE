import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { UiIcon } from "../ui-icon";
import {
  MAX_ROSTER_PLAN_DAYS,
  buildQuickPatternEntries,
  listDateRange,
  mergeRosterPlanDays,
  rosterSlots,
  slotMarks,
  type RosterPickEntry,
  type RosterPlanDay,
  type RosterQuickPattern,
  type RosterSlot,
  type SavedRosterDay,
} from "./roster-plan";
import { shiftKeys, type ShiftKey } from "./shifts";
import { formatDisplayDate, shiftDate } from "./time";

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const monthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonthLabel = new Intl.DateTimeFormat("id-ID", { month: "short", year: "numeric", timeZone: "UTC" });
export type RosterShiftOptions = Record<RosterSlot, { label: string; hours?: string; disabled?: boolean }>;

type DragState = { anchor: string; current: string; active: boolean };
type EditConfig = { month: string; onMonthChange: (month: string) => void; saved: ReadonlyMap<string, SavedRosterDay>; deleteMode: boolean };
type WeekendRule = "sat_sun" | "sun_only" | "none";

const weekendOptions: Array<{ id: WeekendRule; label: string }> = [
  { id: "sat_sun", label: "Sabtu & Minggu" },
  { id: "sun_only", label: "Minggu saja" },
  { id: "none", label: "Tanpa libur" },
];

function resolveQuickPattern(weekendRule: WeekendRule, markOffDays: boolean): RosterQuickPattern {
  if (weekendRule === "sat_sun") return markOffDays ? "weekdays_weekend_off" : "weekdays_only";
  if (weekendRule === "sun_only") return markOffDays ? "mon_sat_sunday_off" : "mon_sat_only";
  return "all_work";
}

function buildRosterDragEntries({
  anchor,
  current,
  monthPrefix,
  slot,
  days,
  edit,
}: {
  anchor: string;
  current: string;
  monthPrefix: string;
  slot: RosterSlot;
  days: RosterPlanDay[];
  edit?: EditConfig;
}): RosterPickEntry[] {
  const rangeDates = listDateRange(anchor, current).filter((date) => date.startsWith(monthPrefix));
  if (edit) {
    return rangeDates.flatMap((workDate) => {
      const savedDay = edit.saved.get(workDate);
      if (!savedDay || savedDay.blockedReason) return [];
      return [{ workDate, slot: edit.deleteMode ? savedDay.slot : slot }];
    });
  }
  const rawEntries: RosterPickEntry[] = rangeDates.map((workDate) => ({ workDate, slot }));
  const { days: merged } = mergeRosterPlanDays(days, rawEntries);
  const mergedMap = new Map(merged.map((day) => [day.workDate, day.slot]));
  return rawEntries.filter((entry) => mergedMap.get(entry.workDate) === entry.slot);
}

export function RosterDatePicker({ today, initialDate = today, days, options, onPick, onPickMany, edit, disabled }: {
  today: string;
  initialDate?: string;
  days: RosterPlanDay[];
  options: RosterShiftOptions;
  onPick: (workDate: string, slot: RosterSlot | null) => void;
  onPickMany?: (entries: RosterPickEntry[]) => void;
  edit?: EditConfig;
  disabled?: boolean;
}) {
  const [createMonth, setCreateMonth] = useState(`${initialDate.slice(0, 7)}-01`);
  const month = edit?.month ?? createMonth;
  const deleteMode = edit?.deleteMode;
  const [selectedSlot, setSlot] = useState<RosterSlot>("shift1");
  const slot = options[selectedSlot].disabled ? "shift1" : selectedSlot;
  const byDate = useMemo(() => new Map(days.map((day) => [day.workDate, day.slot])), [days]);
  const atLimit = days.length >= MAX_ROSTER_PLAN_DAYS;
  const first = new Date(`${month}T00:00:00Z`);
  const weekOffset = (first.getUTCDay() + 6) % 7;
  const dayCount = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();

  const [quickRange, setQuickRange] = useState<{ month: string; from: number; to: number }>({
    month,
    from: 1,
    to: dayCount,
  });
  const [weekendRule, setWeekendRule] = useState<WeekendRule>("sat_sun");
  const [markOffDays, setMarkOffDays] = useState(true);
  const [limitNotice, setLimitNotice] = useState("");
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);

  const activeRange = quickRange.month === month
    ? {
        from: Math.max(1, Math.min(dayCount, quickRange.from)),
        to: Math.max(1, Math.min(dayCount, quickRange.to)),
      }
    : { from: 1, to: dayCount };
  const fromDay = Math.min(activeRange.from, activeRange.to);
  const toDay = Math.max(activeRange.from, activeRange.to);
  const monthPrefix = month.slice(0, 7);
  const todayInMonth = today.slice(0, 7) === monthPrefix;
  const todayDay = todayInMonth ? Number(today.slice(8, 10)) : 1;

  const selectedInMonthDays = useMemo(() => {
    const nums = days
      .filter((day) => day.workDate.startsWith(monthPrefix))
      .map((day) => Number(day.workDate.slice(8, 10)))
      .filter((num) => Number.isFinite(num));
    if (!nums.length) return null;
    return { from: Math.min(...nums), to: Math.max(...nums) };
  }, [days, monthPrefix]);

  function applyEntries(entries: RosterPickEntry[]) {
    if (!entries.length) return;
    if (!edit) {
      const { skippedByLimit } = mergeRosterPlanDays(days, entries);
      setLimitNotice(skippedByLimit > 0 ? `Maksimal ${MAX_ROSTER_PLAN_DAYS} tanggal per simpan. Sebagian tanggal tidak ditambahkan.` : "");
    }
    if (onPickMany) {
      onPickMany(entries);
    } else {
      for (const entry of entries) onPick(entry.workDate, entry.slot);
    }
  }

  const isDragging = dragState !== null;
  const latestApplyRef = useRef(applyEntries);
  useEffect(() => {
    latestApplyRef.current = applyEntries;
  });

  useEffect(() => {
    if (!isDragging) return;
    function handlePointerMove(event: globalThis.PointerEvent) {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const button = target instanceof Element ? target.closest<HTMLButtonElement>("button[data-date]") : null;
      if (!button || !gridRef.current?.contains(button) || button.disabled) return;
      const hovered = button.dataset.date;
      if (!hovered || !dragRef.current || hovered === dragRef.current.current) return;
      const next: DragState = {
        ...dragRef.current,
        current: hovered,
        active: dragRef.current.active || hovered !== dragRef.current.anchor,
      };
      dragRef.current = next;
      setDragState(next);
    }
    function handlePointerUp() {
      const finished = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (!finished?.active) return;
      suppressClickRef.current = true;
      window.setTimeout(() => { suppressClickRef.current = false; }, 0);
      latestApplyRef.current(buildRosterDragEntries({
        anchor: finished.anchor,
        current: finished.current,
        monthPrefix,
        slot,
        days,
        edit,
      }));
    }
    function handlePointerCancel() {
      dragRef.current = null;
      setDragState(null);
    }
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
    };
  }, [isDragging, monthPrefix, slot, days, edit]);

  const previewMap = new Map<string, RosterSlot>(
    dragState?.active
      ? buildRosterDragEntries({
          anchor: dragState.anchor,
          current: dragState.current,
          monthPrefix,
          slot,
          days,
          edit,
        }).flatMap((entry) => (entry.slot ? [[entry.workDate, entry.slot] as const] : []))
      : [],
  );

  function startPointerDrag(date: string, isDisabled: boolean, event: ReactPointerEvent<HTMLButtonElement>) {
    if (disabled || isDisabled || event.button !== 0) return;
    const initial: DragState = { anchor: date, current: date, active: false };
    dragRef.current = initial;
    setDragState(initial);
  }

  function moveMonth(offset: number) {
    const next = new Date(`${month}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + offset);
    const date = next.toISOString().slice(0, 10);
    setDragState(null);
    dragRef.current = null;
    if (edit) edit.onMonthChange(date);
    else setCreateMonth(date);
  }

  const fallbackWorkSlot: RosterSlot = options.shift1.disabled ? (options.shift2.disabled ? "shiftFull" : "shift2") : "shift1";
  const quickWorkSlot: RosterSlot = slot === "off" ? fallbackWorkSlot : slot;
  const quickPattern = resolveQuickPattern(weekendRule, markOffDays);
  const quickEntries = buildQuickPatternEntries({
    month,
    fromDay,
    toDay,
    pattern: quickPattern,
    workSlot: quickWorkSlot,
  });
  const quickWorkCount = quickEntries.filter((entry) => entry.slot === quickWorkSlot).length;
  const quickOffCount = quickEntries.filter((entry) => entry.slot === "off").length;
  const quickSkipCount = quickEntries.filter((entry) => entry.slot === null).length;

  function applyQuickFill() {
    applyEntries(quickEntries);
  }

  function clearAllDays() {
    if (!days.length) return;
    setLimitNotice("");
    applyEntries(days.map((day) => ({ workDate: day.workDate, slot: null })));
  }

  const slotCounts = useMemo(() => {
    const counts = new Map<RosterSlot, number>();
    for (const day of days) counts.set(day.slot, (counts.get(day.slot) ?? 0) + 1);
    return rosterSlots.flatMap((key) => {
      const count = counts.get(key) ?? 0;
      return count > 0 ? [{ key, count }] : [];
    });
  }, [days]);

  const dragFrom = dragState ? (dragState.anchor <= dragState.current ? dragState.anchor : dragState.current) : "";
  const dragTo = dragState ? (dragState.anchor <= dragState.current ? dragState.current : dragState.anchor) : "";
  const needsOutletHint = !edit && !options.shift1.hours && options.shiftFull.disabled;

  const calendarSection = (
    <div className="roster-picker-calendar">
      {!deleteMode && <div className="roster-plan-palette" role="group" aria-label="Pilihan shift atau libur">
        {rosterSlots.map((option) => (
          <button type="button" className="roster-plan-choice" key={option} data-slot={option} aria-pressed={slot === option} disabled={options[option].disabled} onClick={() => setSlot(option)}>
            <strong>{options[option].label}</strong>
            {options[option].hours && <small>{options[option].hours}</small>}
          </button>
        ))}
      </div>}
      <p className="roster-help">{deleteMode
        ? "Pilih atau seret tanggal yang akan dihapus. Klik lagi untuk membatalkan pilihan."
        : edit
          ? "Pilih shift atau libur, lalu klik atau seret tanggal yang sudah punya jadwal. Memilih jadwal awal membatalkan perubahan tanggal itu."
          : "Pilih shift atau libur, lalu klik atau seret rentang tanggal. Klik lagi jenis yang sama untuk membatalkan."}</p>
      <div className="roster-date-navigation">
        <button type="button" className="period-step" onClick={() => moveMonth(-1)} aria-label="Bulan sebelumnya">‹</button>
        <strong aria-live="polite">{monthLabel.format(first)}</strong>
        <button type="button" className="period-step" onClick={() => moveMonth(1)} aria-label="Bulan berikutnya">›</button>
      </div>
      <div className="roster-date-grid" ref={gridRef}>
        {weekdays.map((day) => <span className="roster-date-weekday" aria-hidden="true" key={day}>{day}</span>)}
        {Array.from({ length: weekOffset }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
        {Array.from({ length: dayCount }, (_, index) => {
          const date = shiftDate(month, index);
          const savedDay = edit?.saved.get(date);
          const draftSlot = byDate.get(date);
          const previewSlot = previewMap.get(date);
          const currentSlot = previewSlot ?? draftSlot ?? savedDay?.slot;
          const isDisabled = Boolean(edit && (!savedDay || savedDay.blockedReason)) || (!previewSlot && atLimit && !draftSlot);
          const label = formatDisplayDate(date);
          return <button key={date} type="button" data-date={date} data-slot={currentSlot}
            data-changed={edit && !deleteMode && (draftSlot || previewSlot) ? true : undefined}
            data-delete={deleteMode && (draftSlot || previewSlot) ? true : undefined}
            data-preview={previewSlot ? true : undefined}
            data-blocked={savedDay?.blockedReason ? true : undefined}
            aria-current={date === today ? "date" : undefined}
            aria-pressed={deleteMode && savedDay ? Boolean(draftSlot) : !edit && Boolean(draftSlot)}
            aria-label={[label, currentSlot && options[currentSlot].label, draftSlot && edit && (deleteMode ? "Dipilih untuk dihapus" : "Belum disimpan"), savedDay?.blockedReason].filter(Boolean).join(", ")}
            disabled={isDisabled}
            onPointerDown={(event) => startPointerDrag(date, isDisabled, event)}
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              setLimitNotice("");
              if (deleteMode) onPick(date, draftSlot ? null : savedDay?.slot ?? null);
              else if (edit) onPick(date, slot);
              else onPick(date, draftSlot === slot ? null : slot);
            }}>
            {index + 1}
            {currentSlot && <small aria-hidden="true">{slotMarks[currentSlot]}{(savedDay?.blockedReason || (deleteMode && (draftSlot || previewSlot))) && " ×"}</small>}
          </button>;
        })}
      </div>
      <div className="roster-date-status-row">
        <p className="roster-help" aria-live="polite">
          {dragState?.active
            ? `Menyeret ${formatDisplayDate(dragFrom)} – ${formatDisplayDate(dragTo)} (${previewMap.size} tanggal)`
            : `${days.length} tanggal ${deleteMode ? "dipilih untuk dihapus" : edit ? "diubah" : "dipilih"}${atLimit ? ` · Maksimal ${MAX_ROSTER_PLAN_DAYS} tanggal` : ""}`}
        </p>
        {!edit && days.length > 0 && (
          <button type="button" className="ghost-button roster-clear-days" onClick={clearAllDays}>
            Bersihkan
          </button>
        )}
      </div>
      {!edit && slotCounts.length > 0 && (
        <div className="roster-picker-summary-badges" aria-label="Ringkasan jumlah per shift">
          {slotCounts.map(({ key, count }) => (
            <span key={key} className="badge roster-slot-badge" data-slot={key}>
              {options[key].label} · {count}
            </span>
          ))}
        </div>
      )}
      {!edit && days.length > 0 && <ul className="roster-date-selection" aria-label="Tanggal terpilih">
        {days.map(({ workDate, slot: chosenSlot }) => <li key={workDate}>
          <button className="mini-button" type="button" data-slot={chosenSlot}
            onClick={() => {
              setLimitNotice("");
              onPick(workDate, null);
            }}
            aria-label={`Hapus ${formatDisplayDate(workDate)}, ${options[chosenSlot].label}`}>
            {formatDisplayDate(workDate)} · {options[chosenSlot].label} <UiIcon name="close" size={14} />
          </button>
        </li>)}
      </ul>}
    </div>
  );

  if (edit) {
    return (
      <fieldset className="roster-span roster-date-picker" disabled={disabled}>
        <legend>Jadwal tersimpan</legend>
        {calendarSection}
      </fieldset>
    );
  }

  return (
    <fieldset className="roster-span roster-date-picker roster-date-picker--create" disabled={disabled}>
      <legend>Tanggal kerja</legend>
      <div className="roster-picker-workspace">
        {calendarSection}
        <section className="roster-quick-fill" aria-label="Isi cepat jadwal">
          <div className="roster-quick-fill-head">
            <strong>Isi cepat</strong>
            <small>Atur rentang, shift, dan hari libur lalu terapkan ke kalender.</small>
          </div>

          {needsOutletHint && (
            <p className="roster-help roster-quick-hint">
              Pilih <strong>Outlet tugas</strong> di atas agar jam shift dan <strong>Shift Full</strong> aktif.
            </p>
          )}

          <div className="roster-quick-block">
            <span className="roster-quick-step-label">Rentang tanggal</span>
            <div className="roster-quick-range-bar">
              <div className="roster-quick-range-presets" role="group" aria-label="Preset rentang tanggal">
                <button
                  type="button"
                  className="roster-quick-pill"
                  aria-pressed={fromDay === 1 && toDay === dayCount}
                  onClick={() => setQuickRange({ month, from: 1, to: dayCount })}
                >
                  Sebulan penuh (1–{dayCount})
                </button>
                {todayInMonth && todayDay > 1 && todayDay <= dayCount && (
                  <button
                    type="button"
                    className="roster-quick-pill"
                    aria-pressed={fromDay === todayDay && toDay === dayCount}
                    onClick={() => setQuickRange({ month, from: todayDay, to: dayCount })}
                  >
                    Mulai hari ini ({todayDay}–{dayCount})
                  </button>
                )}
                {selectedInMonthDays
                  && !(selectedInMonthDays.from === 1 && selectedInMonthDays.to === dayCount)
                  && !(todayInMonth && selectedInMonthDays.from === todayDay && selectedInMonthDays.to === dayCount) && (
                  <button
                    type="button"
                    className="roster-quick-pill"
                    aria-pressed={fromDay === selectedInMonthDays.from && toDay === selectedInMonthDays.to}
                    onClick={() => setQuickRange({ month, from: selectedInMonthDays.from, to: selectedInMonthDays.to })}
                  >
                    Sesuai pilihan ({selectedInMonthDays.from}–{selectedInMonthDays.to})
                  </button>
                )}
              </div>
              <div className="roster-quick-inline-range">
                <span>Tgl</span>
                <select
                  aria-label="Dari tanggal"
                  value={fromDay}
                  onChange={(event) => {
                    const nextFrom = Number(event.target.value);
                    setQuickRange({ month, from: nextFrom, to: Math.max(nextFrom, toDay) });
                  }}
                >
                  {Array.from({ length: dayCount }, (_, index) => {
                    const day = index + 1;
                    return <option key={day} value={day}>{day}</option>;
                  })}
                </select>
                <span>s/d</span>
                <select
                  aria-label="Sampai tanggal"
                  value={toDay}
                  onChange={(event) => {
                    const nextTo = Number(event.target.value);
                    setQuickRange({ month, from: Math.min(fromDay, nextTo), to: nextTo });
                  }}
                >
                  {Array.from({ length: dayCount - fromDay + 1 }, (_, index) => {
                    const day = fromDay + index;
                    return <option key={day} value={day}>{day}</option>;
                  })}
                </select>
              </div>
            </div>
          </div>

          <div className="roster-quick-block">
            <span className="roster-quick-step-label">Shift masuk</span>
            <div className="roster-quick-shifts" role="group" aria-label="Pilih shift isi cepat">
              {shiftKeys.map((shiftOption: ShiftKey) => (
                <button
                  key={shiftOption}
                  type="button"
                  className="roster-quick-shift-chip"
                  data-slot={shiftOption}
                  aria-pressed={quickWorkSlot === shiftOption}
                  disabled={options[shiftOption].disabled}
                  onClick={() => setSlot(shiftOption)}
                >
                  <strong>{options[shiftOption].label}</strong>
                  {options[shiftOption].hours && <small>{options[shiftOption].hours}</small>}
                </button>
              ))}
            </div>
          </div>

          <div className="roster-quick-block">
            <span className="roster-quick-step-label">Hari libur</span>
            <div className="roster-quick-weekend" role="group" aria-label="Pilih hari libur mingguan">
              {weekendOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="roster-quick-pill"
                  aria-pressed={weekendRule === item.id}
                  onClick={() => setWeekendRule(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {weekendRule !== "none" && (
              <label className="roster-quick-checkbox">
                <input
                  type="checkbox"
                  checked={markOffDays}
                  onChange={(event) => setMarkOffDays(event.target.checked)}
                />
                <span>Catat akhir pekan sebagai <strong>Libur</strong> (nonaktifkan jika ingin dikosongkan)</span>
              </label>
            )}
          </div>

          <div className="roster-quick-footer">
            <p className="roster-quick-preview" aria-live="polite">
              <strong>{fromDay}–{toDay} {shortMonthLabel.format(first)}:</strong>{" "}
              {quickWorkCount} hari {options[quickWorkSlot].label}
              {quickOffCount > 0 && ` · ${quickOffCount} hari Libur`}
              {quickSkipCount > 0 && ` · ${quickSkipCount} hari dikosongkan`}
            </p>
            <button type="button" className="primary-button roster-quick-submit" onClick={applyQuickFill}>
              Terapkan ke kalender
            </button>
          </div>

          {limitNotice && <p className="roster-help roster-quick-notice" role="status">{limitNotice}</p>}
        </section>
      </div>
    </fieldset>
  );
}
