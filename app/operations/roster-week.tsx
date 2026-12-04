import { useId, useMemo, useRef, useState } from "react";
import { UiIcon } from "../ui-icon";
import { rosterSlots, slotMarks, type RosterSlot } from "./roster-plan";
import { shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, shiftDate } from "./time";

export type WeekAssignment = { id: string; employeeId: string; employeeName?: string; employeeStatus?: string; outletId: string; outletName?: string; workDate: string; shiftKey: ShiftKey; kind: "work" | "off"; start: string; end: string; reason: string };
export type WeekEmployee = { id: string; name: string; outlet_id: string; position: string };
type EmployeeWeek = { employee: WeekEmployee; active: boolean; assignments: Map<string, WeekAssignment[]> };
type Actions = {
  onAdd: (employee: WeekEmployee, date: string) => void;
  onEdit: (assignment: WeekAssignment) => void;
  onDelete: (assignment: WeekAssignment) => void;
  onBatch: (assignment: WeekAssignment, mode: "update" | "delete") => void;
};

const weekdays = [
  { short: "Sen", long: "Senin" },
  { short: "Sel", long: "Selasa" },
  { short: "Rab", long: "Rabu" },
  { short: "Kam", long: "Kamis" },
  { short: "Jum", long: "Jumat" },
  { short: "Sab", long: "Sabtu" },
  { short: "Min", long: "Minggu" },
];
const slotLabels: Record<RosterSlot, string> = { ...shiftLabels, off: "Libur" };
const shortMonth = new Intl.DateTimeFormat("id-ID", { month: "short", timeZone: "UTC" });

function slotOf(assignment: WeekAssignment): RosterSlot {
  return assignment.kind === "off" ? "off" : assignment.shiftKey;
}

