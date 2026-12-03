import { listPayrollSlips } from "../../../../../../../../db/payroll-store";
import { ApiProblem, handleApiError, requestId } from "../../../../../../_lib/http";
import { requireMobileSession } from "../../../../../../_lib/mobile-auth";

function html(value: string | number) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

function money(value: number, currency: string) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

export async function GET(request: Request, context: { params: Promise<{ slipId: string }> }) {
  const id = requestId(request);
  try {
    const principal = await requireMobileSession(request);
    const { slipId } = await context.params;
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(slipId)) throw new ApiProblem(422, "INVALID_SLIP_ID", "slipId tidak valid.");
    const slip = (await listPayrollSlips({ employeeId: principal.employee.id })).find((item) => item.id === slipId);
    if (!slip) throw new ApiProblem(404, "PAYROLL_SLIP_NOT_FOUND", "Slip payroll tidak ditemukan.");
    const snapshot = slip.snapshot;
    const salaryScheme = snapshot.salaryScheme ?? "daily";
    const schemeLabel = salaryScheme === "monthly" ? "Bulanan" : salaryScheme === "mixed" ? "Campuran" : "Harian";
    const monthlySalaries = [...new Set(snapshot.items
      .map((item) => item.monthlyBaseSalary)
      .filter((value): value is number => value != null))];
    const baseLabel = salaryScheme === "monthly" ? "Gaji pokok periode ini" : "Upah periode ini";
    const rateNote = monthlySalaries.length && (monthlySalaries.length > 1 || monthlySalaries[0] !== snapshot.totals.regularAmount)
      ? `<p class="note">Dasar perhitungan · Tarif bulanan: ${html(monthlySalaries.map((value) => money(value, snapshot.currency)).join(" / "))}</p>`
      : "";
    const mealAmount = snapshot.totals.mealAllowanceAmount;
    const itemRows = snapshot.items.map((item) => {
      const meal = item.mealAllowanceAmount ?? 0;
      return `<tr><td>${html(item.workDate)}</td><td>${html(item.rosterStart && item.rosterEnd ? `${item.rosterStart}–${item.rosterEnd}` : "—")}</td><td>${html(item.absenceKind ? `${item.absenceKind} (${item.absencePaid ? "dibayar" : "tidak dibayar"})` : "—")}</td><td>${(item.actualRegularMinutes / 60).toFixed(2)}</td><td>${(item.payableRegularMinutes / 60).toFixed(2)}</td><td>${(item.approvedOvertimeMinutes / 60).toFixed(2)}</td><td>${(item.actualOvertimeMinutes / 60).toFixed(2)}</td><td>${(item.payableOvertimeMinutes / 60).toFixed(2)}</td><td>${html(item.deductionReason ?? "—")}</td>${mealAmount == null ? "" : `<td>${meal > 0 ? html(money(meal, snapshot.currency)) : "—"}</td>`}<td>${html(money(item.regularAmount + item.overtimeAmount + meal - item.deductionsAmount, snapshot.currency))}</td></tr>`;
    }).join("");
    const additionRows = (snapshot.additions ?? []).map(({ label, amount }) => `<li>${html(label)}: ${html(money(amount, snapshot.currency))}</li>`).join("");
    const additionSection = additionRows ? `<h2>Tambahan gaji</h2><ul>${additionRows}</ul>` : "";
    const additionTotal = additionRows ? `<div><span>Tambahan gaji</span><b>${html(money(snapshot.totals.additionsAmount ?? 0, snapshot.currency))}</b></div>` : "";
    const adjustmentRows = slip.adjustments.map((entry) => `<li>${html(entry.reason)}: ${html(money(entry.amount, snapshot.currency))} <small>${html(entry.createdAt)}</small></li>`).join("") || "<li>Tidak ada penyesuaian pasca-kunci.</li>";
    const document = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Slip ${html(snapshot.period.dateFrom)}–${html(snapshot.period.dateTo)}</title><style>body{font:13px Arial,sans-serif;color:#17202a;margin:32px}header{display:flex;justify-content:space-between;border-bottom:2px solid #17202a;padding-bottom:16px}table{border-collapse:collapse;width:100%;margin:20px 0}th,td{border:1px solid #aaa;padding:7px;text-align:right}th:first-child,td:first-child,th:nth-child(2),td:nth-child(2),th:nth-child(3),td:nth-child(3),th:nth-child(9),td:nth-child(9){text-align:left}.totals{margin-left:auto;max-width:420px}.totals div{display:flex;justify-content:space-between;padding:5px}.final{font-size:18px;font-weight:bold;border-top:2px solid #17202a}.note{color:#52606d}@media print{button{display:none}body{margin:12mm}}</style></head><body><button onclick="print()">Cetak</button><header><div><h1>Slip Payroll</h1><strong>${html(snapshot.outlet.name)}</strong><p>${html(snapshot.period.dateFrom)} s.d. ${html(snapshot.period.dateTo)}</p><p>Skema: <strong>${html(schemeLabel)}</strong></p></div><div><strong>${html(snapshot.employee.name)}</strong><p>${html(snapshot.employee.code)} · ${html(snapshot.employee.position)}</p><p>Dikunci: ${html(snapshot.period.lockedAt ?? "—")}</p></div></header><table><thead><tr><th>Tanggal</th><th>Roster</th><th>Absensi</th><th>Aktual reguler</th><th>Dibayar reguler</th><th>Lembur disetujui</th><th>Lembur aktual</th><th>Lembur dibayar</th><th>Alasan potongan/gugur</th>${mealAmount == null ? "" : "<th>Uang makan</th>"}<th>Nilai hari</th></tr></thead><tbody>${itemRows || `<tr><td colspan="${mealAmount == null ? 10 : 11}">Tidak ada item.</td></tr>`}</tbody></table>
${additionSection}<div class="totals"><div><span>${baseLabel}</span><b>${html(money(snapshot.totals.regularAmount, snapshot.currency))}</b></div><div><span>Upah lembur</span><b>${html(money(snapshot.totals.overtimeAmount, snapshot.currency))}</b></div>${mealAmount == null ? "" : `<div><span>Uang makan</span><b>${html(money(mealAmount, snapshot.currency))}</b></div>`}${additionTotal}<div><span>Potongan</span><b>-${html(money(snapshot.totals.deductionsAmount, snapshot.currency))}</b></div><div><span>Snapshot neto asli</span><b>${html(money(slip.originalNetAmount, snapshot.currency))}</b></div><div><span>Penyesuaian bertanda</span><b>${html(money(slip.adjustmentTotal, snapshot.currency))}</b></div><div class="final"><span>Total akhir</span><b>${html(money(slip.finalNetAmount, snapshot.currency))}</b></div>${rateNote}</div><h2>Penyesuaian pasca-kunci</h2><ul>${adjustmentRows}</ul><p class="note">Snapshot asli tidak berubah. Penyesuaian pasca-kunci ditampilkan terpisah beserta alasannya.</p></body></html>`;
    return new Response(document, { headers: { "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'", "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-Request-Id": id } });
  } catch (error) { return handleApiError(error, id); }
}
