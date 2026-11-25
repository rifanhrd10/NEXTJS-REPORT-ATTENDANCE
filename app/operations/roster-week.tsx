import { useId, useMemo, useRef, useState } from "react";
import { UiIcon } from "../ui-icon";
import type { RosterSlot } from "./roster-plan";
import { formatDisplayDate, shiftDate } from "./time";

export type WeekAssignment = { id: string; employeeId: string; employeeName?: string; employeeStatus?: string; outletId: string; outletName?: string; workDate: string; shiftKey: "shift1" | "shift2"; kind: "work" | "off"; start: string; end: string; reason: string };
export type WeekEmployee = { id: string; name: string; outlet_id: string; position: string };
type EmployeeWeek = { employee: WeekEmployee; active: boolean; assignments: Map<string, WeekAssignment> };
type Actions = {
  onAdd: (employee: WeekEmployee, date: string) => void;
  onEdit: (assignment: WeekAssignment) => void;
  onDelete: (assignment: WeekAssignment) => void;
  onBatch: (assignment: WeekAssignment, mode: "update" | "delete") => void;
};

const weekdays = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const slotLabels: Record<RosterSlot, string> = { shift1: "Shift 1", shift2: "Shift 2", off: "Libur" };
const slotMarks: Record<RosterSlot, string> = { shift1: "1", shift2: "2", off: "L" };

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
    return { label, date, number: Number(date.slice(-2)), full: formatDisplayDate(date) };
  }), [start]);
  const people = useMemo(() => {
    const byId = new Map<string, EmployeeWeek>();
    for (const employee of employees) byId.set(employee.id, { employee, active: true, assignments: new Map() });
    for (const assignment of assignments) {
      let person = byId.get(assignment.employeeId);
      if (!person) {
        person = { employee: { id: assignment.employeeId, name: assignment.employeeName ?? assignment.employeeId, outlet_id: "", position: "" }, active: false, assignments: new Map() };
        byId.set(assignment.employeeId, person);
      }
      person.assignments.set(assignment.workDate, assignment);
    }
    return [...byId.values()].filter((person) =>
      (!employeeId || person.employee.id === employeeId) && (!outletId || person.employee.outlet_id === outletId ||
        [...person.assignments.values()].some((item) => item.outletId === outletId))
    ).sort((a, b) => a.employee.name.localeCompare(b.employee.name, "id"));
  }, [employees, assignments, employeeId, outletId]);

  if (!people.length) return <p className="empty-state">Tidak ada karyawan atau jadwal yang sesuai dengan filter ini.</p>;
  return <section className="roster-week" aria-label="Jadwal mingguan per karyawan">
    <ul className="roster-week-legend" aria-label="Keterangan jadwal">
      {(["shift1", "shift2", "off"] as const).map((slot) => <li key={slot}><span className="badge roster-slot-badge" data-slot={slot}>{slotMarks[slot]}</span>{slotLabels[slot]}</li>)}
      <li><span className="roster-week-empty-mark">–</span>Belum dijadwalkan</li>
    </ul>
    <ul className="roster-week-list">
      {people.map((person) => <RosterWeekCard key={person.employee.id} person={person} days={days} today={today} outletName={outletName}
        shiftName={shiftName} selectedDate={selected?.employeeId === person.employee.id ? selected.date : undefined}
        onSelect={(date) => setSelected((current) => current?.employeeId === person.employee.id && current.date === date ? undefined : { employeeId: person.employee.id, date })}
        menuGroup={menuGroup} disabled={disabled} {...actions} />)}
    </ul>
  </section>;
}

