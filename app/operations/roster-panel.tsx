"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { UiIcon } from "../ui-icon";
import { RosterBatchEditor } from "./roster-batch-editor";
import { RosterDatePicker, type RosterShiftOptions } from "./roster-date-picker";
import { RosterEmployeeMultiSelect } from "./roster-employee-picker";
import { ROSTER_HISTORY_VERBS, RosterAuditTime, RosterHistoryPanel, type RosterHistoryRow } from "./roster-history";
import { MAX_ROSTER_COPY_ROWS, MAX_ROSTER_CREATE_ROWS, mergeRosterPlanDays, rosterSlots, type RosterCopyDay, type RosterDayUpdate, type RosterPickEntry, type RosterPlanDay, type RosterSlot, type SavedRosterDay } from "./roster-plan";
import { RosterWeek, rosterWeekStart, type WeekAssignment as Assignment, type WeekEmployee as Employee } from "./roster-week";
import { fullShiftHours, shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, formatDisplayDateRange, shiftDate } from "./time";
import "./roster-panel.css";

type Outlet = { id:string;name:string;timezone:string;shift_1_name:string;shift_1_start:string;shift_1_end:string;shift_2_name:string;shift_2_start:string;shift_2_end:string };
type AdminData = { assignments:Assignment[];history:RosterHistoryRow[];options:{employees:Employee[];outlets:Outlet[]} };
type RosterChange = {id:string;workDate:string;action:string;reason:string;createdAt:string};
type EmployeeData = { assignments:Assignment[];changes:RosterChange[] };

