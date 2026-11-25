"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { UiIcon } from "../ui-icon";
import { AdminMetric, AdminOverview, AdminRefreshButton } from "./admin-overview";
import { RosterBatchEditor } from "./roster-batch-editor";
import { RosterDatePicker, type RosterShiftOptions } from "./roster-date-picker";
import type { RosterDayUpdate, RosterPlanDay, RosterSlot, SavedRosterDay } from "./roster-plan";
import { formatDisplayDate } from "./time";
import "./roster-panel.css";

type Assignment = { id:string;employeeId:string;employeeName?:string;outletId:string;outletName?:string;workDate:string;shiftKey:"shift1"|"shift2";kind:"work"|"off";start:string;end:string;reason:string };
type Employee = { id:string;name:string;code:string;outlet_id:string;position:string };
type Outlet = { id:string;name:string;timezone:string;shift_1_name:string;shift_1_start:string;shift_1_end:string;shift_2_name:string;shift_2_start:string;shift_2_end:string };
type Requirement = { id:string;outletId:string;shiftKey:"shift1"|"shift2";position:string;minimum:number };
type Coverage = Requirement & { workDate:string;scheduled:number;approvedAbsences:number;available:number;deficit:number };
type Swap = { id:string;requesterEmployeeId:string;requesterName?:string;counterpartEmployeeId:string;counterpartName?:string;status:string;reason:string;createdAt:string };
type History = { id:string;employee_name?:string;work_date?:string;action?:string;reason?:string;actor_type?:string;created_at?:string };
type AdminData = { assignments:Assignment[];requirements:Requirement[];coverage:Coverage[];swaps:Swap[];pendingSwapCount:number;history:History[];options:{employees:Employee[];outlets:Outlet[]} };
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
const SHIFT_LABEL:Record<string,string>={shift1:"Shift 1",shift2:"Shift 2"};
const SWAP_STATUS:Record<string,string>={pending_counterpart:"Menunggu rekan",accepted:"Diterima rekan",approved:"Disetujui",rejected:"Ditolak",cancelled:"Dibatalkan"};
const HISTORY_ACTION:Record<string,string>={created:"Jadwal dibuat",updated:"Jadwal diubah",deleted:"Jadwal dihapus",swap:"Pertukaran disetujui"};
const ACTOR_LABEL:Record<string,string>={admin:"Admin",employee:"Karyawan",system:"Sistem"};


type AdminSection = "schedule" | "staffing" | "swaps" | "history";

function emptyAssignment() {
  return { employeeId: "", outletId: "", shiftKey: "shift1" as Assignment["shiftKey"], kind: "work" as Assignment["kind"], reason: "" };
}

function shiftOptions(outlet?: Outlet): RosterShiftOptions {
  return {
    shift1: { label: outlet?.shift_1_name || "Shift 1", hours: outlet && `${outlet.shift_1_start}–${outlet.shift_1_end}` },
    shift2: { label: outlet?.shift_2_name || "Shift 2", hours: outlet && `${outlet.shift_2_start}–${outlet.shift_2_end}` },
    off: { label: "Libur" },
  };
}

