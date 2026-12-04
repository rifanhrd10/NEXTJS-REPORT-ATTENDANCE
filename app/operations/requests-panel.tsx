"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AdminMasterData } from "../../db/attendance-store";
import type { PayrollApprovalScope } from "./payroll-panel";
import { outletShift, shiftKeys, shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, formatDisplayDateRange, shiftDate, zonedInstant } from "./time";
import { UiIcon } from "../ui-icon";
import { AdminMetric } from "./admin-overview";
import "./requests-panel.css";

type RequestItem = {
  id:string; employeeId:string; employeeName:string; outletId:string;
  kind:"leave"|"permission"|"sick"|"correction"; startDate:string; endDate:string;
  reason:string; paid:boolean; status:"pending"|"approved"|"rejected"|"cancelled";
  hasAttachment:boolean; attachmentName:string|null; decisionNote:string|null;
  chargedDays:number; createdAt:string;
};
type Balance = { id:string; kind:"leave"|"permission"|"sick"; grantedDays:number; remainingDays:number; validFrom:string; expiresOn:string; note:string };
type Delegation = { id:string; principalAdminId:string; delegateAdminId:string; outletId:string; validFrom:string; validTo:string; reason:string };
type Master = Pick<AdminMasterData, "employees" | "admins" | "outlets">;
type ApiError = { error?:string|{message?:string} };
type CorrectionOption = { employeeId:string; outletId:string; workDate:string; shiftKey:ShiftKey; kind:"work"; start:string; end:string; timezone:string };
const LABEL:Record<string,string> = { leave:"Cuti",permission:"Izin",sick:"Sakit",correction:"Koreksi absensi",pending:"Menunggu",approved:"Disetujui",rejected:"Ditolak",cancelled:"Dibatalkan" };

async function jsonRequest(url:string, init?:RequestInit, mobile=false) {
  let response = await fetch(url,{...init,credentials:"include"});
  if (mobile && response.status === 401) {
    const refreshed = await fetch("/api/v1/mobile/auth/refresh",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});
    if (refreshed.ok) response = await fetch(url,{...init,credentials:"include"});
  }
  const data = await response.json().catch(() => ({})) as ApiError & Record<string,unknown>;
  if (!response.ok) throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Permintaan gagal diproses.");
  return data;
}

function today() { return new Date().toISOString().slice(0,10); }
function inDays(days:number) { const value=new Date(); value.setUTCDate(value.getUTCDate()+days); return value.toISOString().slice(0,10); }

async function loadRequests(query: string, requestIds?: string[]) {
  if (!requestIds) {
    const payload = await jsonRequest(query);
    return (payload.requests as RequestItem[] | undefined) ?? [];
  }
  const batches: Array<Promise<Record<string, unknown>>> = [];
  for (let offset = 0; offset < requestIds.length; offset += 100) {
    const ids = requestIds.slice(offset, offset + 100).join(",");
    batches.push(jsonRequest(`${query}&status=pending&requestIds=${encodeURIComponent(ids)}`));
  }
  return (await Promise.all(batches)).flatMap((payload) => (payload.requests as RequestItem[] | undefined) ?? []);
}