const today = new Date().toISOString().slice(0,10);
function plusDays(value:string,days:number){const date=new Date(`${value}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);}
async function responseJson(response:Response){const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof body.error==="string"?body.error:"Permintaan gagal.");return body;}
async function adminPost(payload:Record<string,unknown>){return responseJson(await fetch("/api/operations/roster",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}));}
async function loadSavedDays(from: string, to: string, employeeId: string, outletId: string, signal: AbortSignal): Promise<SavedRosterDay[]> {
  const params = new URLSearchParams({ from, to, employeeId, outletId });
  return (await responseJson(await fetch(`/api/operations/roster?${params}`, { signal, credentials: "same-origin" }))).days;
}
async function mobileFetch(url:string){const request=()=>fetch(url,{credentials:"include"});let response=await request();if(response.status===401){const refreshed=await fetch("/api/v1/mobile/auth/refresh",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});if(refreshed.ok)response=await request();}return responseJson(response);}


type AdminSection = "schedule" | "history";

function emptyAssignment() {
  return { employeeId: "", outletId: "", shiftKey: "shift1" as ShiftKey, kind: "work" as Assignment["kind"] };
}

function rosterHours(outlet: Outlet | undefined, shift: ShiftKey) {
  if (!outlet) return undefined;
  if (shift === "shiftFull") return fullShiftHours(outlet.shift_1_start, outlet.shift_1_end, outlet.shift_2_start, outlet.shift_2_end);
  return shift === "shift1"
    ? { start: outlet.shift_1_start, end: outlet.shift_1_end }
    : { start: outlet.shift_2_start, end: outlet.shift_2_end };
}

function shiftOptions(outlet?: Outlet): RosterShiftOptions {
  const full = rosterHours(outlet, "shiftFull");
  return {
    shift1: { label: outlet?.shift_1_name || "Shift 1", hours: outlet && `${outlet.shift_1_start}–${outlet.shift_1_end}` },
    shift2: { label: outlet?.shift_2_name || "Shift 2", hours: outlet && `${outlet.shift_2_start}–${outlet.shift_2_end}` },
    shiftFull: { label: shiftLabels.shiftFull, hours: full && `${full.start}–${full.end}`, disabled: !full },
    off: { label: "Libur" },
  };
}

function RosterCopyReview({ weekStart, weekEnd, outletId, employee, outlets, onSave, onCancel }: {
  weekStart: string;
  weekEnd: string;
  outletId: string;
  employee?: [string, string];
  outlets: Outlet[];
  onSave: (count: number) => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosenOutlet, setChosenOutlet] = useState(outletId || (!employee && outlets.length === 1 ? outlets[0].id : ""));
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; days: RosterCopyDay[]; error?: string }>();
  const [changes, setChanges] = useState<Record<string, RosterSlot | "">>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const optionsByOutlet = useMemo(() => new Map(outlets.map((outlet) => [outlet.id, shiftOptions(outlet)])), [outlets]);
  const params = new URLSearchParams({ copyWeek: weekStart });
  if (chosenOutlet) params.set("outletId", chosenOutlet);
  if (employee) params.set("employeeId", employee[0]);
  const query = chosenOutlet || employee ? params.toString() : "";
  const key = `${query}:${revision}`;
  const result = loaded?.key === key ? loaded : undefined;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => {
    if (!query) return;
    const abort = new AbortController();
    fetch(`/api/operations/roster?${query}`, { credentials: "same-origin", signal: abort.signal })
      .then(responseJson).then(({ days }: { days: RosterCopyDay[] }) => {
        if (!abort.signal.aborted) setLoaded({ key, days });
      }).catch((error: unknown) => {
        if (!abort.signal.aborted) setLoaded({ key, days: [], error: error instanceof Error ? error.message : "Draf jadwal gagal dimuat." });
      });
    return () => abort.abort();
  }, [query, key]);

  const items = result?.days.map((day) => ({
    day,
    slot: changes[day.id] ?? day.slot,
    options: optionsByOutlet.get(day.outletId) ?? shiftOptions(),
  })) ?? [];
  const selected = items.filter(({ day, slot }) => !day.blockedReason && slot !== "");
  const invalidSlot = selected.some(({ day, slot, options }) => slot && (options[slot].disabled || (day.hasAbsence && slot !== "off")));
  const canSave = selected.length > 0 && selected.length <= MAX_ROSTER_COPY_ROWS && !invalidSlot;

  function reloadDraft() {
    setChanges({});
    setSaveError("");
    setRevision((value) => value + 1);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !canSave) return;
    setSaving(true);
    setSaveError("");
    try {
      const { created } = await adminPost({
        action: "assignment.copy-week", weekStart, outletId: chosenOutlet, employeeId: employee?.[0],
        selection: selected.map(({ day: { id, version }, slot }) => ({ id, version, slot })),
      });
      onSave(created);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Salinan jadwal gagal disimpan.");
    } finally {
      setSaving(false);
    }
  }

  return <form className="roster-card roster-copy-form" aria-labelledby={titleId} onSubmit={save}>
    <h3 id={titleId} ref={heading} tabIndex={-1}>Salin jadwal minggu lalu</h3>
    <p>Minggu sumber: {formatDisplayDateRange(shiftDate(weekStart, -7), shiftDate(weekStart, -1))} · Minggu tujuan: {formatDisplayDateRange(weekStart, weekEnd)}</p>
    {employee && <p>Karyawan: {employee[1]}</p>}
    {!outletId && !employee && outlets.length > 1 && <label>Outlet jadwal yang disalin
      <select value={chosenOutlet} disabled={saving} onChange={(event) => {
        setChosenOutlet(event.target.value);
        reloadDraft();
      }}>
        <option value="">Pilih outlet</option>
        {outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
      </select>
    </label>}
    {!query && !outlets.length && <p>Tidak ada outlet aktif dalam cakupan.</p>}
    {query && !result && <p role="status">Memuat draf jadwal…</p>}
    {result && !result.error && (items.length ? <>
      <p>Periksa shift atau libur untuk setiap tanggal tujuan. Pilih “Lewati tanggal” untuk tidak menyalinnya. Jadwal yang sudah ada tidak akan diganti.</p>
      <ul className="roster-copy-list" aria-label="Draf jadwal tujuan">
        {items.map(({ day, slot, options }) => <li key={day.id}>
          <div>
            <strong>{day.employeeName}</strong>
            <span>{formatDisplayDate(day.workDate)} · {day.outletName}</span>
            <span>Minggu lalu: {options[day.slot].label}</span>
          </div>
          {day.blockedReason ? <span>{day.blockedReason} · Dilewati</span> : <label>Shift atau libur
            <select value={slot} disabled={saving} aria-label={`Shift atau libur: ${day.employeeName}, ${formatDisplayDate(day.workDate)}`}
              onChange={(event) => setChanges((current) => ({ ...current, [day.id]: event.target.value as RosterSlot | "" }))}>
              <option value="">Lewati tanggal</option>
              {rosterSlots.map((key) => <option key={key} value={key} disabled={options[key].disabled || (day.hasAbsence && key !== "off")}>
                {options[key].label}{options[key].hours && ` · ${options[key].hours}`}
              </option>)}
            </select>
            {day.hasAbsence ? <span>Ketidakhadiran disetujui; pilih libur atau lewati tanggal.</span>
              : slot && options[slot].disabled && <span>Shift tidak tersedia; pilih pengganti atau lewati tanggal.</span>}
          </label>}
        </li>)}
      </ul>
      <p role="status">{selected.length} jadwal dipilih{selected.length > MAX_ROSTER_COPY_ROWS && ` · Maksimal ${MAX_ROSTER_COPY_ROWS} jadwal per penyimpanan. Lewati beberapa tanggal atau gunakan filter karyawan.`}</p>
    </> : <p className="empty-state">Tidak ada jadwal minggu lalu dalam cakupan ini.</p>)}
    {(result?.error || saveError) && <p className="form-error" role="alert">{result?.error || saveError}</p>}
    <div className="roster-actions">
      <button className="primary-button" type="submit" disabled={saving || !canSave}>{saving ? "Menyimpan…" : "Simpan salinan"}</button>
      {(result?.error || saveError) && <button className="secondary-button" type="button" disabled={saving} onClick={reloadDraft}>Muat ulang draf</button>}
      <button className="ghost-button" type="button" disabled={saving} onClick={onCancel}>Batal</button>
    </div>
  </form>;
}

export function RosterAdminPanel({ today }: { today: string }) {
  const currentWeek = rosterWeekStart(today);
  const [weekStart, setWeekStart] = useState(currentWeek);
  const weekEnd = shiftDate(weekStart, 6);
  const [historyFrom, setHistoryFrom] = useState(today);
  const [historyTo, setHistoryTo] = useState(plusDays(today, 13));
  const historyRangeValid = Boolean(historyFrom && historyTo && historyFrom <= historyTo);
  const [outletFilter, setOutletFilter] = useState("");
  const [selectedEmployeeId, setEmployeeFilter] = useState("");
  const filterId = useId();
  const [showFilters, setShowFilters] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; data: AdminData } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [saving,setSaving]=useState(false);
  const [section,setSection]=useState<AdminSection>("schedule");const [assignmentFormOpen,setAssignmentFormOpen]=useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [assignmentForm,setAssignmentForm]=useState(emptyAssignment);
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [createAnchor, setCreateAnchor] = useState(today);
  const [assignmentDays,setAssignmentDays]=useState<RosterPlanDay[]>([]);
  const [editingWorkDate,setEditingWorkDate]=useState("");
  const [editingAssignment,setEditingAssignment]=useState<Assignment|null>(null);
  const [batchAssignment, setBatchAssignment] = useState<{ target: Assignment; mode: "update" | "delete" } | null>(null);
  const [assignmentError,setAssignmentError]=useState("");
  const [assignmentMessage,setAssignmentMessage]=useState("");
  const assignmentFormRef=useRef<HTMLFormElement>(null);
  const latestLoad = useRef(0);
  const params = new URLSearchParams({
    from: section === "history" ? historyFrom : weekStart,
    to: section === "history" ? historyTo : weekEnd,
  });
  if (outletFilter && section !== "schedule") params.set("outletId", outletFilter);
  const query = params.toString();
  const data = loaded?.key === query ? loaded.data : null;
  const rangeValid = section !== "history" || historyRangeValid;
  const [loadKey, setLoadKey] = useState({ query, refresh, rangeValid });
  if (loadKey.query !== query || loadKey.refresh !== refresh || loadKey.rangeValid !== rangeValid) {
    setLoadKey({ query, refresh, rangeValid });
    setLoading(rangeValid);
    setError(rangeValid ? "" : "Pilih rentang tanggal riwayat yang valid.");
  }
  useEffect(() => {
    const loads = latestLoad;
    const request = ++loads.current;
    if (rangeValid) {
      async function load() {
        try {
          const payload: AdminData = await responseJson(await fetch(`/api/operations/roster?${query}`, { credentials: "same-origin" }));
          if (request === latestLoad.current) {
            setLoaded({ key: query, data: payload });
            setOutletFilter((id) => id && !payload.options.outlets.some((outlet) => outlet.id === id) ? "" : id);
          }
        } catch (failure) {
          if (request === latestLoad.current) setError(failure instanceof Error ? failure.message : "Data roster gagal dimuat.");
        } finally {
          if (request === latestLoad.current) setLoading(false);
        }
      }
      void load();
    }
    return () => { ++loads.current; };
  }, [query, refresh, rangeValid]);
  useEffect(()=>{if(!assignmentFormOpen)return;const frame=requestAnimationFrame(()=>{assignmentFormRef.current?.scrollIntoView({behavior:"smooth",block:"start"});assignmentFormRef.current?.querySelector<HTMLElement>("select, input")?.focus({preventScroll:true});});return()=>cancelAnimationFrame(frame);},[assignmentFormOpen,editingAssignment?.id]);
  const master = loaded?.data.options;
  const outlets = master?.outlets ?? [];
  const employees = master?.employees ?? [];
  const outletsById = useMemo(() => new Map(master?.outlets.map((item) => [item.id, item])), [master]);
  const employeeChoices = useMemo(() => {
    const options = new Map(master?.employees.map((employee) => [employee.id, employee.name]));
    for (const item of loaded?.data.assignments ?? []) {
      if (item.employeeStatus === "Aktif" && item.employeeName && !options.has(item.employeeId)) options.set(item.employeeId, item.employeeName);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1], "id"));
  }, [loaded, master]);
  const selectedEmployee = employeeChoices.find(([id]) => id === selectedEmployeeId);
  const employeeFilter = selectedEmployee?.[0] ?? "";
  const selectedOutlet=outlets.find((item)=>item.id===assignmentForm.outletId);
  const shiftHours = editingAssignment && editingAssignment.outletId === assignmentForm.outletId && editingAssignment.shiftKey === assignmentForm.shiftKey && editingAssignment.kind === assignmentForm.kind
    ? editingAssignment
    : rosterHours(selectedOutlet, assignmentForm.shiftKey);
  const outletNamesById = useMemo(
    () => new Map(outlets.map((item) => [item.id, item.name])),
    [outlets],
  );
  const totalPlannedRows = selectedEmployeeIds.length * assignmentDays.length;
  const overCreateLimit = totalPlannedRows > MAX_ROSTER_CREATE_ROWS;
  const canSaveAssignment = editingAssignment
    ? Boolean(editingWorkDate && (assignmentForm.kind === "off" || shiftHours))
    : selectedEmployeeIds.length > 0 && Boolean(assignmentForm.outletId) && assignmentDays.length > 0 && !overCreateLimit
      && (!assignmentDays.some(({slot}) => slot === "shiftFull") || Boolean(rosterHours(selectedOutlet, "shiftFull")));
  function resetAssignment() {
    setAssignmentForm(emptyAssignment());
    setSelectedEmployeeIds([]);
    setAssignmentDays([]);
    setEditingWorkDate("");
    setEditingAssignment(null);
    setAssignmentError("");
    setAssignmentFormOpen(false);
  }
  async function submit(payload:Record<string,unknown>){setSaving(true);setError("");try{await adminPost(payload);setRefresh((version) => version + 1);}catch(reason){setError(reason instanceof Error?reason.message:"Perubahan gagal disimpan.");}finally{setSaving(false);}}
  async function saveAssignment(event: FormEvent) {
    event.preventDefault();
    if (saving || !canSaveAssignment) return;
    setSaving(true);
    setAssignmentError("");
    setAssignmentMessage("");
    try {
      if (editingAssignment) {
        await adminPost({action:"assignment.save", ...assignmentForm, id:editingAssignment.id, workDate:editingWorkDate});
        setAssignmentMessage("Jadwal diperbarui.");
      } else {
        const { outletId } = assignmentForm;
        const result = await adminPost({
          action: "assignment.create-many",
          employeeIds: selectedEmployeeIds,
          outletId,
          days: assignmentDays,
          skipExisting: true,
        }) as { assignments?: unknown[]; skippedCount?: number };
        const createdCount = Array.isArray(result.assignments) ? result.assignments.length : totalPlannedRows;
        const skippedCount = typeof result.skippedCount === "number" ? result.skippedCount : 0;
        const skippedNote = skippedCount > 0 ? `, ${skippedCount} tanggal yang sudah terisi dilewati` : "";
        setAssignmentMessage(selectedEmployeeIds.length > 1
          ? `Jadwal disimpan untuk ${selectedEmployeeIds.length} karyawan (${createdCount} jadwal dibuat${skippedNote}).`
          : `Jadwal disimpan (${createdCount} tanggal dibuat${skippedNote}).`);
      }
      resetAssignment();
      setRefresh((version) => version + 1);
    } catch (reason) {
      setAssignmentError(reason instanceof Error ? reason.message : "Jadwal gagal disimpan.");
    } finally {
      setSaving(false);
    }
  }
  function toggleEmployeeSelection(employee: Employee) {
    setSelectedEmployeeIds((current) => {
      if (current.includes(employee.id)) return current.filter((id) => id !== employee.id);
      return [...current, employee.id];
    });
    if (!assignmentForm.outletId && outletsById.has(employee.outlet_id)) {
      setAssignmentForm((current) => (current.outletId ? current : { ...current, outletId: employee.outlet_id }));
    }
  }
  function selectEmployeesList(list: Employee[]) {
    if (!list.length) return;
    setSelectedEmployeeIds((current) => [...new Set([...current, ...list.map((item) => item.id)])]);
    if (!assignmentForm.outletId) {
      const firstOutlet = list.find((item) => outletsById.has(item.outlet_id))?.outlet_id;
      if (firstOutlet) setAssignmentForm((current) => (current.outletId ? current : { ...current, outletId: firstOutlet }));
    }
  }
  function pickAssignmentDay(workDate: string, slot: RosterSlot | null) {
    setAssignmentDays((days) => mergeRosterPlanDays(days, [{ workDate, slot }]).days);
  }
  function pickAssignmentDays(entries: RosterPickEntry[]) {
    setAssignmentDays((days) => mergeRosterPlanDays(days, entries).days);
  }
  async function saveBatchAssignment(updates: RosterDayUpdate[]) {
    if (!batchAssignment) return;
    const { target: { employeeId, outletId }, mode } = batchAssignment;
    await adminPost(mode === "delete"
      ? { action: "assignment.delete-many", employeeId, outletId, selection: updates.map(({id, version}) => ({id, version})) }
      : { action: "assignment.update-many", employeeId, outletId, updates });
    setBatchAssignment(null);
    setAssignmentMessage(`Jadwal ${mode === "delete" ? "dihapus" : "diperbarui"} untuk ${updates.length} tanggal.`);
    setRefresh((version) => version + 1);
  }
  function finishCopy(count: number) {
    setCopyOpen(false);
    setAssignmentMessage(`${count} jadwal disalin.`);
    setRefresh((version) => version + 1);
  }
  function openNewAssignment(employee?: Employee, date = today >= weekStart && today <= weekEnd ? today : weekStart) {
    setSection("schedule");
    resetAssignment();
    setCreateAnchor(date);
    const outletId = outletFilter || employee?.outlet_id || (outlets.length === 1 ? outlets[0].id : "");
    setSelectedEmployeeIds(employee ? [employee.id] : []);
    setAssignmentForm({ ...emptyAssignment(), employeeId: employee?.id ?? "", outletId: outletsById.has(outletId) ? outletId : "" });
    setAssignmentMessage("");
    setAssignmentFormOpen(true);
  }
  function editAssignment(item: Assignment) {
    setSection("schedule");
    setAssignmentForm({employeeId:item.employeeId,outletId:item.outletId,shiftKey:item.shiftKey,kind:item.kind});
    setEditingWorkDate(item.workDate);
    setEditingAssignment(item);
    setAssignmentError("");
    setAssignmentMessage("");
    setAssignmentFormOpen(true);
  }
  function openBatchAssignment(item: Assignment, mode: "update" | "delete") {
    resetAssignment();
    setAssignmentMessage("");
    setBatchAssignment({ target: item, mode });
  }

  function shiftName(item: Assignment) {
    if (item.kind === "off") return "Libur";
    const outlet = outletsById.get(item.outletId);
    if (item.shiftKey === "shiftFull") return shiftLabels.shiftFull;
    return (item.shiftKey === "shift1" ? outlet?.shift_1_name : outlet?.shift_2_name) || shiftLabels[item.shiftKey];
  }
  function deleteAssignment(item: Assignment) {
    if (window.confirm(`Hapus jadwal ${formatDisplayDate(item.workDate)}?`)) void submit({action: "assignment.delete", id: item.id});
  }
  const chosenOutletName = outletsById.get(outletFilter)?.name ?? "Semua outlet";
  const pagePeriod = section === "history"
    ? historyRangeValid ? formatDisplayDateRange(historyFrom, historyTo) : "Pilih rentang tanggal"
    : formatDisplayDateRange(weekStart, weekEnd);
  if (loading && !loaded) return <section className="roster-panel roster-loading" aria-busy="true"><UiIcon name="refresh" size={20}/><p>Memuat roster…</p></section>;
  return <section className="roster-panel roster-admin-panel" aria-label="Pengelolaan roster">
    <header className="roster-page-header">
      <div>
        <h1>Jadwal kerja</h1>
        <p>{pagePeriod} · {chosenOutletName}</p>
      </div>
      <div className="roster-page-actions">
        <label className="roster-outlet-picker">
          <UiIcon name="store" size={17} />
          <span>Outlet</span>
          <select value={outletFilter} disabled={copyOpen} onChange={(event) => setOutletFilter(event.target.value)}>
            <option value="">Semua outlet</option>
            {outlets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button className="secondary-button roster-refresh-button" type="button" aria-label="Perbarui jadwal" title="Perbarui jadwal" disabled={loading || copyOpen} onClick={() => setRefresh((version) => version + 1)}>
          <UiIcon name="refresh" size={17} />
        </button>
      </div>
    </header>
    <div className="roster-view-controls">
    <nav className="workflow-switch roster-tabs" aria-label="Bagian pengelolaan roster">
      <button type="button" disabled={copyOpen} aria-pressed={section==="schedule"} onClick={()=>setSection("schedule")}>Jadwal</button>
      <button type="button" disabled={copyOpen} aria-pressed={section==="history"} onClick={()=>setSection("history")}>Riwayat</button>
    </nav>
    <div className="roster-filter-bar">
      <div className="roster-mobile-filter-copy">
        <span>{chosenOutletName}</span>
        {section === "schedule" && selectedEmployee && <span>{selectedEmployee[1]}</span>}
      </div>
      <button className="secondary-button" type="button" aria-controls={filterId} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
        Filter <UiIcon name="chevron-down" size={16} />
      </button>
    </div>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="roster-filters roster-admin-filters" id={filterId} role="group" aria-label="Filter jadwal" data-expanded={showFilters}>
      {section === "schedule" && <>
        <label>Minggu berisi tanggal<input type="date" disabled={copyOpen} value={weekStart} onChange={(event) => { if (event.target.value) setWeekStart(rosterWeekStart(event.target.value)); }} /></label>
        <label>Karyawan<select value={employeeFilter} disabled={copyOpen} onChange={(event) => setEmployeeFilter(event.target.value)}><option value="">Semua karyawan</option>
          {employeeChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      </>}
      {section === "history" && <>
        <label>Dari<input type="date" value={historyFrom} onChange={(event)=>setHistoryFrom(event.target.value)}/></label>
        <label>Sampai<input type="date" value={historyTo} onChange={(event)=>setHistoryTo(event.target.value)}/></label>
      </>}
      <label className="roster-filter-outlet">Outlet<select value={outletFilter} disabled={copyOpen} onChange={(event)=>setOutletFilter(event.target.value)}><option value="">Semua outlet dalam cakupan</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    {batchAssignment && <div hidden={section !== "schedule"}>
      <RosterBatchEditor key={`${batchAssignment.target.id}-${batchAssignment.mode}`} today={today} target={batchAssignment.target} mode={batchAssignment.mode}
        options={shiftOptions(outlets.find((outlet) => outlet.id === batchAssignment.target.outletId))}
        loadDays={loadSavedDays} onSave={saveBatchAssignment} onCancel={() => setBatchAssignment(null)} />
    </div>}
    {section==="schedule"?<>
      {assignmentMessage && <p className="roster-card roster-status-message" role="status">{assignmentMessage}</p>}
      {copyOpen && <RosterCopyReview weekStart={weekStart} weekEnd={weekEnd} outletId={outletFilter} employee={selectedEmployee} outlets={outlets}
        onSave={finishCopy} onCancel={() => setCopyOpen(false)} />}
      {assignmentFormOpen?<form ref={assignmentFormRef} className="roster-card form-grid roster-edit-form" onSubmit={saveAssignment}><h3 tabIndex={-1}>{editingAssignment?"Ubah jadwal":"Tambah jadwal"}</h3>
        {editingAssignment ? (
          <>
            <label>Karyawan<select required disabled={saving} value={assignmentForm.employeeId} onChange={(event)=>setAssignmentForm((current)=>({...current,employeeId:event.target.value}))}><option value="">Pilih karyawan</option>{employees.map((item)=><option key={item.id} value={item.id}>{item.name} · {item.position}</option>)}</select></label>
            <label>Outlet tugas<select required disabled={saving} value={assignmentForm.outletId} onChange={(event)=>setAssignmentForm((current)=>({...current,outletId:event.target.value}))}><option value="">Pilih outlet</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </>
        ) : (
          <>
            <RosterEmployeeMultiSelect
              employees={employees}
              selectedIds={selectedEmployeeIds}
              outletId={assignmentForm.outletId}
              outletName={selectedOutlet?.name}
              outletNamesById={outletNamesById}
              disabled={saving}
              plannedDaysCount={assignmentDays.length}
              maxCreateRows={MAX_ROSTER_CREATE_ROWS}
              onToggle={toggleEmployeeSelection}
              onSelectMany={selectEmployeesList}
              onClear={() => setSelectedEmployeeIds([])}
            />
            <label>Outlet tugas<select required disabled={saving} value={assignmentForm.outletId} onChange={(event)=>setAssignmentForm((current)=>({...current,outletId:event.target.value}))}><option value="">Pilih outlet</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          </>
        )}
        {editingAssignment && <label>Status<select disabled={saving} value={assignmentForm.kind} onChange={(event)=>setAssignmentForm((current)=>({...current,kind:event.target.value as Assignment["kind"]}))}><option value="work">Masuk kerja</option><option value="off">Libur terjadwal</option></select></label>}
        {editingAssignment && assignmentForm.kind === "work" && <>
          <label>Shift<select disabled={saving} value={assignmentForm.shiftKey} onChange={(event)=>setAssignmentForm((current)=>({...current,shiftKey:event.target.value as Assignment["shiftKey"]}))}>
            <option value="shift1">{selectedOutlet?.shift_1_name || "Shift 1"}</option>
            <option value="shift2">{selectedOutlet?.shift_2_name || "Shift 2"}</option>
            <option value="shiftFull" disabled={assignmentForm.shiftKey !== "shiftFull" && !rosterHours(selectedOutlet, "shiftFull")}>{shiftLabels.shiftFull}</option>
          </select></label>
          <label>Mulai<input type="time" value={shiftHours?.start ?? ""} disabled /></label>
          <label>Selesai<input type="time" value={shiftHours?.end ?? ""} disabled /></label>
        </>}
        {editingAssignment
          ? <label>Tanggal kerja<input required disabled={saving} type="date" value={editingWorkDate} onChange={(event)=>setEditingWorkDate(event.target.value)}/></label>
          : <RosterDatePicker key={createAnchor} today={today} initialDate={createAnchor} days={assignmentDays} onPick={pickAssignmentDay} onPickMany={pickAssignmentDays} options={shiftOptions(selectedOutlet)} disabled={saving} />}
        {!editingAssignment && <p className="roster-help roster-span">Tanggal yang sudah memiliki jadwal pada karyawan terkait tidak akan ditimpa (otomatis dilewati).</p>}
        {assignmentError && <p className="form-error roster-span" role="alert">{assignmentError}</p>}
        <div className="button-row roster-span"><button className="primary-button" disabled={saving || !canSaveAssignment} type="submit">{!editingAssignment && selectedEmployeeIds.length > 1 ? `Simpan untuk ${selectedEmployeeIds.length} karyawan` : "Simpan jadwal"}</button><button className="ghost-button" disabled={saving} type="button" onClick={resetAssignment}>Batal</button></div>
      </form>:null}
      <section className="roster-card roster-week-shell" aria-labelledby="roster-week-title">
        <header className="roster-week-shell-header">
          <div>
            <h2 id="roster-week-title">Roster mingguan</h2>
            <p>{chosenOutletName === "Semua outlet" ? "Seluruh outlet dalam cakupan" : `Outlet ${chosenOutletName}`}</p>
          </div>
          {!assignmentFormOpen && !batchAssignment && !copyOpen && <div className="roster-actions">
            <button className="secondary-button" type="button" disabled={loading || saving || !data} onClick={() => {
              setAssignmentMessage("");
              setCopyOpen(true);
            }}>Salin jadwal minggu lalu</button>
            <button className="primary-button" type="button" onClick={() => openNewAssignment()}>
              <UiIcon name="plus" size={17} /> Tambah jadwal
            </button>
          </div>}
        </header>
        {data ? <RosterWeek key={`${weekStart}-${outletFilter}-${employeeFilter}`} start={weekStart} today={today} employees={employees} assignments={data.assignments}
          outletId={outletFilter} employeeId={employeeFilter} outletName={(id) => outletsById.get(id)?.name} shiftName={shiftName}
          disabled={saving || Boolean(batchAssignment) || copyOpen} onAdd={openNewAssignment} onEdit={editAssignment} onDelete={deleteAssignment} onBatch={openBatchAssignment} />
          : !error && <p role="status">Memuat jadwal…</p>}
        <footer className="roster-week-navigation" aria-label="Navigasi minggu jadwal">
          <button className="secondary-button" type="button" disabled={copyOpen} aria-label="Minggu sebelumnya" onClick={() => setWeekStart(shiftDate(weekStart, -7))}><UiIcon name="arrow-left" size={16} /></button>
          <strong aria-live="polite">{formatDisplayDateRange(weekStart, weekEnd)}</strong>
          <button className="secondary-button" type="button" disabled={copyOpen} aria-label="Minggu berikutnya" onClick={() => setWeekStart(shiftDate(weekStart, 7))}><UiIcon name="arrow-right" size={16} /></button>
          {weekStart !== currentWeek && <button className="ghost-button roster-week-reset" type="button" disabled={copyOpen} onClick={() => setWeekStart(currentWeek)}>Minggu ini</button>}
        </footer>
      </section>
    </>:null}
    {section === "history" && (
      <RosterHistoryPanel
        history={data?.history}
        loading={loading}
        error={error}
        outletNamesById={outletNamesById}
        resolveShiftName={(outletId, shiftKey) => {
          if (shiftKey === "shiftFull") return shiftLabels.shiftFull;
          const outlet = outletsById.get(outletId);
          return (shiftKey === "shift1" ? outlet?.shift_1_name : outlet?.shift_2_name) || shiftLabels[shiftKey];
        }}
      />
    )}
  </section>;
}

function EmployeeScheduleList({ assignments }: { assignments: Assignment[] }) {
  return <ul className="roster-schedule">{assignments.map((item) => <li key={item.id}>
    <time dateTime={item.workDate}>{formatDisplayDate(item.workDate)}</time>
    <strong>{item.kind === "off" ? "Libur terjadwal" : `${item.start}–${item.end}`}</strong>
    <span>{item.outletName ?? item.outletId}{item.kind === "work" && ` · ${shiftLabels[item.shiftKey]}`}</span>
  </li>)}</ul>;
}

export function RosterEmployeePanel(){
  const [from,setFrom]=useState(today);const [to,setTo]=useState(plusDays(today,30));
  const [loaded,setLoaded]=useState<{key:string;data:EmployeeData}|null>(null);
  const [loading,setLoading]=useState(true);const [error,setError]=useState("");
  const latestLoad = useRef(0);
  const query = new URLSearchParams({from,to}).toString();
  const data = loaded?.key === query ? loaded.data : null;
  const rangeValid = Boolean(from && to && from <= to);
  const [refresh, setRefresh] = useState(0);
  const [loadKey, setLoadKey] = useState({ query, refresh, rangeValid });
  if (loadKey.query !== query || loadKey.refresh !== refresh || loadKey.rangeValid !== rangeValid) {
    setLoadKey({ query, refresh, rangeValid });
    setLoading(rangeValid);
    if (!rangeValid) setError("Pilih rentang tanggal jadwal yang valid.");
    else if (loadKey.query !== query) setError("");
  }
  useEffect(() => {
    const loads = latestLoad;
    const request = ++loads.current;
    if (rangeValid) {
      async function load() {
        try {
          const payload: EmployeeData = await mobileFetch(`/api/v1/mobile/roster?${query}`);
          if (request === latestLoad.current) {
            setLoaded({key:query,data:payload});
            setError("");
          }
        } catch (reason) {
          if (request === latestLoad.current) setError(reason instanceof Error ? reason.message : "Jadwal gagal dimuat.");
        } finally {
          if (request === latestLoad.current) setLoading(false);
        }
      }
      void load();
    }
    return () => { ++loads.current; };
  }, [query, refresh, rangeValid]);
  useEffect(() => {
    const visible = () => { if (document.visibilityState === "visible") setRefresh((version) => version + 1); };
    const timer = window.setInterval(visible, 30_000);
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, []);
  const assignments = data?.assignments ?? [];
  const changes = data?.changes ?? [];
  const visibleDays = 3;
  return <section className="roster-panel roster-employee" aria-label="Jadwal kerja saya"><div className="section-toolbar roster-toolbar"><h2 className="section-heading">Jadwal</h2><button className="secondary-button roster-icon-button" type="button" onClick={()=>setRefresh((version) => version + 1)} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error?<p className="form-error" role="alert">{error}</p>:null}
    <details className="employee-disclosure">
      <summary><span><strong>Periode jadwal</strong><small>{from && to && from <= to ? formatDisplayDateRange(from, to) : "Pilih rentang tanggal"}</small></span><UiIcon name="chevron-down" size={16}/></summary>
      <div className="roster-filters">
        <label>Dari<input type="date" value={from} onChange={(event) => setFrom(event.target.value)}/></label>
        <label>Sampai<input type="date" value={to} onChange={(event) => setTo(event.target.value)}/></label>
      </div>
    </details>
    <div className="roster-card roster-employee-days">
      <h3>{from === today ? "Jadwal terdekat" : "Jadwal pada periode ini"}</h3>
      {!data ? !error && <p role="status">Memuat jadwal…</p> : assignments.length === 0 ? <p>Belum ada jadwal pada periode ini.</p> : <>
        <EmployeeScheduleList assignments={assignments.slice(0, visibleDays)} />
        {assignments.length > visibleDays && <details className="employee-disclosure">
          <summary><strong>{assignments.length - visibleDays} jadwal lainnya</strong><UiIcon name="chevron-down" size={16}/></summary>
          <EmployeeScheduleList assignments={assignments.slice(visibleDays)} />
        </details>}
      </>}
    </div>
    {changes.length > 0 && <details className="employee-disclosure roster-notices">
      <summary><span><strong>{changes.length} perubahan jadwal</strong><small>Lihat riwayat</small></span><UiIcon name="chevron-down" size={16}/></summary>
      <ul className="roster-list">{changes.map((item) => <li key={item.id}>
        <div><strong>{formatDisplayDate(item.workDate)} · {ROSTER_HISTORY_VERBS[item.action] ?? "Jadwal berubah"}</strong>
          <span>{item.reason !== ROSTER_HISTORY_VERBS[item.action] && `${item.reason} · `}<RosterAuditTime value={item.createdAt} /></span>
        </div>
      </li>)}</ul>
    </details>}
  </section>;
}