export function RosterAdminPanel({ today }: { today: string }) {
  const [from,setFrom]=useState(today);const [to,setTo]=useState(plusDays(today,13));const [outletFilter,setOutletFilter]=useState("");
  const [data,setData]=useState<AdminData|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [saving,setSaving]=useState(false);
  const [section,setSection]=useState<AdminSection>("schedule");const [assignmentFormOpen,setAssignmentFormOpen]=useState(false);const [requirementFormOpen,setRequirementFormOpen]=useState(false);
  const [assignmentForm,setAssignmentForm]=useState(emptyAssignment);
  const [assignmentDays,setAssignmentDays]=useState<RosterPlanDay[]>([]);
  const [editingWorkDate,setEditingWorkDate]=useState("");
  const [editingAssignment,setEditingAssignment]=useState<Assignment|null>(null);
  const [batchAssignment, setBatchAssignment] = useState<{ target: Assignment; mode: "update" | "delete" } | null>(null);
  const [assignmentError,setAssignmentError]=useState("");
  const [assignmentMessage,setAssignmentMessage]=useState("");
  const [requirementForm,setRequirementForm]=useState({id:"",outletId:"",shiftKey:"shift1" as "shift1"|"shift2",position:"*",minimum:"1"});
  const assignmentFormRef=useRef<HTMLFormElement>(null);const requirementFormRef=useRef<HTMLFormElement>(null);
  const load=useCallback(()=>{setLoading(true);const params=new URLSearchParams({from,to});if(outletFilter)params.set("outletId",outletFilter);return fetch(`/api/operations/roster?${params}`,{credentials:"same-origin"}).then(responseJson).then((payload)=>{setData(payload);setError("");}).catch((reason)=>setError(reason instanceof Error?reason.message:"Data roster gagal dimuat.")).finally(()=>setLoading(false));},[from,to,outletFilter]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{if(!assignmentFormOpen)return;const frame=requestAnimationFrame(()=>{assignmentFormRef.current?.scrollIntoView({behavior:"smooth",block:"start"});assignmentFormRef.current?.querySelector<HTMLElement>("select, input")?.focus({preventScroll:true});});return()=>cancelAnimationFrame(frame);},[assignmentFormOpen,editingAssignment?.id]);
  useEffect(()=>{if(!requirementFormOpen)return;requestAnimationFrame(()=>{requirementFormRef.current?.scrollIntoView({behavior:"smooth",block:"start"});requirementFormRef.current?.querySelector<HTMLElement>("select, input")?.focus({preventScroll:true});});},[requirementFormOpen,requirementForm.id]);
  const outlets=data?.options.outlets??[];const employees=data?.options.employees??[];
  const selectedOutlet=outlets.find((item)=>item.id===assignmentForm.outletId);
  const shiftHours = editingAssignment && editingAssignment.outletId === assignmentForm.outletId && editingAssignment.shiftKey === assignmentForm.shiftKey && editingAssignment.kind === assignmentForm.kind
    ? editingAssignment
    : assignmentForm.shiftKey === "shift1"
      ? {start: selectedOutlet?.shift_1_start ?? "", end: selectedOutlet?.shift_1_end ?? ""}
      : {start: selectedOutlet?.shift_2_start ?? "", end: selectedOutlet?.shift_2_end ?? ""};
  const positions=useMemo(()=>["*",...new Set((data?.options.employees??[]).map((item)=>item.position).filter(Boolean))],[data]);
  function resetAssignment() {
    setAssignmentForm(emptyAssignment());
    setAssignmentDays([]);
    setEditingWorkDate("");
    setEditingAssignment(null);
    setAssignmentError("");
    setAssignmentFormOpen(false);
  }
  function resetRequirement(){setRequirementForm({id:"",outletId:"",shiftKey:"shift1",position:"*",minimum:"1"});setRequirementFormOpen(false);}
  async function submit(payload:Record<string,unknown>,onSuccess?:()=>void){setSaving(true);setError("");try{await adminPost(payload);await load();onSuccess?.();}catch(reason){setError(reason instanceof Error?reason.message:"Perubahan gagal disimpan.");}finally{setSaving(false);}}
  async function saveAssignment(event: FormEvent) {
    event.preventDefault();
    if (saving || !(editingAssignment ? editingWorkDate : assignmentDays.length)) return;
    setSaving(true);
    setAssignmentError("");
    setAssignmentMessage("");
    try {
      if (editingAssignment) {
        await adminPost({action:"assignment.save", ...assignmentForm, id:editingAssignment.id, workDate:editingWorkDate});
      } else {
        const { employeeId, outletId, reason } = assignmentForm;
        await adminPost({action:"assignment.create-many", employeeId, outletId, reason, days:assignmentDays});
      }
      setAssignmentMessage(editingAssignment ? "Jadwal diperbarui." : `Jadwal disimpan untuk ${assignmentDays.length} tanggal.`);
      resetAssignment();
      await load();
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
  async function saveBatchAssignment(updates: RosterDayUpdate[], reason: string) {
    if (!batchAssignment) return;
    const { target: { employeeId, outletId }, mode } = batchAssignment;
    await adminPost(mode === "delete"
      ? { action: "assignment.delete-many", employeeId, outletId, reason, selection: updates.map(({id, version}) => ({id, version})) }
      : { action: "assignment.update-many", employeeId, outletId, reason, updates });
    setBatchAssignment(null);
    setAssignmentMessage(`Jadwal ${mode === "delete" ? "dihapus" : "diperbarui"} untuk ${updates.length} tanggal.`);
    await load();
  }
  function saveRequirement(event:FormEvent){event.preventDefault();void submit({action:"requirement.save",...requirementForm,minimum:Number(requirementForm.minimum)},resetRequirement);}
  function openNewAssignment() {
    setSection("schedule");
    resetAssignment();
    setAssignmentMessage("");
    setAssignmentFormOpen(true);
  }
  function editAssignment(item: Assignment) {
    setSection("schedule");
    setAssignmentForm({employeeId:item.employeeId,outletId:item.outletId,shiftKey:item.shiftKey,kind:item.kind,reason:item.reason});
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
  function openNewRequirement(){setSection("staffing");setRequirementForm({id:"",outletId:"",shiftKey:"shift1",position:"*",minimum:"1"});setRequirementFormOpen(true);}
  function editRequirement(item:Requirement){setSection("staffing");setRequirementForm({id:item.id,outletId:item.outletId,shiftKey:item.shiftKey,position:item.position,minimum:String(item.minimum)});setRequirementFormOpen(true);}
  if(loading&&!data)return <section className="roster-panel roster-loading" aria-busy="true"><UiIcon name="refresh" size={20}/><p>Memuat roster…</p></section>;
  return <section className="roster-panel" aria-label="Pengelolaan roster">
    <AdminOverview title="Jadwal dan kapasitas"
      actions={<AdminRefreshButton label="Perbarui jadwal" loading={loading} onClick={() => void load()} />}
    >
      <div className="workflow-switch" role="group" aria-label="Bagian pengelolaan roster">
        <button type="button" aria-pressed={section==="schedule"} onClick={()=>setSection("schedule")}>Jadwal</button>
        <button type="button" aria-pressed={section==="staffing"} onClick={()=>setSection("staffing")}>Kebutuhan staf</button>
        <button type="button" aria-pressed={section==="swaps"} onClick={()=>setSection("swaps")}>Pertukaran{data?.pendingSwapCount?` (${data.pendingSwapCount})`:""}</button>
        <button type="button" aria-pressed={section==="history"} onClick={()=>setSection("history")}>Riwayat</button>
      </div>
      {(section === "schedule" || section === "staffing") && (
        <div className="section-toolbar roster-section-heading">
          <h3>{section === "schedule" ? "Jadwal" : "Kebutuhan staf"}</h3>
          {section === "schedule" && !assignmentFormOpen && !batchAssignment && <button className="primary-button" type="button" onClick={openNewAssignment}>Tambah jadwal</button>}
          {section === "staffing" && !requirementFormOpen && <button className="primary-button" type="button" onClick={openNewRequirement}>Tambah aturan</button>}
        </div>
      )}
      {error?<p className="form-error" role="alert">{error}</p>:null}
      <div className="roster-filters" role="group" aria-label="Filter jadwal">
        <label>Dari<input type="date" value={from} onChange={(e)=>setFrom(e.target.value)}/></label>
        <label>Sampai<input type="date" value={to} onChange={(e)=>setTo(e.target.value)}/></label>
        <label>Outlet<select value={outletFilter} onChange={(e)=>setOutletFilter(e.target.value)}><option value="">Semua outlet dalam cakupan</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      </div>
      <div className="admin-summary-grid" aria-label="Ringkasan jadwal">
        <AdminMetric label="Jadwal" value={data?.assignments.length ?? 0} icon="calendar" />
        <AdminMetric label="Kekurangan staf" value={data?.coverage.filter((item)=>item.deficit>0).length ?? 0} icon="shield" tone="warn" />
        <AdminMetric label="Menunggu persetujuan" value={data?.pendingSwapCount ?? 0} icon="refresh" />
      </div>
    </AdminOverview>
    {batchAssignment && <div hidden={section !== "schedule"}>
      <RosterBatchEditor key={`${batchAssignment.target.id}-${batchAssignment.mode}`} today={today} target={batchAssignment.target} mode={batchAssignment.mode}
        options={shiftOptions(outlets.find((outlet) => outlet.id === batchAssignment.target.outletId))}
        loadDays={loadSavedDays} onSave={saveBatchAssignment} onCancel={() => setBatchAssignment(null)} />
    </div>}
    {section==="schedule"?<>
      {assignmentMessage && <p className="roster-card" role="status">{assignmentMessage}</p>}
      {assignmentFormOpen?<form ref={assignmentFormRef} className="roster-card form-grid roster-edit-form" onSubmit={saveAssignment}><h3 tabIndex={-1}>{editingAssignment?"Ubah jadwal":"Tambah jadwal"}</h3>
        <label>Karyawan<select required value={assignmentForm.employeeId} onChange={(e)=>setAssignmentForm((current)=>({...current,employeeId:e.target.value}))}><option value="">Pilih karyawan</option>{employees.map((item)=><option key={item.id} value={item.id}>{item.name} · {item.position}</option>)}</select></label>
        <label>Outlet tugas<select required value={assignmentForm.outletId} onChange={(e)=>setAssignmentForm((current)=>({...current,outletId:e.target.value}))}><option value="">Pilih outlet</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {editingAssignment && <label>Status<select value={assignmentForm.kind} onChange={(e)=>setAssignmentForm((current)=>({...current,kind:e.target.value as Assignment["kind"]}))}><option value="work">Masuk kerja</option><option value="off">Libur terjadwal</option></select></label>}
        {editingAssignment && assignmentForm.kind === "work" && <>
          <label>Shift<select value={assignmentForm.shiftKey} onChange={(e)=>setAssignmentForm((current)=>({...current,shiftKey:e.target.value as Assignment["shiftKey"]}))}>
            <option value="shift1">{selectedOutlet?.shift_1_name || "Shift 1"}</option>
            <option value="shift2">{selectedOutlet?.shift_2_name || "Shift 2"}</option>
          </select></label>
          <label>Mulai<input type="time" value={shiftHours.start} disabled /></label>
          <label>Selesai<input type="time" value={shiftHours.end} disabled /></label>
        </>}
        {editingAssignment
          ? <label>Tanggal kerja<input required type="date" value={editingWorkDate} onChange={(e)=>setEditingWorkDate(e.target.value)}/></label>
          : <RosterDatePicker today={today} days={assignmentDays} onPick={pickAssignmentDay} options={shiftOptions(selectedOutlet)} />}
        <label className="roster-span">Alasan<input required value={assignmentForm.reason} maxLength={500} onChange={(e)=>setAssignmentForm((current)=>({...current,reason:e.target.value}))} placeholder={assignmentForm.kind==="off"?"Alasan libur terjadwal":"Penugasan lintas outlet, rotasi, atau perubahan"}/></label>
        {assignmentError && <p className="form-error roster-span" role="alert">{assignmentError}</p>}
        <div className="button-row roster-span"><button className="primary-button" disabled={saving || !(editingAssignment ? editingWorkDate : assignmentDays.length)} type="submit">Simpan jadwal</button><button className="ghost-button" disabled={saving} type="button" onClick={resetAssignment}>Batal</button></div>
      </form>:null}
      <div className="roster-card">{data?.assignments.length ? (
        <div className="table-wrap" role="region" aria-label="Daftar jadwal" tabIndex={0}>
          <table>
            <thead><tr><th>Karyawan / tanggal</th><th>Outlet</th><th>Jadwal</th><th>Alasan</th><th className="table-action">Aksi</th></tr></thead>
            <tbody>{data.assignments.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.employeeName ?? item.employeeId}</strong><small><time dateTime={item.workDate}>{formatDisplayDate(item.workDate)}</time></small></td>
                <td>{item.outletName ?? item.outletId}</td>
                <td><span className="badge roster-slot-badge" data-slot={item.kind === "off" ? "off" : item.shiftKey}>
                  {item.kind === "off" ? "Libur" : `${SHIFT_LABEL[item.shiftKey]} · ${item.start}–${item.end}`}
                </span></td>
                <td>{item.reason}</td>
                <td className="table-action"><div className="roster-actions">
                  <button className="ghost-button" type="button" disabled={saving || Boolean(batchAssignment)} onClick={() => editAssignment(item)}>Ubah</button>
                  <button className="ghost-button" type="button" disabled={saving || Boolean(batchAssignment)} onClick={() => openBatchAssignment(item, "update")}>Ubah beberapa tanggal</button>
                  <button className="ghost-button" type="button" disabled={saving || Boolean(batchAssignment)} onClick={() => {
                    const reason = window.prompt("Alasan penghapusan jadwal:");
                    if (reason) void submit({action: "assignment.delete", id: item.id, reason});
                  }}>Hapus</button>
                  <button className="ghost-button roster-delete-action" type="button" disabled={saving || Boolean(batchAssignment)} onClick={() => openBatchAssignment(item, "delete")}>Hapus beberapa tanggal</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : loading ? <p role="status">Memuat jadwal…</p> : <p className="empty-state">Belum ada jadwal pada periode ini.</p>}</div>
    </>:null}
    {section==="staffing"?<>
      {requirementFormOpen?<form ref={requirementFormRef} className="roster-card form-grid roster-edit-form" onSubmit={saveRequirement}><h3 tabIndex={-1}>{requirementForm.id?"Ubah aturan kebutuhan staf":"Tambah aturan kebutuhan staf"}</h3>
        <label>Outlet<select required value={requirementForm.outletId} onChange={(e)=>setRequirementForm((current)=>({...current,outletId:e.target.value}))}><option value="">Pilih outlet</option>{outlets.map((item)=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Shift<select value={requirementForm.shiftKey} onChange={(e)=>setRequirementForm((current)=>({...current,shiftKey:e.target.value as "shift1"|"shift2"}))}><option value="shift1">Shift 1</option><option value="shift2">Shift 2</option></select></label>
        <label>Posisi<select value={requirementForm.position} onChange={(e)=>setRequirementForm((current)=>({...current,position:e.target.value}))}>{positions.map((item)=><option key={item} value={item}>{item==="*"?"Semua posisi":item}</option>)}</select></label>
        <label>Minimum<input required type="number" min="0" max="999" value={requirementForm.minimum} onChange={(e)=>setRequirementForm((current)=>({...current,minimum:e.target.value}))}/></label>
        <div className="button-row roster-span"><button className="primary-button" disabled={saving} type="submit">Simpan aturan</button><button className="ghost-button" type="button" onClick={resetRequirement}>Batal</button></div>
      </form>:null}
      <div className="roster-grid">
        <div className="roster-card"><h3>Cakupan staf</h3>{data?.coverage.length ? <ul className="roster-list">{data.coverage.map((item)=><li className={item.deficit?"roster-alert":""} key={`${item.id}-${item.workDate}`}><strong>{item.workDate} · {SHIFT_LABEL[item.shiftKey]} · {item.position==="*"?"Semua posisi":item.position}</strong><span>{item.available} dari {item.minimum} tersedia · {item.approvedAbsences} absen disetujui{item.deficit?` · kurang ${item.deficit}`:" · terpenuhi"}</span></li>)}</ul> : <p className="empty-state">Belum ada aturan minimum staf.</p>}</div>
        <div className="roster-card"><h3>Aturan aktif</h3>{data?.requirements.length ? <ul className="roster-list">{data.requirements.map((item)=><li key={item.id}><span>{SHIFT_LABEL[item.shiftKey]} · {item.position==="*"?"Semua posisi":item.position} · minimum {item.minimum}</span><div className="roster-actions"><button className="ghost-button" type="button" onClick={()=>editRequirement(item)}>Ubah</button><button className="ghost-button" type="button" onClick={()=>void submit({action:"requirement.delete",id:item.id})}>Hapus</button></div></li>)}</ul> : <p className="empty-state">Belum ada aturan.</p>}</div>
      </div>
    </>:null}
    {section==="swaps"?<div className="roster-card"><h3>Pertukaran ({data?.pendingSwapCount??0} menunggu)</h3>{data?.swaps.length?<div className="table-wrap" role="region" aria-label="Daftar pertukaran shift" tabIndex={0}><table><thead><tr><th>Pemohon</th><th>Rekan</th><th>Status</th><th>Alasan</th><th className="table-action">Aksi</th></tr></thead><tbody>{data.swaps.map((item)=><tr key={item.id}><td>{item.requesterName}</td><td>{item.counterpartName}</td><td>{SWAP_STATUS[item.status]??item.status}</td><td>{item.reason}</td><td className="table-action">{item.status==="accepted"?<div className="roster-actions"><button className="primary-button" type="button" onClick={()=>{const reason=window.prompt("Catatan persetujuan:","Pertukaran sesuai kebutuhan operasional.");if(reason!==null)void submit({action:"swap.approve",swapId:item.id,reason});}}>Setujui</button><button className="ghost-button" type="button" onClick={()=>{const reason=window.prompt("Alasan penolakan:");if(reason)void submit({action:"swap.reject",swapId:item.id,reason});}}>Tolak</button></div>:"—"}</td></tr>)}</tbody></table></div>:<p className="empty-state">Belum ada permintaan pertukaran.</p>}</div>:null}
    {section==="history"?<div className="roster-card"><h3>Riwayat perubahan</h3>{data?.history.length?<ul className="roster-list">{data.history.map((item)=><li key={item.id}><strong>{item.work_date} · {item.employee_name} · {HISTORY_ACTION[item.action??""]??item.action}</strong><span>{item.reason} · {ACTOR_LABEL[item.actor_type??""]??item.actor_type} · {item.created_at}</span></li>)}</ul>:<p className="empty-state">Belum ada perubahan pada periode ini.</p>}</div>:null}
  </section>;
}

export function RosterEmployeePanel(){
  const [from,setFrom]=useState(today);const [to,setTo]=useState(plusDays(today,30));const [data,setData]=useState<EmployeeData|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState("");const [form,setForm]=useState({assignmentId:"",counterpartAssignmentId:"",reason:""});
  const load=useCallback(()=>mobileFetch(`/api/v1/mobile/roster?${new URLSearchParams({from,to})}`).then((payload)=>{setData(payload);setError("");}).catch((reason)=>setError(reason instanceof Error?reason.message:"Jadwal gagal dimuat.")).finally(()=>setLoading(false)),[from,to]);
  useEffect(()=>{void load();const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void load();},30_000);const visible=()=>{if(document.visibilityState==="visible")void load();};document.addEventListener("visibilitychange",visible);return()=>{window.clearInterval(timer);document.removeEventListener("visibilitychange",visible);};},[load]);
  async function act(payload:Record<string,unknown>){setError("");try{await mobileFetch("/api/v1/mobile/roster",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});setForm({assignmentId:"",counterpartAssignmentId:"",reason:""});await load();}catch(reason){setError(reason instanceof Error?reason.message:"Permintaan gagal.");}}
  const counterpart=data?.counterparts.find((item)=>item.id===form.counterpartAssignmentId);
  return <section className="roster-panel roster-employee" aria-label="Jadwal kerja saya"><div className="section-toolbar roster-toolbar"><h2 className="section-heading">Jadwal</h2><button className="secondary-button roster-icon-button" type="button" onClick={()=>void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>{error?<p className="form-error" role="alert">{error}</p>:null}
    <div className="roster-filters"><label>Dari<input type="date" value={from} onChange={(e)=>setFrom(e.target.value)}/></label><label>Sampai<input type="date" value={to} onChange={(e)=>setTo(e.target.value)}/></label></div>
    <div className="roster-metrics" aria-label="Ringkasan jadwal"><article><span><UiIcon name="calendar" size={18}/></span><div><small>Jadwal</small><strong>{data?.assignments.length??0}</strong></div></article><article><span><UiIcon name="refresh" size={18}/></span><div><small>Pertukaran</small><strong>{data?.swaps.length??0}</strong></div></article><article><span><UiIcon name="bell" size={18}/></span><div><small>Perubahan</small><strong>{data?.changes.length??0}</strong></div></article></div>
    {data?.changes.length?<div className="roster-card roster-notices" aria-live="polite"><h3>Perubahan jadwal</h3><ul className="roster-list">{data.changes.map((item)=><li key={item.id}><div><strong>{item.workDate} · {HISTORY_ACTION[item.action]??"Jadwal berubah"}</strong><span>{item.reason} · {new Intl.DateTimeFormat("id-ID",{dateStyle:"medium",timeStyle:"short"}).format(new Date(item.createdAt))}</span></div></li>)}</ul></div>:null}
    {loading&&!data?<p>Memuat jadwal…</p>:<div className="roster-card"><h3>Jadwal</h3>{data?.assignments.length?<ul className="roster-schedule">{data.assignments.map((item)=><li key={item.id}><time>{item.workDate}</time><strong>{item.kind==="off"?"Libur terjadwal":`${item.start}–${item.end}`}</strong><span>{item.outletName??item.outletId} · {SHIFT_LABEL[item.shiftKey]}</span></li>)}</ul>:<p>Belum ada jadwal pada periode ini.</p>}</div>}
    <form className="roster-card form-grid" onSubmit={(event)=>{event.preventDefault();if(counterpart)void act({action:"swap.create",assignmentId:form.assignmentId,counterpartAssignmentId:counterpart.id,counterpartEmployeeId:counterpart.employeeId,reason:form.reason});}}><h3>Ajukan pertukaran</h3><label>Jadwal saya<select required value={form.assignmentId} onChange={(e)=>setForm({...form,assignmentId:e.target.value})}><option value="">Pilih jadwal</option>{data?.assignments.filter((item)=>item.kind==="work").map((item)=><option key={item.id} value={item.id}>{item.workDate} · {item.start}–{item.end}</option>)}</select></label><label>Jadwal rekan<select required value={form.counterpartAssignmentId} onChange={(e)=>setForm({...form,counterpartAssignmentId:e.target.value})}><option value="">Pilih rekan dan jadwal</option>{data?.counterparts.map((item)=><option key={item.id} value={item.id}>{item.employeeName} · {item.workDate} · {item.start}–{item.end}</option>)}</select></label><label className="roster-span">Alasan<input required maxLength={500} value={form.reason} onChange={(e)=>setForm({...form,reason:e.target.value})}/></label><button className="primary-button roster-span" type="submit">Kirim ke rekan</button></form>
    <div className="roster-card"><h3>Permohonan</h3>{data?.swaps.length?<ul className="roster-list">{data.swaps.map((item)=><li key={item.id}><div><strong>{item.requesterName} ↔ {item.counterpartName}</strong><span>{item.reason} · {SWAP_STATUS[item.status]??item.status}</span></div><div className="roster-actions">{item.status==="pending_counterpart"&&item.counterpartEmployeeId===data.viewerEmployeeId?<><button className="primary-button" type="button" onClick={()=>void act({action:"swap.accept",swapId:item.id})}>Terima</button><button className="ghost-button" type="button" onClick={()=>void act({action:"swap.reject",swapId:item.id})}>Tolak</button></>:null}{(item.status==="pending_counterpart"||item.status==="accepted")&&item.requesterEmployeeId===data.viewerEmployeeId?<button className="ghost-button" type="button" onClick={()=>void act({action:"swap.cancel",swapId:item.id})}>Batalkan</button>:null}</div></li>)}</ul>:<p>Belum ada permohonan pertukaran.</p>}</div>
  </section>;
}