function RosterWeekCard({ person, days, today, selectedDate, onSelect, menuGroup, outletName, shiftName, disabled, onAdd, onEdit, onDelete, onBatch }: Actions & {
  person: EmployeeWeek;
  days: { label: string; date: string; number: number; full: string }[];
  today: string;
  selectedDate?: string;
  onSelect: (date: string) => void;
  menuGroup: string;
  outletName: (id: string) => string | undefined;
  shiftName: (assignment: WeekAssignment) => string;
  disabled: boolean;
}) {
  const detailId = useId();
  const menu = useRef<HTMLDetailsElement>(null);
  const [batchOutletId, setBatchOutletId] = useState("");
  const { employee, active, assignments } = person;
  const selectedAssignment = selectedDate ? assignments.get(selectedDate) : undefined;
  const assignmentOutlets = new Map<string, WeekAssignment>();
  for (const item of assignments.values()) if (!assignmentOutlets.has(item.outletId)) assignmentOutlets.set(item.outletId, item);
  const batchTarget = assignmentOutlets.size === 1 ? assignmentOutlets.values().next().value : assignmentOutlets.get(batchOutletId);
  const batchAnchor = selectedAssignment?.outletId === batchTarget?.outletId ? selectedAssignment : batchTarget;
  const addDate = selectedDate ?? (days.some((day) => day.date === today) ? today : days[0].date);
  const homeOutlet = outletName(employee.outlet_id);
  const assignmentOutlet = (item: WeekAssignment) => item.outletName ?? outletName(item.outletId) ?? item.outletId;
  const closeMenu = () => {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus({ preventScroll: true });
  };
  return <li className="roster-card roster-week-card">
    <div className="roster-week-person">
      <h4>{employee.name}</h4>
      {(employee.position || homeOutlet) && <span>{[employee.position, homeOutlet].filter(Boolean).join(" · ")}</span>}
    </div>
    <div className="roster-week-days" role="group" aria-label={`Tujuh hari jadwal ${employee.name}`}>
      {days.map((day) => {
        const item = assignments.get(day.date);
        const slot = item && slotOf(item);
        const label = item ? shiftName(item) : "Belum dijadwalkan";
        const crossOutlet = item && employee.outlet_id && item.outletId !== employee.outlet_id;
        return <button className="roster-week-day" type="button" key={day.date} data-date={day.date} data-slot={slot}
          aria-expanded={selectedDate === day.date} aria-controls={selectedDate === day.date ? detailId : undefined}
          aria-current={day.date === today ? "date" : undefined}
          aria-label={[day.full, label, item?.kind === "work" && `${item.start}–${item.end}`, item && assignmentOutlet(item)].filter(Boolean).join(", ")}
          onClick={() => onSelect(day.date)}>
          <time dateTime={day.date}><span>{day.label}</span>{" "}<span>{day.number}</span></time>
          <span className="roster-week-day-status" aria-hidden="true">
            <strong className="roster-week-short">{slot ? slotMarks[slot] : "–"}</strong>
            <strong className="roster-week-full">{label}</strong>
            {item?.kind === "work" && <small className="roster-week-full">{item.start}–{item.end}</small>}
            {crossOutlet && <small className="roster-week-full">{assignmentOutlet(item)}</small>}
          </span>
        </button>;
      })}
    </div>
    {selectedDate && <section id={detailId} className="roster-week-detail" aria-label={`Detail ${formatDisplayDate(selectedDate)}`}>
      <div className="roster-week-detail-heading">
        <time dateTime={selectedDate}>{formatDisplayDate(selectedDate)}</time>
        {selectedAssignment ? <span className="badge roster-slot-badge" data-slot={slotOf(selectedAssignment)}>{shiftName(selectedAssignment)}</span> : <span>Belum dijadwalkan</span>}
      </div>
      {selectedAssignment ? <>
        <p>{assignmentOutlet(selectedAssignment)}{selectedAssignment.kind === "work" && ` · ${selectedAssignment.start}–${selectedAssignment.end}`}</p>
        {selectedAssignment.reason && <p>{selectedAssignment.reason}</p>}
        <div className="roster-actions">
          <button className="ghost-button" type="button" disabled={disabled || !active} onClick={() => onEdit(selectedAssignment)}>Ubah tanggal ini</button>
          <button className="ghost-button roster-delete-action" type="button" disabled={disabled} onClick={() => onDelete(selectedAssignment)}>Hapus tanggal ini</button>
        </div>
      </> : active && <div className="roster-actions"><button className="ghost-button" type="button" disabled={disabled} onClick={() => onAdd(employee, selectedDate)}>Buka form tambah jadwal</button></div>}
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
