"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { UiIcon } from "../ui-icon";
import { RosterBatchEditor } from "./roster-batch-editor";
import { RosterDatePicker, type RosterShiftOptions } from "./roster-date-picker";
import type { RosterDayUpdate, RosterPlanDay, RosterSlot, SavedRosterDay } from "./roster-plan";
import { RosterWeek, rosterWeekStart, type WeekAssignment as Assignment, type WeekEmployee as Employee } from "./roster-week";
import { fullShiftHours, shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, formatDisplayDateRange, shiftDate } from "./time";
import "./roster-panel.css";

type Outlet = { id:string;name:string;timezone:string;shift_1_name:string;shift_1_start:string;shift_1_end:string;shift_2_name:string;shift_2_start:string;shift_2_end:string };
type Swap = { id:string;requesterEmployeeId:string;requesterName?:string;counterpartEmployeeId:string;counterpartName?:string;status:string;reason:string;createdAt:string };
type History = { id:string;employee_name?:string;work_date?:string;action?:string;reason?:string;actor_type?:string;created_at?:string };
type AdminData = { assignments:Assignment[];swaps:Swap[];pendingSwapCount:number;history:History[];options:{employees:Employee[];outlets:Outlet[]} };
type RosterChange = {id:string;workDate:string;action:string;reason:string;createdAt:string};
type EmployeeData = { viewerEmployeeId:string;assignments:Assignment[];swaps:Swap[];counterparts:Assignment[];changes:RosterChange[] };