export function RequestsAdminPanel({ initialDate, payrollReview, onBackToPayroll }: {
  initialDate: string; payrollReview?: PayrollApprovalScope; onBackToPayroll?: () => void;
}) {
  const [requests,setRequests]=useState<RequestItem[]>([]);
  const [master,setMaster]=useState<Master>({employees:[],admins:[],outlets:[]});
  const [error,setError]=useState("");
  const [rangeOffset,setRangeOffset]=useState(0);
  const [message,setMessage]=useState("");
  const [loading,setLoading]=useState(true);
  const [decisionNotes,setDecisionNotes]=useState<Record<string,string>>({});
  const [paid,setPaid]=useState<Record<string,boolean>>({});
  const [delegations,setDelegations]=useState<Delegation[]>([]);
  const [adminBalances,setAdminBalances]=useState<Balance[]>([]);
  const grantingBalance = useRef(false);
  const [savingBalance, setSavingBalance] = useState(false);
  const balanceRequest = useRef(0);
  const [adminFiles,setAdminFiles]=useState<Record<string,File|null>>({});
  const [workflow,setWorkflow]=useState<"approvals"|"balances"|"delegations">("approvals");
  const [compose,setCompose]=useState<"leave"|"permission"|"sick"|"correction"|null>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [create,setCreate]=useState({employeeId:"",kind:"leave",startDate:initialDate,endDate:initialDate,reason:"",paid:false});
  const [correction,setCorrection]=useState({employeeId:"",outletId:"",shiftKey:"shift1" as ShiftKey,workDate:initialDate,checkIn:"",checkOut:"",reason:""});
  const [grant,setGrant]=useState({employeeId:"",kind:"leave",days:"",validFrom:initialDate,expiresOn:shiftDate(initialDate,365),note:""});
  const [delegation,setDelegation]=useState({principalAdminId:"",delegateAdminId:"",outletId:"",validFrom:initialDate,validTo:shiftDate(initialDate,30),reason:"Pengganti penyetuju sementara"});

  const activeEmployees = master.employees.filter(({status}) => status === "Aktif");
  const activeOutlets = master.outlets.filter(({status}) => status === "Aktif");
  const activeAdmins = master.admins.filter(({status}) => status === "Aktif");
  const grantEmployeeId = activeEmployees.some(({id}) => id === grant.employeeId) ? grant.employeeId : "";
  const from = payrollReview?.dateFrom ?? inDays(-90 + rangeOffset);
  const to = payrollReview?.dateTo ?? inDays(275 + rangeOffset);
  const requestQuery = `/api/operations/requests?from=${from}&to=${to}`;

  const load=useCallback(()=>Promise.all([
    loadRequests(requestQuery, payrollReview?.requestIds),
    jsonRequest("/api/master"),
    jsonRequest("/api/operations/requests/delegations"),
  ]).then(([requestItems,masterData,delegationData])=>{
    setRequests(requestItems);
    setMaster({employees:(masterData.employees as Master["employees"])??[],admins:(masterData.admins as Master["admins"])??[],outlets:(masterData.outlets as Master["outlets"])??[]});
    setDelegations((delegationData.delegations as Delegation[])??[]);
    setError("");
  }).catch((value)=>setError(value instanceof Error?value.message:"Gagal memuat permohonan.")).finally(()=>setLoading(false)),[requestQuery, payrollReview]);
  useEffect(()=>{ void load(); },[load]);

  async function mutate(body:Record<string,unknown>,success="Perubahan tersimpan.") {
    setError(""); setMessage("");
    try { await jsonRequest("/api/operations/requests",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); setMessage(success); await load(); return true; }
    catch(value) { setError(value instanceof Error?value.message:"Perubahan gagal."); return false; }
  }
  async function createRequest(event:FormEvent) {
    event.preventDefault();
    if(await mutate({action:"create",...create},`${LABEL[create.kind]} berhasil diajukan.`)) setCompose(null);
  }
  async function createCorrection(event:FormEvent) {
    event.preventDefault();
    const outlet=activeOutlets.find(item=>item.id===correction.outletId);
    const shift=outletShift(outlet?.shifts,correction.shiftKey);
    if(!outlet||!shift){setError("Pilih outlet dan shift yang valid.");return;}
    const timezone=outlet.timezone??"Asia/Jakarta";
    const records:Array<Record<string,unknown>>=[];
    if(correction.checkIn) records.push({outletId:outlet.id,shiftKey:correction.shiftKey,type:"Masuk",time:new Date(zonedInstant(correction.workDate,correction.checkIn,timezone)).toISOString()});
    if(correction.checkOut){const date=shift.end<=shift.start?shiftDate(correction.workDate,1):correction.workDate;records.push({outletId:outlet.id,shiftKey:correction.shiftKey,type:"Pulang",time:new Date(zonedInstant(date,correction.checkOut,timezone)).toISOString()});}
    if(!records.length){setError("Isi jam masuk atau jam pulang koreksi.");return;}
    if(await mutate({action:"create",employeeId:correction.employeeId,kind:"correction",startDate:correction.workDate,endDate:correction.workDate,reason:correction.reason,paid:false,records},"Koreksi absensi berhasil diajukan.")) setCompose(null);
  }
  async function decide(item:RequestItem,decision:"approve"|"reject") {
    await mutate({action:"decide",requestId:item.id,decision,decisionNote:decisionNotes[item.id]??"Ditinjau dan diputuskan admin",paid:paid[item.id]??item.paid});
  }
  async function grantBalance(event:FormEvent) {
    event.preventDefault();
    if (grantingBalance.current) return;
    grantingBalance.current = true;
    setSavingBalance(true);
    setError(""); setMessage("");
    try { await jsonRequest("/api/operations/requests/balances",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...grant,days:Number(grant.days)})}); await loadAdminBalances(grant.employeeId); setMessage("Saldo bertanggal ditambahkan."); }
    catch(value) { setError(value instanceof Error?value.message:"Gagal menambah saldo."); }
    finally { grantingBalance.current = false; setSavingBalance(false); }
  }
  async function addDelegation(event:FormEvent) {
    event.preventDefault(); setError(""); setMessage("");
    try { await jsonRequest("/api/operations/requests/delegations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"create",...delegation})}); await load(); setMessage("Pengganti penyetuju ditambahkan."); }
    catch(value) { setError(value instanceof Error?value.message:"Gagal menambah pengganti."); }
  }
  async function loadAdminBalances(employeeId:string) {
    const request = ++balanceRequest.current;
    setGrant(current=>({...current,employeeId}));
    setAdminBalances([]);
    if (!employeeId) return;
    try {
      const data = await jsonRequest(`/api/operations/requests/balances?employeeId=${encodeURIComponent(employeeId)}&asOf=${today()}`);
      if (request === balanceRequest.current) setAdminBalances((data.balances as Balance[]) ?? []);
    } catch (value) {
      if (request === balanceRequest.current) setError(value instanceof Error ? value.message : "Gagal memuat saldo.");
    }
  }
  async function deleteDelegation(delegationId:string) {
    setError(""); setMessage("");
    try{await jsonRequest("/api/operations/requests/delegations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"delete",delegationId})});await load();setMessage("Pengganti penyetuju dihapus.");}catch(value){setError(value instanceof Error?value.message:"Gagal menghapus pengganti.");}
  }
  async function uploadAdminAttachment(requestIdValue:string) {
    const file=adminFiles[requestIdValue];if(!file)return;
    setError(""); setMessage("");
    try{const response=await fetch(`/api/operations/requests/${requestIdValue}/attachment`,{method:"PUT",credentials:"include",headers:{"Content-Type":file.type,"X-File-Name":file.name},body:file});if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Unggah gagal.");}await load();setMessage("Lampiran berhasil diunggah.");}catch(value){setError(value instanceof Error?value.message:"Unggah gagal.");}
  }
  async function deleteAdminAttachment(requestIdValue:string) {
    setError(""); setMessage("");
    try{const response=await fetch(`/api/operations/requests/${requestIdValue}/attachment`,{method:"DELETE",credentials:"include"});if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Hapus lampiran gagal.");}await load();setMessage("Lampiran dihapus.");}catch(value){setError(value instanceof Error?value.message:"Hapus lampiran gagal.");}
  }
  function openRequest(kind:"leave"|"permission"|"sick"|"correction") {
    setError(""); setMessage(""); setCompose(kind);
    if(kind==="correction") setCorrection({employeeId:"",outletId:"",shiftKey:"shift1",workDate:initialDate,checkIn:"",checkOut:"",reason:""});
    else setCreate({employeeId:"",kind,startDate:initialDate,endDate:initialDate,reason:"",paid:false});
  }
  const pending=requests.filter(item=>item.status==="pending");
  const pendingWithAttachment=pending.filter(item=>item.hasAttachment);
  return <section className="requests-panel" aria-label="Permohonan karyawan">
    <div className="requests-panel__toolbar">
      <div className="workflow-switch" role="group" aria-label="Bagian pengelolaan permohonan">
        <button type="button" aria-pressed={workflow==="approvals"} onClick={()=>setWorkflow("approvals")}>Persetujuan</button>
        <button type="button" aria-pressed={workflow==="balances"} onClick={()=>setWorkflow("balances")}>Saldo</button>
        <button type="button" aria-pressed={workflow==="delegations"} onClick={()=>setWorkflow("delegations")}>Pengganti penyetuju</button>
      </div>
      {onBackToPayroll && <button type="button" className="secondary-button" onClick={onBackToPayroll}>Kembali ke penggajian</button>}
    </div>
      {error?<p className="requests-panel__error" role="alert">{error}</p>:null}{message?<p className="requests-panel__success" role="status">{message}</p>:null}
      {workflow==="approvals" && <>
        {payrollReview ? <div className="report-period" aria-label="Periode payroll">
          <div><span>Payroll · {payrollReview.outletName}</span><strong>{formatDisplayDateRange(from, to)}</strong></div>
        </div> : <>
          <div className="report-period" role="group" aria-label="Periode permohonan">
            <button className="period-step" aria-label="Periode sebelumnya" onClick={()=>setRangeOffset(value=>value-365)} type="button">‹</button>
            <div aria-live="polite"><span>Periode permohonan</span><strong>{formatDisplayDateRange(from, to)}</strong></div>
            <button className="period-step" aria-label="Periode berikutnya" onClick={()=>setRangeOffset(value=>value+365)} type="button">›</button>
          </div>
          <div className="admin-summary-grid">
            <AdminMetric label="Menunggu" value={pending.length} icon="clock" tone="warn" />
            <AdminMetric label="Disetujui" value={requests.filter(item=>item.status==="approved").length} icon="check" tone="good" />
            <AdminMetric label="Total" value={requests.length} icon="file" />
          </div>
        </>}
      </>}

    {workflow==="approvals"?<>
      {!compose?<div className="requests-panel__actions requests-panel__create-actions" role="group" aria-label="Pengajuan untuk karyawan"><span>Ajukan untuk karyawan</span>{(["leave","permission","sick"] as const).map(kind=><button className="secondary-button" type="button" key={kind} onClick={()=>openRequest(kind)}>Ajukan {LABEL[kind].toLowerCase()}</button>)}<button className="secondary-button" type="button" onClick={()=>openRequest("correction")}>Koreksi absensi</button></div>:null}
      {compose?<section className="requests-panel__card"><h3>{compose==="correction"?"Ajukan koreksi absensi":`Ajukan ${LABEL[compose].toLowerCase()}`}</h3>
        {compose==="correction"?<form className="requests-panel__form" onSubmit={createCorrection}>
          <label>Karyawan<select autoFocus required value={activeEmployees.some(({id}) => id === correction.employeeId) ? correction.employeeId : ""} onChange={e=>setCorrection({...correction,employeeId:e.target.value})}><option value="">Pilih karyawan</option>{activeEmployees.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Outlet<select required value={activeOutlets.some(({id}) => id === correction.outletId) ? correction.outletId : ""} onChange={e=>setCorrection({...correction,outletId:e.target.value})}><option value="">Pilih outlet kerja</option>{activeOutlets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Shift<select value={correction.shiftKey} onChange={e=>setCorrection({...correction,shiftKey:e.target.value as ShiftKey})}>{shiftKeys.map(key=><option key={key} value={key}>{shiftLabels[key]}</option>)}</select></label>
          <label>Tanggal kerja<input type="date" required value={correction.workDate} onChange={e=>setCorrection({...correction,workDate:e.target.value})}/></label><label>Jam masuk<input type="time" value={correction.checkIn} onChange={e=>setCorrection({...correction,checkIn:e.target.value})}/></label><label>Jam pulang<input type="time" value={correction.checkOut} onChange={e=>setCorrection({...correction,checkOut:e.target.value})}/></label><label>Alasan<textarea required minLength={8} value={correction.reason} onChange={e=>setCorrection({...correction,reason:e.target.value})}/></label><div className="requests-panel__actions"><button className="primary-button" type="submit">Ajukan koreksi</button><button className="ghost-button" onClick={()=>setCompose(null)} type="button">Batal</button></div>
        </form>:<form className="requests-panel__form" onSubmit={createRequest}>
          <label>Karyawan<select autoFocus required value={activeEmployees.some(({id}) => id === create.employeeId) ? create.employeeId : ""} onChange={e=>setCreate({...create,employeeId:e.target.value})}><option value="">Pilih karyawan</option>{activeEmployees.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label>Tanggal awal<input type="date" required value={create.startDate} onChange={e=>setCreate({...create,startDate:e.target.value})}/></label><label>Tanggal akhir<input type="date" required value={create.endDate} onChange={e=>setCreate({...create,endDate:e.target.value})}/></label>
          <label>Alasan<textarea required minLength={8} value={create.reason} onChange={e=>setCreate({...create,reason:e.target.value})}/></label><label><input type="checkbox" checked={create.paid} onChange={e=>setCreate({...create,paid:e.target.checked})}/> Ajukan sebagai berbayar</label><div className="requests-panel__actions"><button className="primary-button" type="submit">Ajukan {LABEL[compose].toLowerCase()}</button><button className="ghost-button" onClick={()=>setCompose(null)} type="button">Batal</button></div>
        </form>}
      </section>:null}
      <section className="requests-panel__card">
        <h3>Menunggu keputusan</h3>
        {loading ? <p role="status">Memuat…</p> : pending.length === 0 ? <p className="empty-state">Tidak ada permohonan yang perlu diputuskan.</p> :
          <div className="table-wrap" role="region" aria-label="Antrean keputusan" tabIndex={0}>
            <table className="request-queue">
              <thead><tr><th>Pemohon</th><th>Jenis</th><th>Periode</th><th>Status</th><th className="table-action">Aksi</th></tr></thead>
              <tbody>{pending.map((item) => {
                const isOpen = reviewId === item.id;
                const period = formatDisplayDateRange(item.startDate, item.endDate);
                const outletName = master.outlets.find(outlet => outlet.id === item.outletId)?.name ?? item.outletId;
                return <Fragment key={item.id}>
                  <tr>
                    <td><div className="employee-identity"><span className="employee-initials">{item.employeeName.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("")}</span><div><strong>{item.employeeName}</strong><small>{outletName}</small><small className="request-queue__mobile">{LABEL[item.kind]} · {period}</small></div></div></td>
                    <td>{LABEL[item.kind]}</td>
                    <td>{period}</td>
                    <td><span className="requests-panel__badge requests-panel__badge--pending">Menunggu</span></td>
                    <td className="table-action"><button className="secondary-button" type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Tutup tinjauan" : "Tinjau"} ${item.employeeName}`} onClick={() => setReviewId(isOpen ? null : item.id)}>{isOpen ? "Tutup" : "Tinjau"}<UiIcon name={isOpen ? "chevron-down" : "chevron-right"} size={16} /></button></td>
                  </tr>
                  {isOpen && <tr className="request-queue__review"><td colSpan={5}><article className="requests-panel__item">
            <p><strong>Alasan</strong>{item.reason}</p>
            {item.hasAttachment && <a href={`/api/operations/requests/${item.id}/attachment`}>Unduh {item.attachmentName ?? "lampiran"}</a>}
            <div className="requests-panel__form">
              <label>Catatan keputusan<textarea value={decisionNotes[item.id] ?? ""} onChange={e => setDecisionNotes({...decisionNotes, [item.id]: e.target.value})} placeholder="Minimal 4 karakter" /></label>
              {item.kind !== "correction" && <label><input type="checkbox" checked={paid[item.id] ?? item.paid} onChange={e => setPaid({...paid, [item.id]: e.target.checked})} /> Setujui berbayar (memotong saldo)</label>}
            </div>
            <div className="requests-panel__actions">
              <button className="primary-button" onClick={() => void decide(item, "approve")} type="button">Setujui</button>
              <button className="mini-button danger" onClick={() => void decide(item, "reject")} type="button">Tolak</button>
              <button className="ghost-button" onClick={() => void mutate({action:"cancel", requestId:item.id})} type="button">Batalkan</button>
            </div>
                  </article></td></tr>}
                </Fragment>;
              })}</tbody>
            </table>
          </div>}
      </section>
      {pending.length>0?<section className="requests-panel__card"><h3>Lampiran permohonan</h3>{pending.filter(item=>!item.hasAttachment).map(item=><div className="requests-panel__actions" key={`admin-upload-${item.id}`}><span>{item.employeeName} · {LABEL[item.kind]} {item.startDate}</span><input accept="application/pdf,image/jpeg,image/png" type="file" aria-label={`Lampiran ${item.employeeName} · ${LABEL[item.kind]} ${item.startDate}`} onChange={event=>setAdminFiles({...adminFiles,[item.id]:event.target.files?.[0]??null})}/><button className="secondary-button" disabled={!adminFiles[item.id]} onClick={()=>void uploadAdminAttachment(item.id)} type="button">Unggah</button></div>)}{pendingWithAttachment.length>0?<RequestList requests={pendingWithAttachment} attachmentBase="/api/operations/requests" onDeleteAttachment={id=>void deleteAdminAttachment(id)}/>:null}</section>:null}
      <section className="requests-panel__card"><h3>Riwayat keputusan</h3><RequestList requests={requests.filter(x=>x.status!=="pending")} attachmentBase="/api/operations/requests" onDeleteAttachment={id=>void deleteAdminAttachment(id)}/></section>
    </>:null}
    {workflow==="balances"?<section className="requests-panel__card"><h3>Saldo karyawan</h3><form onSubmit={grantBalance}><fieldset className="requests-panel__form requests-panel__balance-fields" disabled={savingBalance} aria-label="Tambah saldo karyawan" aria-busy={savingBalance}>
      <label>Karyawan<select required value={grantEmployeeId} onChange={e=>void loadAdminBalances(e.target.value)}><option value="">Pilih karyawan</option>{activeEmployees.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Jenis<select value={grant.kind} onChange={e=>setGrant({...grant,kind:e.target.value})}><option value="leave">Cuti</option><option value="permission">Izin</option><option value="sick">Sakit</option></select></label><label>Hari<input type="number" min="1" required value={grant.days} onChange={e=>setGrant({...grant,days:e.target.value})}/></label><label>Berlaku mulai<input type="date" required value={grant.validFrom} onChange={e=>setGrant({...grant,validFrom:e.target.value})}/></label><label>Kedaluwarsa<input type="date" required value={grant.expiresOn} onChange={e=>setGrant({...grant,expiresOn:e.target.value})}/></label><label>Catatan<input required minLength={4} value={grant.note} onChange={e=>setGrant({...grant,note:e.target.value})}/></label>{grantEmployeeId && adminBalances.length?<div className="requests-panel__balance">{adminBalances.map(item=><div key={item.id}><strong>{LABEL[item.kind]} {item.remainingDays}/{item.grantedDays}</strong><small>{item.validFrom} – {item.expiresOn}</small></div>)}</div>:null}<button className="primary-button" type="submit">Tambah saldo</button>
    </fieldset></form></section>:null}
    {workflow==="delegations"?<div className="requests-panel__grid"><section className="requests-panel__card"><h3>Pengganti penyetuju</h3><form className="requests-panel__form" onSubmit={addDelegation}>
      <label>Admin utama<select required value={activeAdmins.some(({id}) => id === delegation.principalAdminId) ? delegation.principalAdminId : ""} onChange={e=>setDelegation({...delegation,principalAdminId:e.target.value})}><option value="">Pilih admin</option>{activeAdmins.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Admin pengganti<select required value={activeAdmins.some(({id}) => id === delegation.delegateAdminId) ? delegation.delegateAdminId : ""} onChange={e=>setDelegation({...delegation,delegateAdminId:e.target.value})}><option value="">Pilih admin</option>{activeAdmins.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Outlet<select required value={activeOutlets.some(({id}) => id === delegation.outletId) ? delegation.outletId : ""} onChange={e=>setDelegation({...delegation,outletId:e.target.value})}><option value="">Pilih outlet</option>{activeOutlets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label>Mulai<input type="date" value={delegation.validFrom} onChange={e=>setDelegation({...delegation,validFrom:e.target.value})}/></label><label>Selesai<input type="date" value={delegation.validTo} onChange={e=>setDelegation({...delegation,validTo:e.target.value})}/></label><label>Alasan<input required minLength={8} value={delegation.reason} onChange={e=>setDelegation({...delegation,reason:e.target.value})}/></label><button className="primary-button" type="submit">Simpan pengganti</button>
    </form></section><section className="requests-panel__card"><h3>Pengganti aktif dan terjadwal</h3>{delegations.length?<div className="requests-panel__list">{delegations.map(item=><article className="requests-panel__item" key={item.id}><p>{master.outlets.find(outlet=>outlet.id===item.outletId)?.name??item.outletId} · {formatDisplayDateRange(item.validFrom, item.validTo)}</p><p className="requests-panel__muted">{master.admins.find(admin=>admin.id===item.principalAdminId)?.name??item.principalAdminId} → {master.admins.find(admin=>admin.id===item.delegateAdminId)?.name??item.delegateAdminId} · {item.reason}</p><button className="ghost-button" onClick={()=>void deleteDelegation(item.id)} type="button">Hapus pengganti</button></article>)}</div>:<p className="empty-state">Belum ada pengganti penyetuju.</p>}</section></div>:null}
  </section>;
}

function RequestList({requests,attachmentBase,onCancel,onDeleteAttachment}:{requests:RequestItem[];attachmentBase:string;onCancel?:(id:string)=>void;onDeleteAttachment?:(id:string)=>void}) {
  if (!requests.length) return <p className="empty-state">Belum ada permohonan.</p>;
  return <div className="requests-panel__list">{requests.map(item=><article className="requests-panel__item" key={item.id}><header><strong>{LABEL[item.kind]} · {formatDisplayDateRange(item.startDate, item.endDate)}</strong><span className={`requests-panel__badge requests-panel__badge--${item.status}`}>{LABEL[item.status]}</span></header><p>{item.reason}</p><p className="requests-panel__muted">{item.paid?`Berbayar · ${item.chargedDays} hari kerja dibebankan`:"Tidak berbayar"}{item.decisionNote?` · ${item.decisionNote}`:""}</p><div className="requests-panel__actions">{item.hasAttachment?<a href={`${attachmentBase}/${item.id}/attachment`}>Unduh lampiran</a>:null}{item.hasAttachment&&item.status==="pending"&&onDeleteAttachment?<button className="ghost-button" onClick={()=>onDeleteAttachment(item.id)} type="button">Hapus lampiran</button>:null}{item.status==="pending"&&onCancel?<button className="ghost-button" onClick={()=>onCancel(item.id)} type="button">Batalkan</button>:null}</div></article>)}</div>;
}

export function RequestsEmployeePanel() {
  const [requests,setRequests]=useState<RequestItem[]>([]);
  const [balances,setBalances]=useState<Balance[]>([]);
  const [correctionOptions,setCorrectionOptions]=useState<CorrectionOption[]>([]);
  const [error,setError]=useState("");
  const [rangeOffset,setRangeOffset]=useState(0);
  const [loading,setLoading]=useState(true);
  const [form,setForm]=useState({kind:"leave",startDate:today(),endDate:today(),reason:""});
  const [correction,setCorrection]=useState({workDate:"",checkIn:"",checkOut:"",reason:""});
  const [files,setFiles]=useState<Record<string,File|null>>({});
  const from = inDays(-180 + rangeOffset);
  const to = inDays(185 + rangeOffset);
  const load=useCallback(()=>jsonRequest(`/api/v1/mobile/requests?${new URLSearchParams({from,to})}`,undefined,true).then((data)=>{
    setRequests((data.requests as RequestItem[])??[]);
    setBalances((data.balances as Balance[])??[]);
    const options=(data.correctionOptions as CorrectionOption[])??[];
    setCorrectionOptions(options);
    setCorrection((current)=>({...current,workDate:options.some((item)=>item.workDate===current.workDate)?current.workDate:options[0]?.workDate??""}));
    setError("");
  }).catch((value)=>setError(value instanceof Error?value.message:"Gagal memuat permohonan.")).finally(()=>setLoading(false)),[from,to]);
  useEffect(()=>{void load();},[load]);
  async function createRequest(event:FormEvent){
    event.preventDefault();setError("");
    try{await jsonRequest("/api/v1/mobile/requests",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"create",...form})},true);setForm({...form,reason:""});await load();}
    catch(value){setError(value instanceof Error?value.message:"Gagal membuat permohonan.");}
  }
  async function createCorrection(event:FormEvent){
    event.preventDefault();setError("");
    const assignment=correctionOptions.find((item)=>item.workDate===correction.workDate);
    if(!assignment){setError("Pilih tanggal kerja yang tersedia.");return;}
    const records:Array<Record<string,unknown>>=[];
    if(correction.checkIn) records.push({outletId:assignment.outletId,shiftKey:assignment.shiftKey,type:"Masuk",time:new Date(zonedInstant(assignment.workDate,correction.checkIn,assignment.timezone)).toISOString()});
    if(correction.checkOut){const date=assignment.end<=assignment.start?shiftDate(assignment.workDate,1):assignment.workDate;records.push({outletId:assignment.outletId,shiftKey:assignment.shiftKey,type:"Pulang",time:new Date(zonedInstant(date,correction.checkOut,assignment.timezone)).toISOString()});}
    if(!records.length){setError("Isi jam masuk atau jam pulang.");return;}
    try{await jsonRequest("/api/v1/mobile/requests",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"create",kind:"correction",startDate:assignment.workDate,endDate:assignment.workDate,reason:correction.reason,records})},true);setCorrection({...correction,checkIn:"",checkOut:"",reason:""});await load();}
    catch(value){setError(value instanceof Error?value.message:"Gagal membuat koreksi.");}
  }
  async function cancel(id:string){try{await jsonRequest("/api/v1/mobile/requests",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"cancel",requestId:id})},true);await load();}catch(value){setError(value instanceof Error?value.message:"Gagal membatalkan.");}}
  async function upload(id:string){const file=files[id];if(!file)return;try{const init:RequestInit={method:"PUT",credentials:"include",headers:{"Content-Type":file.type,"X-File-Name":file.name},body:file};let response=await fetch(`/api/v1/mobile/requests/${id}/attachment`,init);if(response.status===401){const refreshed=await fetch("/api/v1/mobile/auth/refresh",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});if(refreshed.ok)response=await fetch(`/api/v1/mobile/requests/${id}/attachment`,init);}if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Unggah gagal.");}await load();}catch(value){setError(value instanceof Error?value.message:"Unggah gagal.");}}
  async function deleteAttachment(id:string){try{let response=await fetch(`/api/v1/mobile/requests/${id}/attachment`,{method:"DELETE",credentials:"include"});if(response.status===401){const refreshed=await fetch("/api/v1/mobile/auth/refresh",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:"{}"});if(refreshed.ok)response=await fetch(`/api/v1/mobile/requests/${id}/attachment`,{method:"DELETE",credentials:"include"});}if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Hapus lampiran gagal.");}await load();}catch(value){setError(value instanceof Error?value.message:"Hapus lampiran gagal.");}}
  return <section className="requests-panel" aria-label="Permohonan saya">
    <div className="section-toolbar"><h2 className="section-heading">Permohonan</h2><button className="secondary-button requests-panel__icon-button" type="button" onClick={()=>void load()} disabled={loading}><UiIcon name="refresh" size={16}/>Perbarui</button></div>
    {error && <p className="requests-panel__error" role="alert">{error}</p>}
    <details className="employee-disclosure employee-disclosure--action">
      <summary><strong>Ajukan cuti, izin, atau sakit</strong><UiIcon name="chevron-down" size={16}/></summary>
      <form className="requests-panel__form" onSubmit={createRequest}>
        <label>Jenis<select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
          <option value="leave">Cuti</option><option value="permission">Izin</option><option value="sick">Sakit</option>
        </select></label>
        <label>Mulai<input type="date" required value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })}/></label>
        <label>Selesai<input type="date" required value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })}/></label>
        <label>Alasan<textarea required minLength={8} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })}/></label>
        <button className="primary-button" type="submit">Kirim permohonan</button>
      </form>
    </details>
    <details className="employee-disclosure employee-disclosure--action">
      <summary><strong>Koreksi absensi</strong><UiIcon name="chevron-down" size={16}/></summary>
      <form className="requests-panel__form" onSubmit={createCorrection}>
        <label>Tanggal kerja<select required value={correction.workDate} onChange={(event) => setCorrection({ ...correction, workDate: event.target.value })}>
          <option value="">Pilih tanggal kerja</option>
          {correctionOptions.map((item) => <option key={item.workDate} value={item.workDate}>{formatDisplayDate(item.workDate)} · {item.start}–{item.end}</option>)}
        </select></label>
        <label>Jam masuk<input type="time" value={correction.checkIn} onChange={(event) => setCorrection({ ...correction, checkIn: event.target.value })}/></label>
        <label>Jam pulang<input type="time" value={correction.checkOut} onChange={(event) => setCorrection({ ...correction, checkOut: event.target.value })}/></label>
        <label>Alasan<textarea required minLength={8} value={correction.reason} onChange={(event) => setCorrection({ ...correction, reason: event.target.value })}/></label>
        <button className="primary-button" type="submit">Ajukan koreksi</button>
      </form>
    </details>
    <dl className="employee-summary">
      <div><dt>Menunggu</dt><dd>{requests.filter((item) => item.status === "pending").length}</dd></div>
      <div><dt>Disetujui</dt><dd>{requests.filter((item) => item.status === "approved").length}</dd></div>
      <div><dt>Saldo aktif</dt><dd>{balances.length}</dd></div>
    </dl>
    <section className="requests-panel__card requests-panel__history">
      <h3>Permohonan saya</h3>
      <div className="report-period" role="group" aria-label="Periode riwayat permohonan">
        <button className="period-step" aria-label="Periode sebelumnya" onClick={() => setRangeOffset((value) => value - 365)} type="button"><UiIcon name="arrow-left" size={16}/></button>
        <strong aria-live="polite">{formatDisplayDateRange(from, to)}</strong>
        <button className="period-step" aria-label="Periode berikutnya" onClick={() => setRangeOffset((value) => value + 365)} type="button"><UiIcon name="arrow-right" size={16}/></button>
      </div>
      {loading ? <p role="status">Memuat permohonan…</p> : <>
        <RequestList requests={requests} attachmentBase="/api/v1/mobile/requests" onCancel={id=>void cancel(id)} onDeleteAttachment={id=>void deleteAttachment(id)}/>
        {requests.filter((item) => item.status === "pending" && !item.hasAttachment).map((item) => <div className="requests-panel__actions" key={`upload-${item.id}`}>
          <span>Lampiran {LABEL[item.kind]} {formatDisplayDate(item.startDate)}</span>
          <input accept="application/pdf,image/jpeg,image/png" type="file" onChange={(event) => setFiles({ ...files, [item.id]: event.target.files?.[0] ?? null })}/>
          <button className="secondary-button" disabled={!files[item.id]} onClick={() => void upload(item.id)} type="button">Unggah</button>
        </div>)}
      </>}
    </section>
    <section className="requests-panel__card">
      <h3>Saldo</h3>
      {balances.length ? <div className="requests-panel__balance">{balances.map((item) => <div key={item.id}>
        <strong>{LABEL[item.kind]}: {item.remainingDays}/{item.grantedDays} hari</strong>
        <p className="requests-panel__muted">{formatDisplayDateRange(item.validFrom, item.expiresOn)}</p><small>{item.note}</small>
      </div>)}</div> : <p className="requests-panel__muted">Belum ada saldo yang diberikan.</p>}
    </section>
  </section>;
}