export function rosterWeekStart(date: string) {
  return shiftDate(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export function RosterWeek({ start, today, employees, assignments, outletId, employeeId, outletName, shiftName, disabled, ...actions }: Actions & {
  start: string;
  today: string;
  employees: WeekEmployee[];
  assignments: WeekAssignment[];
  outletId: string;
  employeeId: string;
  outletName: (id: string) => string | undefined;
  shiftName: (assignment: WeekAssignment) => string;
  disabled: boolean;
}) {
  const menuGroup = useId();
  const [selected, setSelected] = useState<{ employeeId: string; date: string }>();
  const days = useMemo(() => weekdays.map((label, index) => {
    const date = shiftDate(start, index);
    const instant = new Date(`${date}T00:00:00Z`);
    return { ...label, date, number: Number(date.slice(-2)), month: shortMonth.format(instant), full: formatDisplayDate(date) };
  }), [start]);
  const people = useMemo(() => {
    const byId = new Map<string, EmployeeWeek>();
    for (const employee of employees) byId.set(employee.id, { employee, active: true, assignments: new Map() });
    for (const assignment of assignments) {
      if (outletId && assignment.outletId !== outletId) continue;
      let person = byId.get(assignment.employeeId);
      if (!person) {
        person = { employee: { id: assignment.employeeId, name: assignment.employeeName ?? assignment.employeeId, outlet_id: "", position: "" }, active: false, assignments: new Map() };
        byId.set(assignment.employeeId, person);
      }
      const dayAssignments = person.assignments.get(assignment.workDate) ?? [];
      dayAssignments.push(assignment);
      person.assignments.set(assignment.workDate, dayAssignments);
    }
    return [...byId.values()].filter((person) =>
      (!employeeId || person.employee.id === employeeId) &&
      (!outletId || person.employee.outlet_id === outletId || person.assignments.size > 0)
    ).sort((a, b) => a.employee.name.localeCompare(b.employee.name, "id"));
  }, [employees, assignments, employeeId, outletId]);

  if (!people.length) return <p className="empty-state">Tidak ada karyawan atau jadwal yang sesuai dengan filter ini.</p>;
  return <section className="roster-week" aria-label="Jadwal mingguan per karyawan">
    <div className="roster-week-table-header" aria-hidden="true">
      <span>Karyawan</span>
      {days.map((day) => <span key={day.date} data-today={day.date === today || undefined}>
        <strong>{day.long}</strong><small>{day.number} {day.month}</small>
      </span>)}
    </div>
    <ul className="roster-week-list">
      {people.map((person, index) => <RosterWeekCard key={person.employee.id} person={person} days={days} today={today} outletName={outletName}
        avatarTone={index % 4} shiftName={shiftName} selectedDate={selected?.employeeId === person.employee.id ? selected.date : undefined}
        onSelect={(date) => setSelected((current) => current?.employeeId === person.employee.id && current.date === date ? undefined : { employeeId: person.employee.id, date })}
        menuGroup={menuGroup} disabled={disabled} {...actions} />)}
    </ul>
    <footer className="roster-week-footer">
      <strong>{people.length} karyawan</strong>
      <ul className="roster-week-legend" aria-label="Keterangan jadwal">
        {rosterSlots.map((slot) => <li key={slot}><span className="badge roster-slot-badge" data-slot={slot}>{slotMarks[slot]}</span>{slotLabels[slot]}</li>)}
        <li><span className="roster-week-empty-mark">–</span>Belum dijadwalkan</li>
      </ul>
    </footer>
  </section>;
}

function RosterWeekCard({ person, days, today, selectedDate, onSelect, menuGroup, avatarTone, outletName, shiftName, disabled, onAdd, onEdit, onDelete, onBatch }: Actions & {
  person: EmployeeWeek;
  days: { short: string; long: string; date: string; number: number; month: string; full: string }[];
  today: string;
  selectedDate?: string;
  onSelect: (date: string) => void;
  menuGroup: string;
  avatarTone: number;
  outletName: (id: string) => string | undefined;
  shiftName: (assignment: WeekAssignment) => string;
  disabled: boolean;
}) {
  const detailId = useId();
  const menu = useRef<HTMLDetailsElement>(null);
  const [batchOutletId, setBatchOutletId] = useState("");
  const { employee, active, assignments } = person;
  const selectedAssignments = selectedDate ? assignments.get(selectedDate) ?? [] : [];
  const assignmentOutlets = new Map<string, WeekAssignment>();
  for (const dayAssignments of assignments.values()) {
    for (const item of dayAssignments) if (!assignmentOutlets.has(item.outletId)) assignmentOutlets.set(item.outletId, item);
  }
  const batchTarget = assignmentOutlets.size === 1 ? assignmentOutlets.values().next().value : assignmentOutlets.get(batchOutletId);
  const selectedBatchTarget = selectedAssignments.find((item) => item.outletId === batchTarget?.outletId);
  const batchAnchor = selectedBatchTarget ?? batchTarget;
  const addDate = selectedDate ?? (days.some((day) => day.date === today) ? today : days[0].date);
  const homeOutlet = outletName(employee.outlet_id);
  const assignmentOutlet = (item: WeekAssignment) => item.outletName ?? outletName(item.outletId) ?? item.outletId;
  const initials = employee.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const closeMenu = () => {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus({ preventScroll: true });
  };
  return <li className="roster-week-card">
    <div className="roster-week-person">
      <span className="roster-week-avatar" data-tone={avatarTone}>{initials || "?"}</span>
      <span className="roster-week-person-copy">
        <h4>{employee.name}</h4>
        {(employee.position || homeOutlet) && <span>{[employee.position, homeOutlet].filter(Boolean).join(" · ")}</span>}
      </span>
    </div>
    <div className="roster-week-days" role="group" aria-label={`Tujuh hari jadwal ${employee.name}`}>
      {days.map((day) => {
        const items = assignments.get(day.date) ?? [];
        const labels = items.map((item) => [shiftName(item), item.kind === "work" && `${item.start}–${item.end}`, assignmentOutlet(item)].filter(Boolean).join(", "));
        return <button className="roster-week-day" type="button" key={day.date} data-date={day.date}
          data-slot={items.length === 1 ? slotOf(items[0]) : undefined}
          aria-expanded={selectedDate === day.date} aria-controls={selectedDate === day.date ? detailId : undefined}
          aria-current={day.date === today ? "date" : undefined}
          aria-label={[day.full, ...labels, !items.length && "Belum dijadwalkan"].filter(Boolean).join(", ")}
          onClick={() => items.length || !active || disabled ? onSelect(day.date) : onAdd(employee, day.date)}>
          <time dateTime={day.date}><span>{day.short}</span>{" "}<span>{day.number}</span></time>
          <span className="roster-week-day-stack" aria-hidden="true">
            {items.length ? items.map((item) => {
              const slot = slotOf(item);
              const crossOutlet = employee.outlet_id && item.outletId !== employee.outlet_id;
              return <span className="roster-week-day-status" data-slot={slot} key={item.id}>
                <strong className="roster-week-short">{slotMarks[slot]}</strong>
                <strong className="roster-week-full">{shiftName(item)}</strong>
                {item.kind === "work" && <small className="roster-week-full">{item.start}–{item.end}</small>}
                {crossOutlet && <small className="roster-week-full">{assignmentOutlet(item)}</small>}
              </span>;
            }) : <span className="roster-week-day-status roster-week-day-empty"><strong className="roster-week-short">–</strong><span className="roster-week-full">Belum dijadwalkan</span></span>}
          </span>
        </button>;
      })}
    </div>
    {selectedDate && <section id={detailId} className="roster-week-detail" aria-label={`Detail ${formatDisplayDate(selectedDate)}`}>
      <div className="roster-week-detail-heading">
        <time dateTime={selectedDate}>{formatDisplayDate(selectedDate)}</time>
        {!selectedAssignments.length && <span>Belum dijadwalkan</span>}
      </div>
      {selectedAssignments.map((item) => <div className="roster-week-detail-assignment" key={item.id}>
        <div>
          <span className="badge roster-slot-badge" data-slot={slotOf(item)}>{shiftName(item)}</span>
          <p>{assignmentOutlet(item)}{item.kind === "work" && ` · ${item.start}–${item.end}`}</p>
          {item.reason && <p>{item.reason}</p>}
        </div>
        <div className="roster-actions">
          <button className="ghost-button" type="button" disabled={disabled || !active} onClick={() => onEdit(item)}>Ubah</button>
          <button className="ghost-button" type="button" disabled={disabled || !active} onClick={() => onBatch(item, "update")}>Ubah beberapa</button>
          <button className="ghost-button roster-delete-action" type="button" disabled={disabled} onClick={() => onDelete(item)}>Hapus</button>
          <button className="ghost-button roster-delete-action" type="button" disabled={disabled} onClick={() => onBatch(item, "delete")}>Hapus beberapa</button>
        </div>
      </div>)}
      {!selectedAssignments.length && active && <div className="roster-actions"><button className="primary-button" type="button" disabled={disabled} onClick={() => onAdd(employee, selectedDate)}>Tambah jadwal</button></div>}
    </section>}
    <details ref={menu} className="roster-week-menu" name={menuGroup}>
      <summary aria-label={`Aksi jadwal ${employee.name}`}>Aksi jadwal <UiIcon name="chevron-down" size={16} /></summary>
      {assignmentOutlets.size > 1 && <label>Outlet untuk ubah atau hapus<select value={batchOutletId} onChange={(event) => setBatchOutletId(event.target.value)}>
        <option value="">Pilih outlet tugas</option>
        {[...assignmentOutlets].map(([id, item]) => <option key={id} value={id}>{assignmentOutlet(item)}</option>)}
      </select></label>}
      <div className="roster-actions">
        <button className="secondary-button" type="button" disabled={disabled || !active} onClick={() => { closeMenu(); onAdd(employee, addDate); }}>Tambah jadwal</button>
        <button className="ghost-button" type="button" disabled={disabled || !active || !batchAnchor} onClick={() => { if (batchAnchor) { closeMenu(); onBatch(batchAnchor, "update"); } }}>Ubah beberapa tanggal</button>
        <button className="ghost-button roster-delete-action" type="button" disabled={disabled || !batchAnchor} onClick={() => { if (batchAnchor) { closeMenu(); onBatch(batchAnchor, "delete"); } }}>Hapus beberapa tanggal</button>
      </div>
    </details>
  </li>;
}