const today = new Date().toISOString().slice(0,10);
function plusDays(value:string,days:number){const date=new Date(`${value}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);}
async function responseJson(response:Response){const body=await response.json().catch(()=>({}));if(!response.ok)throw new Error(typeof body.error==="string"?body.error:"Permintaan gagal.");return body;}
async function adminPost(payload:Record<string,unknown>){return responseJson(await fetch("/api/operations/roster",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}));}
async function loadSavedDays(from: string, to: string, employeeId: string, outletId: string, signal: AbortSignal): Promise<SavedRosterDay[]> {
  const params = new URLSearchParams({ from, to, employeeId, outletId });
  return (await responseJson(await fetch(`/api/operations/roster?${params}`, { signal, credentials: "same-origin" }))).days;
}
async function mobileFetch(url:string,init?:RequestInit){const request=()=>fetch(url,{...init,credentials:"include"});let response=await request();if(response.status===401){const refreshed=await fetch("/api/v1/mobile/auth/refresh",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});if(refreshed.ok)response=await request();}return responseJson(response);}
const SWAP_STATUS:Record<string,string>={pending_counterpart:"Menunggu rekan",accepted:"Diterima rekan",approved:"Disetujui",rejected:"Ditolak",cancelled:"Dibatalkan"};
const HISTORY_ACTION:Record<string,string>={created:"Jadwal dibuat",updated:"Jadwal diubah",deleted:"Jadwal dihapus",swap:"Pertukaran disetujui"};
const ACTOR_LABEL:Record<string,string>={admin:"Admin",employee:"Karyawan",system:"Sistem"};
const rosterAuditClock = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
});

function RosterAuditTime({ value }: { value: string }) {
  // SQLite CURRENT_TIMESTAMP has no suffix but is UTC.
  const dateTime = value.includes(" ") ? `${value.replace(" ", "T")}Z` : value;
  const instant = new Date(dateTime);
  return Number.isFinite(instant.getTime())
    ? <time dateTime={dateTime}>{rosterAuditClock.format(instant)} WIB</time>
    : null;
}


type AdminSection = "schedule" | "swaps" | "history";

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
  const [assignmentForm,setAssignmentForm]=useState(emptyAssignment);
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
  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    if (section === "history" && !historyRangeValid) {
      setLoading(false);
      setError("Pilih rentang tanggal riwayat yang valid.");
      return;
    }
    setLoading(true);
    setError("");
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
  }, [query, section, historyRangeValid]);
  useEffect(() => { void load(); }, [load, refresh]);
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
  const canSaveAssignment = editingAssignment
    ? Boolean(editingWorkDate && (assignmentForm.kind === "off" || shiftHours))
    : assignmentDays.length > 0 && (!assignmentDays.some(({slot}) => slot === "shiftFull") || Boolean(rosterHours(selectedOutlet, "shiftFull")));
  function resetAssignment() {
    setAssignmentForm(emptyAssignment());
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
      } else {
        const { employeeId, outletId } = assignmentForm;
        await adminPost({action:"assignment.create-many", employeeId, outletId, days:assignmentDays});
      }
      setAssignmentMessage(editingAssignment ? "Jadwal diperbarui." : `Jadwal disimpan untuk ${assignmentDays.length} tanggal.`);
      resetAssignment();
      setRefresh((version) => version + 1);
    } catch (reason) {
      setAssignmentError(reason instanceof Error ? reason.message : "Jadwal gagal disimpan.");
    } finally {
      setSaving(false);
    }
  }
  function pickAssignmentDay(workDate: string, slot: RosterSlot | null) {
    setAssignmentDays((days) => {
      if (days.find((day) => day.workDate === workDate)?.slot === slot) return days;
      const otherDays = days.filter((day) => day.workDate !== workDate);
      return slot ? [...otherDays, { workDate, slot }].sort((a, b) => a.workDate.localeCompare(b.workDate)) : otherDays;
    });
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
  function openNewAssignment(employee?: Employee, date = today >= weekStart && today <= weekEnd ? today : weekStart) {
    setSection("schedule");
    resetAssignment();
    setCreateAnchor(date);
    const outletId = outletFilter || employee?.outlet_id || "";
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
  function swapActions(item: Swap) {
    if (item.status !== "accepted") return null;
    return <div className="roster-actions">
      <button className="primary-button" type="button" disabled={saving} onClick={() => {
        const reason = window.prompt("Catatan persetujuan:", "Pertukaran sesuai kebutuhan operasional.");
        if (reason !== null) void submit({action:"swap.approve", swapId:item.id, reason});
      }}>Setujui</button>
      <button className="ghost-button" type="button" disabled={saving} onClick={() => {
        const reason = window.prompt("Alasan penolakan:");
        if (reason) void submit({action:"swap.reject", swapId:item.id, reason});
      }}>Tolak</button>
    </div>;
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
          <select value={outletFilter} onChange={(event) => setOutletFilter(event.target.value)}>
            <option value="">Semua outlet</option>
            {outlets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <button className="secondary-button roster-refresh-button" type="button" aria-label="Perbarui jadwal" title="Perbarui jadwal" disabled={loading} onClick={() => void load()}>
          <UiIcon name="refresh" size={17} />
        </button>
      </div>
    </header>
    <div className="roster-view-controls">
    <nav className="workflow-switch roster-tabs" aria-label="Bagian pengelolaan roster">
      <button type="button" aria-pressed={section==="schedule"} onClick={()=>setSection("schedule")}>Jadwal</button>
      <button type="button" aria-pressed={section==="swaps"} onClick={()=>setSection("swaps")}>Pertukaran{data?.pendingSwapCount?` (${data.pendingSwapCount})`:""}</button>
      <button type="button" aria-pressed={section==="history"} onClick={()=>setSection("history")}>Riwayat</button>
    </nav>
    <div className="roster-filter-bar" data-outlet-only={section === "swaps" || undefined}>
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
    <div className="roster-filters roster-admin-filters" id={filterId} role="group" aria-label="Filter jadwal" data-expanded={showFilters} data-outlet-only={section === "swaps" || undefined}>
      {section === "schedule" && <>
        <label>Minggu berisi tanggal<input type="date" value={weekStart} onChange={(event) => { if (event.target.value) setWeekStart(rosterWeekStart(event.target.value)); }} /></label>
        <label>Karyawan<select value={employeeFilter} onChange={(event) => setEmployeeFilter(event.target.value)}><option value="">Semua karyawan</option>
          {employeeChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
      </>}
      {section === "history" && <>
        <label>Dari<input type="date" value={historyFrom} onChange={(event)=>setHistoryFrom(event.target.value)}/></label>
        <label>Sampai<input type="date" value={historyTo} onChange={(event)=>setHistoryTo(event.target.value)}/></label>
      </>}
      <label className="roster-filter-outlet">Outlet<select value={outletFilter} onChange={(event)=>setOutletFilter(event.target.value)}><option value="">Semua outlet dalam cakupan</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    {batchAssignment && <div hidden={section !== "schedule"}>
      <RosterBatchEditor key={`${batchAssignment.target.id}-${batchAssignment.mode}`} today={today} target={batchAssignment.target} mode={batchAssignment.mode}
        options={shiftOptions(outlets.find((outlet) => outlet.id === batchAssignment.target.outletId))}
        loadDays={loadSavedDays} onSave={saveBatchAssignment} onCancel={() => setBatchAssignment(null)} />
    </div>}
    {section==="schedule"?<>
      {assignmentMessage && <p className="roster-card roster-status-message" role="status">{assignmentMessage}</p>}
      {assignmentFormOpen?<form ref={assignmentFormRef} className="roster-card form-grid roster-edit-form" onSubmit={saveAssignment}><h3 tabIndex={-1}>{editingAssignment?"Ubah jadwal":"Tambah jadwal"}</h3>
        <label>Karyawan<select required disabled={saving} value={assignmentForm.employeeId} onChange={(event)=>setAssignmentForm((current)=>({...current,employeeId:event.target.value}))}><option value="">Pilih karyawan</option>{employees.map((item)=><option key={item.id} value={item.id}>{item.name} · {item.position}</option>)}</select></label>
        <label>Outlet tugas<select required disabled={saving} value={assignmentForm.outletId} onChange={(event)=>setAssignmentForm((current)=>({...current,outletId:event.target.value}))}><option value="">Pilih outlet</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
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
          : <RosterDatePicker key={createAnchor} today={today} initialDate={createAnchor} days={assignmentDays} onPick={pickAssignmentDay} options={shiftOptions(selectedOutlet)} disabled={saving} />}
        {assignmentError && <p className="form-error roster-span" role="alert">{assignmentError}</p>}
        <div className="button-row roster-span"><button className="primary-button" disabled={saving || !canSaveAssignment} type="submit">Simpan jadwal</button><button className="ghost-button" disabled={saving} type="button" onClick={resetAssignment}>Batal</button></div>
      </form>:null}
      <section className="roster-card roster-week-shell" aria-labelledby="roster-week-title">
        <header className="roster-week-shell-header">
          <div>
            <h2 id="roster-week-title">Roster mingguan</h2>
            <p>{chosenOutletName === "Semua outlet" ? "Seluruh outlet dalam cakupan" : `Outlet ${chosenOutletName}`}</p>
          </div>
          {!assignmentFormOpen && !batchAssignment && <button className="primary-button" type="button" onClick={() => openNewAssignment()}>
            <UiIcon name="plus" size={17} /> Tambah jadwal
          </button>}
        </header>
        {data ? <RosterWeek key={`${weekStart}-${outletFilter}-${employeeFilter}`} start={weekStart} today={today} employees={employees} assignments={data.assignments}
          outletId={outletFilter} employeeId={employeeFilter} outletName={(id) => outletsById.get(id)?.name} shiftName={shiftName}
          disabled={saving || Boolean(batchAssignment)} onAdd={openNewAssignment} onEdit={editAssignment} onDelete={deleteAssignment} onBatch={openBatchAssignment} />
          : !error && <p role="status">Memuat jadwal…</p>}
        <footer className="roster-week-navigation" aria-label="Navigasi minggu jadwal">
          <button className="secondary-button" type="button" aria-label="Minggu sebelumnya" onClick={() => setWeekStart(shiftDate(weekStart, -7))}><UiIcon name="arrow-left" size={16} /></button>
          <strong aria-live="polite">{formatDisplayDateRange(weekStart, weekEnd)}</strong>
          <button className="secondary-button" type="button" aria-label="Minggu berikutnya" onClick={() => setWeekStart(shiftDate(weekStart, 7))}><UiIcon name="arrow-right" size={16} /></button>
          {weekStart !== currentWeek && <button className="ghost-button roster-week-reset" type="button" onClick={() => setWeekStart(currentWeek)}>Minggu ini</button>}
        </footer>
      </section>
    </>:null}
    {section === "swaps" && <section className="roster-card roster-secondary-card">
      <h3>Pertukaran ({data?.pendingSwapCount ?? 0} menunggu)</h3>
      {data?.swaps.length ? <>
        <div className="table-wrap roster-desktop-table" role="region" aria-label="Daftar pertukaran shift" tabIndex={0}>
          <table>
            <thead><tr><th>Pemohon</th><th>Rekan</th><th>Status</th><th>Alasan</th><th className="table-action">Aksi</th></tr></thead>
            <tbody>{data.swaps.map((item) => <tr key={item.id}>
              <td>{item.requesterName ?? item.requesterEmployeeId}</td>
              <td>{item.counterpartName ?? item.counterpartEmployeeId}</td>
              <td>{SWAP_STATUS[item.status] ?? item.status}</td>
              <td>{item.reason}</td>
              <td className="table-action">{swapActions(item) ?? "—"}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <ul className="roster-mobile-list" aria-label="Daftar pertukaran shift">
          {data.swaps.map((item) => <li className="roster-mobile-card" key={item.id}>
            <span className="badge roster-swap-status" data-status={item.status}>{SWAP_STATUS[item.status] ?? item.status}</span>
            <dl className="roster-swap-people">
              <div><dt>Pemohon</dt><dd>{item.requesterName ?? item.requesterEmployeeId}</dd></div>
              <div><dt>Rekan</dt><dd>{item.counterpartName ?? item.counterpartEmployeeId}</dd></div>
            </dl>
            <p className="roster-mobile-meta"><strong>Alasan:</strong> {item.reason}</p>
            {swapActions(item)}
          </li>)}
        </ul>
      </> : !data ? !error && <p role="status">Memuat pertukaran…</p> : <p className="empty-state">Belum ada permintaan pertukaran.</p>}
    </section>}
    {section === "history" && <section className="roster-card roster-secondary-card">
      <h3>Riwayat perubahan</h3>
      {data?.history.length ? <ul className="roster-list roster-history">
        {data.history.map((item) => <li key={item.id}>
          <strong>{HISTORY_ACTION[item.action ?? ""] ?? item.action} · {item.employee_name}</strong>
          {item.work_date && <time dateTime={item.work_date}>{formatDisplayDate(item.work_date)}</time>}
          {item.reason && item.reason !== HISTORY_ACTION[item.action ?? ""] && <p>{item.reason}</p>}
          <small>{ACTOR_LABEL[item.actor_type ?? ""] ?? item.actor_type}{item.created_at && <> · <RosterAuditTime value={item.created_at} /></>}</small>
        </li>)}
      </ul> : !data ? !error && <p role="status">Memuat riwayat…</p> : <p className="empty-state">Belum ada perubahan pada periode ini.</p>}
    </section>}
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
  const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [form,setForm]=useState({assignmentId:"",counterpartAssignmentId:"",reason:""});
  const latestLoad = useRef(0);
  const query = new URLSearchParams({from,to}).toString();
  const data = loaded?.key === query ? loaded.data : null;
  const rangeValid = Boolean(from && to && from <= to);
  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    if (!rangeValid) {
      setLoading(false);
      setError("Pilih rentang tanggal jadwal yang valid.");
      return;
    }
    setLoading(true);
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
  }, [query,rangeValid]);
  useEffect(()=>{void load();const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},30_000);const visible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",visible);return()=>{++latestLoad.current;window.clearInterval(timer);document.removeEventListener("visibilitychange",visible);};},[load]);
  async function act(payload:Record<string,unknown>){setError("");try{await mobileFetch("/api/v1/mobile/roster",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});setForm({assignmentId:"",counterpartAssignmentId:"",reason:""});await load();}catch(reason){setError(reason instanceof Error?reason.message:"Permintaan gagal.");}}
  const counterpart=data?.counterparts.find((item)=>item.id===form.counterpartAssignmentId);
  const assignments = data?.assignments ?? [];
  const changes = data?.changes ?? [];
  const visibleDays = 3;
  return <section className="roster-panel roster-employee" aria-label="Jadwal kerja saya"><div className="section-toolbar roster-toolbar"><h2 className="section-heading">Jadwal</h2><button className="secondary-button roster-icon-button" type="button" onClick={()=>void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error?<p className="form-error" role="alert">{error}</p>:null}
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
        <div><strong>{formatDisplayDate(item.workDate)} · {HISTORY_ACTION[item.action] ?? "Jadwal berubah"}</strong>
          <span>{item.reason !== HISTORY_ACTION[item.action] && `${item.reason} · `}<RosterAuditTime value={item.createdAt} /></span>
        </div>
      </li>)}</ul>
    </details>}
    <form className="roster-card form-grid" onSubmit={(event)=>{event.preventDefault();if(counterpart)void act({action:"swap.create",assignmentId:form.assignmentId,counterpartAssignmentId:counterpart.id,counterpartEmployeeId:counterpart.employeeId,reason:form.reason});}}><h3>Ajukan pertukaran</h3><label>Jadwal saya<select required value={form.assignmentId} onChange={(e)=>setForm({...form,assignmentId:e.target.value})}><option value="">Pilih jadwal</option>{data?.assignments.filter((item)=>item.kind==="work").map((item)=><option key={item.id} value={item.id}>{item.workDate} · {item.start}–{item.end}</option>)}</select></label><label>Jadwal rekan<select required value={form.counterpartAssignmentId} onChange={(e)=>setForm({...form,counterpartAssignmentId:e.target.value})}><option value="">Pilih rekan dan jadwal</option>{data?.counterparts.map((item)=><option key={item.id} value={item.id}>{item.employeeName} · {item.workDate} · {item.start}–{item.end}</option>)}</select></label><label className="roster-span">Alasan<input required maxLength={500} value={form.reason} onChange={(e)=>setForm({...form,reason:e.target.value})}/></label><button className="primary-button roster-span" type="submit">Kirim ke rekan</button></form>
    <div className="roster-card"><h3>Permohonan</h3>{data?.swaps.length?<ul className="roster-list">{data.swaps.map((item)=><li key={item.id}><div><strong>{item.requesterName} ↔ {item.counterpartName}</strong><span>{item.reason} · {SWAP_STATUS[item.status]??item.status}</span></div><div className="roster-actions">{item.status==="pending_counterpart"&&item.counterpartEmployeeId===data.viewerEmployeeId?<><button className="primary-button" type="button" onClick={()=>void act({action:"swap.accept",swapId:item.id})}>Terima</button><button className="ghost-button" type="button" onClick={()=>void act({action:"swap.reject",swapId:item.id})}>Tolak</button></>:null}{(item.status==="pending_counterpart"||item.status==="accepted")&&item.requesterEmployeeId===data.viewerEmployeeId?<button className="ghost-button" type="button" onClick={()=>void act({action:"swap.cancel",swapId:item.id})}>Batalkan</button>:null}</div></li>)}</ul>:<p>Belum ada permohonan pertukaran.</p>}</div>
  </section>;
}
