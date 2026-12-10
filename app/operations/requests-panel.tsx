"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { AdminMasterData } from "../../db/attendance-store";
import type { PayrollApprovalScope } from "./payroll-panel";
import { outletShift, shiftKeys, shiftLabels, type ShiftKey } from "./shifts";
import { formatDisplayDate, formatDisplayDateRange, shiftDate, zonedInstant } from "./time";
import { UiIcon } from "../ui-icon";
import "./requests-panel.css";

type RequestItem = {
  id:string; employeeId:string; employeeName:string; outletId:string;
  kind:"leave"|"permission"|"sick"|"correction"; startDate:string; endDate:string;
  reason:string; paid:boolean; status:"pending"|"approved"|"rejected"|"cancelled";
  hasAttachment:boolean; attachmentName:string|null; decisionNote:string|null;
  chargedDays:number; createdAt:string;
};
type Balance = { id:string; kind:"leave"|"permission"|"sick"; grantedDays:number; remainingDays:number; validFrom:string; expiresOn:string; note:string };
type Master = Pick<AdminMasterData, "employees" | "outlets">;
type ApiError = { error?:string|{message?:string} };
type CorrectionOption = { employeeId:string; outletId:string; workDate:string; shiftKey:ShiftKey; kind:"work"; start:string; end:string; timezone:string };
const LABEL: Record<string, string> = { leave: "Cuti", permission: "Izin", sick: "Sakit", correction: "Koreksi absensi", pending: "Menunggu", approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan" };
const KIND_FILTERS: Array<{ value: "all" | RequestItem["kind"]; label: string }> = [
  { value: "all", label: "Semua" },
  { value: "leave", label: "Cuti" },
  { value: "permission", label: "Izin" },
  { value: "sick", label: "Sakit" },
  { value: "correction", label: "Koreksi absensi" },
];

function initialsFor(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.length === 1 ? parts[0].slice(0, 2).toUpperCase() : `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function RequestsLoadingSkeleton() {
  return (
    <div className="requests-skeleton" role="status" aria-label="Memuat permohonan">
      <span className="sr-only">Memuat permohonan…</span>
      <div className="requests-kpi-grid" aria-hidden="true">
        {[0, 1, 2].map((idx) => (
          <div className="requests-skeleton-kpi" key={idx}>
            <div className="requests-shimmer requests-sk-icon" />
            <div className="requests-sk-lines">
              <div className="requests-shimmer requests-sk-line" />
              <div className="requests-shimmer requests-sk-val" />
            </div>
          </div>
        ))}
      </div>
      <div className="requests-surface-card requests-skeleton-table" aria-hidden="true">
        <div className="requests-skeleton-head">
          <div className="requests-shimmer requests-sk-title" />
          <div className="requests-shimmer requests-sk-pill" />
        </div>
        {[0, 1, 2, 3].map((row) => (
          <div className="requests-skeleton-row" key={row}>
            <div className="requests-shimmer requests-sk-avatar" />
            <div className="requests-sk-lines">
              <div className="requests-shimmer requests-sk-line" />
              <div className="requests-shimmer requests-sk-sub" />
            </div>
            <div className="requests-shimmer requests-sk-num" />
            <div className="requests-shimmer requests-sk-pill" />
          </div>
        ))}
      </div>
    </div>
  );
}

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
  const [master,setMaster]=useState<Master>({employees:[],outlets:[]});
  const [error,setError]=useState("");
  const [rangeOffset,setRangeOffset]=useState(0);
  const [message,setMessage]=useState("");
  const [loading,setLoading]=useState(true);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [decisionNotes,setDecisionNotes]=useState<Record<string,string>>({});
  const [paid,setPaid]=useState<Record<string,boolean>>({});
  const [adminBalances,setAdminBalances]=useState<Balance[]>([]);
  const grantingBalance = useRef(false);
  const [savingBalance, setSavingBalance] = useState(false);
  const balanceRequest = useRef(0);
  const [adminFiles,setAdminFiles]=useState<Record<string,File|null>>({});
  const [workflow,setWorkflow]=useState<"approvals"|"balances">("approvals");
  const [kindFilter, setKindFilter] = useState<"all" | RequestItem["kind"]>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [outletFilter, setOutletFilter] = useState("");
  const [composingCorrection,setComposingCorrection]=useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [correction,setCorrection]=useState({employeeId:"",outletId:"",shiftKey:"shift1" as ShiftKey,workDate:initialDate,checkIn:"",checkOut:"",reason:""});
  const [grant,setGrant]=useState({employeeId:"",kind:"leave",days:"",validFrom:initialDate,expiresOn:shiftDate(initialDate,365),note:""});

  const activeEmployees = master.employees.filter(({status}) => status === "Aktif");
  const activeOutlets = master.outlets.filter(({status}) => status === "Aktif");
  const outletNames = useMemo(() => new Map(master.outlets.map((item) => [item.id, item.name])), [master.outlets]);
  const grantEmployeeId = activeEmployees.some(({id}) => id === grant.employeeId) ? grant.employeeId : "";
  const from = payrollReview?.dateFrom ?? inDays(-90 + rangeOffset);
  const to = payrollReview?.dateTo ?? inDays(275 + rangeOffset);
  const requestQuery = `/api/operations/requests?from=${from}&to=${to}`;
  const [loadingQuery, setLoadingQuery] = useState(requestQuery);
  if (loadingQuery !== requestQuery) {
    setLoadingQuery(requestQuery);
    setLoading(true);
  }

  const load=useCallback(()=> Promise.all([
    loadRequests(requestQuery, payrollReview?.requestIds),
    jsonRequest("/api/master"),
  ]).then(([requestItems,masterData])=>{
    setRequests(requestItems);
    setMaster({employees:(masterData.employees as Master["employees"])??[],outlets:(masterData.outlets as Master["outlets"])??[]});
    setLoadedOnce(true);
    setError("");
  }).catch((value)=>setError(value instanceof Error?value.message:"Gagal memuat permohonan.")).finally(()=>setLoading(false)),[requestQuery, payrollReview]);
  useEffect(()=>{ void load(); },[load]);
  function reload() { setLoading(true); void load(); }

  async function mutate(body:Record<string,unknown>,success="Perubahan tersimpan.") {
    setError(""); setMessage("");
    try { await jsonRequest("/api/operations/requests",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); setMessage(success); await load(); return true; }
    catch(value) { setError(value instanceof Error?value.message:"Perubahan gagal."); return false; }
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
    if(await mutate({action:"create",employeeId:correction.employeeId,kind:"correction",startDate:correction.workDate,endDate:correction.workDate,reason:correction.reason,records},"Koreksi absensi berhasil diajukan.")) setComposingCorrection(false);
  }
  async function decide(item:RequestItem,decision:"approve"|"reject") {
    const note = decisionNotes[item.id];
    if (item.kind !== "correction" && decision === "reject" && (note?.trim().length ?? 0) < 4) {
      setError("Isi catatan penolakan minimal 4 karakter.");
      return;
    }
    const decisionNote = item.kind !== "correction" && decision === "approve"
      ? note?.trim() || "Disetujui tanpa catatan."
      : note ?? "Keputusan dicatat.";
    await mutate({action:"decide",requestId:item.id,decision,decisionNote,paid:paid[item.id]??item.paid});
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
  async function uploadAdminAttachment(requestIdValue:string) {
    const file=adminFiles[requestIdValue];if(!file)return;
    setError(""); setMessage("");
    try{const response=await fetch(`/api/operations/requests/${requestIdValue}/attachment`,{method:"PUT",credentials:"include",headers:{"Content-Type":file.type,"X-File-Name":file.name},body:file});if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Unggah gagal.");}await load();setMessage("Lampiran berhasil diunggah.");}catch(value){setError(value instanceof Error?value.message:"Unggah gagal.");}
  }
  async function deleteAdminAttachment(requestIdValue:string) {
    setError(""); setMessage("");
    try{const response=await fetch(`/api/operations/requests/${requestIdValue}/attachment`,{method:"DELETE",credentials:"include"});if(!response.ok){const data=await response.json() as ApiError;throw new Error(typeof data.error==="string"?data.error:data.error?.message??"Hapus lampiran gagal.");}await load();setMessage("Lampiran dihapus.");}catch(value){setError(value instanceof Error?value.message:"Hapus lampiran gagal.");}
  }
  function openCorrection() {
    setError(""); setMessage(""); setComposingCorrection(true);
    setCorrection({employeeId:"",outletId:"",shiftKey:"shift1",workDate:initialDate,checkIn:"",checkOut:"",reason:""});
  }
  const term = searchQuery.trim().toLocaleLowerCase("id-ID");
  const scopedRequests = useMemo(() => requests.filter((item) => {
    if (outletFilter && item.outletId !== outletFilter) return false;
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    if (!term) return true;
    const outletLabel = (outletNames.get(item.outletId) ?? "").toLocaleLowerCase("id-ID");
    return item.employeeName.toLocaleLowerCase("id-ID").includes(term)
      || item.reason.toLocaleLowerCase("id-ID").includes(term)
      || outletLabel.includes(term);
  }), [requests, outletFilter, kindFilter, term, outletNames]);
  const pending = scopedRequests.filter((item) => item.status === "pending");
  const historyItems = scopedRequests.filter((item) => item.status !== "pending");
  const totalPending = requests.filter((item) => item.status === "pending");
  const approvedCount = requests.filter((item) => item.status === "approved").length;
  const closedOtherCount = requests.filter((item) => item.status === "rejected" || item.status === "cancelled").length;
  const pendingWithAttachment = pending.filter((item) => item.hasAttachment);
  const pendingMissingAttachment = pending.filter((item) => !item.hasAttachment);
  const coldLoading = loading && !loadedOnce;
  const revalidating = loading && loadedOnce;

  return <section className={`requests-panel requests-admin${revalidating ? " is-revalidating" : ""}`} aria-label="Permohonan karyawan" aria-busy={loading}>
    {revalidating && <div className="requests-revalidating-bar" role="progressbar" aria-label="Memperbarui permohonan" />}

    <header className="admin-page-heading requests-page-header">
      <div className="requests-title-block">
        <h1>Cuti &amp; persetujuan</h1>
        <p>{payrollReview
          ? `Tinjauan blocker penggajian · ${payrollReview.outletName} · ${formatDisplayDateRange(from, to)}`
          : workflow === "approvals"
            ? "Antrean permohonan cuti, izin, sakit & koreksi absensi"
            : "Kelola kuota cuti, izin, dan sakit per karyawan"}</p>
      </div>
      <div className="requests-header-controls">
        {onBackToPayroll && (
          <button type="button" className="secondary-button" onClick={onBackToPayroll}>
            <UiIcon name="arrow-left" size={15} /> Kembali ke penggajian
          </button>
        )}
        {workflow === "approvals" && !payrollReview && (
          <div className="requests-period-capsule" role="group" aria-label="Periode permohonan">
            <button type="button" className="requests-capsule-step" aria-label="Periode sebelumnya" disabled={loading} onClick={() => setRangeOffset((value) => value - 365)}>
              <UiIcon name="arrow-left" size={15} />
            </button>
            <span className="requests-capsule-label" aria-live="polite">
              <UiIcon name="calendar" size={15} />
              <span>{formatDisplayDateRange(from, to)}</span>
            </span>
            <button type="button" className="requests-capsule-step" aria-label="Periode berikutnya" disabled={loading} onClick={() => setRangeOffset((value) => value + 365)}>
              <UiIcon name="arrow-right" size={15} />
            </button>
          </div>
        )}
        <div className="requests-mode-switch" role="group" aria-label="Bagian pengelolaan permohonan">
          <button type="button" aria-pressed={workflow === "approvals"} onClick={() => setWorkflow("approvals")}>
            Persetujuan
            {totalPending.length > 0 && <span className="requests-tab-pill">{totalPending.length}</span>}
          </button>
          <button type="button" aria-pressed={workflow === "balances"} onClick={() => setWorkflow("balances")}>Saldo</button>
        </div>
        <button type="button" className="secondary-button requests-refresh-btn" aria-label="Muat ulang permohonan" title="Muat ulang permohonan" disabled={loading} onClick={reload}>
          <UiIcon name="refresh" size={16} />
        </button>
      </div>
    </header>

    {error ? <p className="requests-panel__error" role="alert">{error}</p> : null}
    {message ? <p className="requests-panel__success" role="status">{message}</p> : null}

    {coldLoading ? (
      <RequestsLoadingSkeleton />
    ) : workflow === "approvals" ? (
      <div className="requests-workspace">
        {!payrollReview && (
          <div className="requests-kpi-grid" aria-label="Ringkasan antrean permohonan">
            <article className="requests-kpi-card">
              <span className="requests-kpi-icon is-warn"><UiIcon name="clock" size={18} /></span>
              <div>
                <small>Menunggu keputusan</small>
                <strong>{totalPending.length} pengajuan</strong>
                <span className="requests-kpi-sub">{totalPending.length ? "Perlu ditinjau admin" : "Antrean bersih"}</span>
              </div>
            </article>
            <article className="requests-kpi-card">
              <span className="requests-kpi-icon is-good"><UiIcon name="check" size={18} /></span>
              <div>
                <small>Disetujui</small>
                <strong>{approvedCount} pengajuan</strong>
                <span className="requests-kpi-sub">{closedOtherCount} ditolak / dibatalkan</span>
              </div>
            </article>
            <article className="requests-kpi-card">
              <span className="requests-kpi-icon is-primary"><UiIcon name="file" size={18} /></span>
              <div>
                <small>Total periode ini</small>
                <strong>{requests.length} pengajuan</strong>
                <span className="requests-kpi-sub">{activeEmployees.length} karyawan aktif</span>
              </div>
            </article>
          </div>
        )}

        {composingCorrection && (
          <section className="requests-surface-card requests-composer-card" aria-label="Ajukan koreksi absensi">
            <div className="requests-surface-head">
              <div>
                <h3>Ajukan koreksi absensi</h3>
                <p className="requests-help">Catat koreksi jam masuk atau pulang karyawan pada tanggal kerja tertentu.</p>
              </div>
              <button type="button" className="ghost-button" onClick={() => setComposingCorrection(false)}>
                <UiIcon name="close" size={15} /> Tutup
              </button>
            </div>
            <form className="requests-panel__form requests-composer-form" onSubmit={createCorrection}>
              <label>Karyawan
                <select autoFocus required value={activeEmployees.some(({ id }) => id === correction.employeeId) ? correction.employeeId : ""} onChange={(e) => setCorrection({ ...correction, employeeId: e.target.value })}>
                  <option value="">Pilih karyawan</option>
                  {activeEmployees.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
              <label>Outlet
                <select required value={activeOutlets.some(({ id }) => id === correction.outletId) ? correction.outletId : ""} onChange={(e) => setCorrection({ ...correction, outletId: e.target.value })}>
                  <option value="">Pilih outlet kerja</option>
                  {activeOutlets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
              <label>Shift
                <select value={correction.shiftKey} onChange={(e) => setCorrection({ ...correction, shiftKey: e.target.value as ShiftKey })}>
                  {shiftKeys.map((key) => <option key={key} value={key}>{shiftLabels[key]}</option>)}
                </select>
              </label>
              <label>Tanggal kerja<input type="date" required value={correction.workDate} onChange={(e) => setCorrection({ ...correction, workDate: e.target.value })} /></label>
              <label>Jam masuk<input type="time" value={correction.checkIn} onChange={(e) => setCorrection({ ...correction, checkIn: e.target.value })} /></label>
              <label>Jam pulang<input type="time" value={correction.checkOut} onChange={(e) => setCorrection({ ...correction, checkOut: e.target.value })} /></label>
              <label>Alasan<textarea required minLength={8} placeholder="Jelaskan alasan koreksi absensi (minimal 8 karakter)" value={correction.reason} onChange={(e) => setCorrection({ ...correction, reason: e.target.value })} /></label>
              <div className="requests-panel__actions">
                <button className="ghost-button" onClick={() => setComposingCorrection(false)} type="button">Batal</button>
                <button className="primary-button" type="submit"><UiIcon name="check" size={15} /> Ajukan koreksi</button>
              </div>
            </form>
          </section>
        )}

        <section className="requests-surface-card" aria-label="Daftar permohonan dan keputusan">
          <div className={`requests-readiness-strip ${pending.length === 0 ? "is-ready" : ""}`}>
            <div className="requests-readiness-info">
              <span className={`requests-readiness-icon ${pending.length === 0 ? "is-ready" : ""}`}>
                <UiIcon name={pending.length === 0 ? "check" : "clock"} size={14} />
              </span>
              <span className="requests-readiness-text">
                {pending.length === 0
                  ? <>Tidak ada permohonan yang perlu diputuskan saat ini.</>
                  : <>Ada <strong>{pending.length} permohonan</strong> menunggu keputusan Anda.</>}
              </span>
            </div>
            {!composingCorrection && (
              <button className="primary-button requests-cta-compact" type="button" onClick={openCorrection}>
                <UiIcon name="plus" size={14} /> Koreksi absensi
              </button>
            )}
          </div>

          <div className="requests-toolbar">
            <div className="requests-filter-pills" role="group" aria-label="Filter jenis permohonan">
              {KIND_FILTERS.map((filter) => (
                <button key={filter.value} type="button" className="requests-filter-pill" aria-pressed={kindFilter === filter.value}
                  onClick={() => setKindFilter(filter.value)}>
                  {filter.label}
                </button>
              ))}
            </div>
            <div className="requests-toolbar-search">
              {activeOutlets.length > 1 && (
                <select className="requests-outlet-select" aria-label="Filter outlet" value={outletFilter} onChange={(e) => setOutletFilter(e.target.value)}>
                  <option value="">Semua outlet</option>
                  {activeOutlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}
                </select>
              )}
              <div className="requests-search-field">
                <UiIcon name="search" size={15} />
                <input type="search" aria-label="Cari nama, alasan, atau outlet" placeholder="Cari karyawan atau alasan" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
              </div>
            </div>
          </div>

          {pending.length > 0 && (
            <div className="requests-section-block">
              <div className="requests-section-head">
                <h3>Menunggu keputusan</h3>
                <span className="requests-panel__badge requests-panel__badge--pending">{pending.length} menunggu</span>
              </div>
              <div className="table-wrap" role="region" aria-label="Antrean keputusan" tabIndex={0}>
                <table className="request-queue">
                  <thead>
                    <tr>
                      <th scope="col">Pemohon</th>
                      <th scope="col">Jenis &amp; alasan</th>
                      <th scope="col">Periode</th>
                      <th scope="col">Status</th>
                      <th scope="col" className="table-action">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.map((item, index) => {
                      const isOpen = reviewId === item.id;
                      const period = formatDisplayDateRange(item.startDate, item.endDate);
                      const outletName = outletNames.get(item.outletId) ?? item.outletId;
                      return (
                        <Fragment key={item.id}>
                          <tr>
                            <td>
                              <div className="employee-identity">
                                <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{initialsFor(item.employeeName)}</span>
                                <div>
                                  <strong>{item.employeeName}</strong>
                                  <small>{outletName}</small>
                                  <small className="request-queue__mobile">{LABEL[item.kind]} · {period}</small>
                                </div>
                              </div>
                            </td>
                            <td>
                              <div className="requests-cell-kind">
                                <span className="requests-kind-tag">{LABEL[item.kind]}</span>
                                <small>{item.reason}</small>
                              </div>
                            </td>
                            <td>{period}</td>
                            <td><span className="requests-panel__badge requests-panel__badge--pending">Menunggu</span></td>
                            <td className="table-action">
                              <button className="secondary-button" type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Tutup tinjauan" : "Tinjau"} ${item.employeeName}`}
                                onClick={() => setReviewId(isOpen ? null : item.id)}>
                                {isOpen ? "Tutup" : "Tinjau"}
                                <UiIcon name={isOpen ? "chevron-down" : "chevron-right"} size={15} />
                              </button>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="request-queue__review">
                              <td colSpan={5}>
                                <article className="requests-panel__item requests-review-drawer">
                                  <p><strong>Alasan: </strong>{item.reason}</p>
                                  {item.hasAttachment && (
                                    <a href={`/api/operations/requests/${item.id}/attachment`}>
                                      <UiIcon name="download" size={14} /> Unduh {item.attachmentName ?? "lampiran"}
                                    </a>
                                  )}
                                  <div className="requests-panel__form">
                                    <label>Catatan keputusan
                                      <textarea value={decisionNotes[item.id] ?? ""} onChange={(e) => setDecisionNotes({ ...decisionNotes, [item.id]: e.target.value })} placeholder="Minimal 4 karakter jika menolak" />
                                    </label>
                                    {item.kind !== "correction" && (
                                      <label>
                                        <input type="checkbox" checked={paid[item.id] ?? item.paid} onChange={(e) => setPaid({ ...paid, [item.id]: e.target.checked })} />
                                        Setujui berbayar (memotong saldo)
                                      </label>
                                    )}
                                  </div>
                                  <div className="requests-panel__actions">
                                    <button className="primary-button" onClick={() => void decide(item, "approve")} type="button"><UiIcon name="check" size={14} /> Setujui</button>
                                    <button className="mini-button danger" onClick={() => void decide(item, "reject")} type="button">Tolak</button>
                                    <button className="ghost-button" onClick={() => void mutate({ action: "cancel", requestId: item.id })} type="button">Batalkan</button>
                                  </div>
                                </article>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(pendingMissingAttachment.length > 0 || pendingWithAttachment.length > 0) && (
                <div className="requests-attachments-box">
                  <h4>Lampiran permohonan</h4>
                  {pendingMissingAttachment.map((item) => (
                    <div className="requests-panel__actions" key={`admin-upload-${item.id}`}>
                      <span>{item.employeeName} · {LABEL[item.kind]} {item.startDate}</span>
                      <input accept="application/pdf,image/jpeg,image/png" type="file" aria-label={`Lampiran ${item.employeeName} · ${LABEL[item.kind]} ${item.startDate}`}
                        onChange={(event) => setAdminFiles({ ...adminFiles, [item.id]: event.target.files?.[0] ?? null })} />
                      <button className="secondary-button" disabled={!adminFiles[item.id]} onClick={() => void uploadAdminAttachment(item.id)} type="button">Unggah</button>
                    </div>
                  ))}
                  {pendingWithAttachment.length > 0 && (
                    <RequestList requests={pendingWithAttachment} attachmentBase="/api/operations/requests" onDeleteAttachment={(id) => void deleteAdminAttachment(id)} />
                  )}
                </div>
              )}
            </div>
          )}

          <div className="requests-section-block">
            <div className="requests-section-head">
              <h3>Riwayat keputusan</h3>
              <span className="requests-count-muted">{historyItems.length} permohonan</span>
            </div>
            {historyItems.length > 0 ? (
              <div className="table-wrap" role="region" aria-label="Riwayat keputusan permohonan" tabIndex={0}>
                <table className="request-history-table">
                  <thead>
                    <tr>
                      <th scope="col">Pemohon</th>
                      <th scope="col">Jenis &amp; alasan</th>
                      <th scope="col">Periode &amp; ketentuan</th>
                      <th scope="col">Status</th>
                      <th scope="col" className="table-action">Lampiran</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyItems.map((item, index) => {
                      const outletName = outletNames.get(item.outletId) ?? item.outletId;
                      return (
                        <tr key={item.id}>
                          <td>
                            <div className="employee-identity">
                              <span className="employee-initials" data-tone={index % 4} aria-hidden="true">{initialsFor(item.employeeName)}</span>
                              <div>
                                <strong>{item.employeeName}</strong>
                                <small>{outletName}</small>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="requests-cell-kind">
                              <span className="requests-kind-tag">{LABEL[item.kind]}</span>
                              <small>{item.reason}</small>
                            </div>
                          </td>
                          <td>
                            <div className="requests-cell-meta">
                              <strong>{formatDisplayDateRange(item.startDate, item.endDate)}</strong>
                              <small>
                                {item.paid ? `Berbayar · ${item.chargedDays} hari kerja dibebankan` : "Tidak berbayar"}
                                {item.decisionNote ? ` · ${item.decisionNote}` : ""}
                              </small>
                            </div>
                          </td>
                          <td>
                            <span className={`requests-panel__badge requests-panel__badge--${item.status}`}>{LABEL[item.status]}</span>
                          </td>
                          <td className="table-action">
                            {item.hasAttachment ? (
                              <a className="secondary-button requests-attachment-link" href={`/api/operations/requests/${item.id}/attachment`}>
                                <UiIcon name="download" size={14} /> Unduh
                              </a>
                            ) : <span className="requests-muted-dash">-</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="requests-empty-block">
                <span className="requests-empty-icon"><UiIcon name="file" size={22} /></span>
                <strong>{requests.length ? "Tidak ada hasil sesuai filter" : "Belum ada riwayat keputusan"}</strong>
                <p className="requests-help">{requests.length ? "Ubah filter jenis permohonan atau kata kunci pencarian." : "Permohonan yang sudah disetujui, ditolak, atau dibatalkan akan tampil di sini."}</p>
              </div>
            )}
          </div>
        </section>
      </div>
    ) : (
      <section className="requests-surface-card" aria-label="Saldo karyawan">
        <div className="requests-surface-head">
          <div>
            <h3>Saldo cuti, izin &amp; sakit karyawan</h3>
            <p className="requests-help">Pilih karyawan untuk melihat sisa saldo aktif dan menambahkan kuota baru.</p>
          </div>
        </div>
        <div className="requests-balance-body">
          <form onSubmit={grantBalance}>
            <fieldset className="requests-panel__form requests-panel__balance-fields" disabled={savingBalance} aria-label="Tambah saldo karyawan" aria-busy={savingBalance}>
              <label>Karyawan
                <select required value={grantEmployeeId} onChange={(e) => void loadAdminBalances(e.target.value)}>
                  <option value="">Pilih karyawan</option>
                  {activeEmployees.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </label>
              <label>Jenis
                <select value={grant.kind} onChange={(e) => setGrant({ ...grant, kind: e.target.value })}>
                  <option value="leave">Cuti</option>
                  <option value="permission">Izin</option>
                  <option value="sick">Sakit</option>
                </select>
              </label>
              <label>Hari<input type="number" min="1" required placeholder="Contoh: 12" value={grant.days} onChange={(e) => setGrant({ ...grant, days: e.target.value })} /></label>
              <label>Berlaku mulai<input type="date" required value={grant.validFrom} onChange={(e) => setGrant({ ...grant, validFrom: e.target.value })} /></label>
              <label>Kedaluwarsa<input type="date" required value={grant.expiresOn} onChange={(e) => setGrant({ ...grant, expiresOn: e.target.value })} /></label>
              <label>Catatan<input required minLength={4} placeholder="Contoh: Jatah cuti tahunan 2026" value={grant.note} onChange={(e) => setGrant({ ...grant, note: e.target.value })} /></label>
              {grantEmployeeId && (
                <div className="requests-balance-preview">
                  <span className="requests-balance-preview-title">Saldo aktif saat ini</span>
                  {adminBalances.length > 0 ? (
                    <div className="requests-panel__balance">
                      {adminBalances.map((item) => (
                        <div key={item.id}>
                          <strong>{LABEL[item.kind]} · {item.remainingDays}/{item.grantedDays} hari</strong>
                          <small>{formatDisplayDateRange(item.validFrom, item.expiresOn)}</small>
                          {item.note && <small>{item.note}</small>}
                        </div>
                      ))}
                    </div>
                  ) : <p className="requests-help">Belum ada saldo aktif untuk karyawan ini.</p>}
                </div>
              )}
              <div className="requests-panel__actions">
                <button className="primary-button" type="submit"><UiIcon name="plus" size={15} /> Tambah saldo</button>
              </div>
            </fieldset>
          </form>
        </div>
      </section>
    )}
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
      <p className="requests-panel__muted">Permohonan langsung ditinjau oleh manajer outlet kerja, atau oleh HR/Super Admin bila diperlukan.</p>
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
