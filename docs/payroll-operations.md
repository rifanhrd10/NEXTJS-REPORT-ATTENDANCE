# Payroll operations

In **Lembur & Payroll → Pengaturan gaji**, HR or Super Admin can search **Tarif karyawan** by name or employee code and choose **Atur tarif baru** on the employee's row. The form starts from the last scheduled rate or, if none is scheduled, the active rate. IDR 1,800,000 is only a suggestion for employees without an active or upcoming rate. Saving creates a dated version; an open rate can end the day before the replacement without rewriting locked slips. The same tab contains attendance deduction percentages. Regions do not set salary.

Open **Tanggal berlaku** to see the active rate's effective range. Scheduled rates show the dates, monthly base salary, and hourly overtime separately. **Edit tarif** corrects a scheduled version's dates or amounts; **Batalkan jadwal** removes only that version after confirmation. These actions are available before the start date in the payroll outlet's timezone and cannot touch locked payroll dates. Canceling does not extend the previous rate; schedule a replacement if the employee should still be paid for those dates.

Choose **Atur uang makan massal** in **Tarif karyawan** to assign one daily amount and effective date to every employee currently active, regardless of outlet or the search filter. Employees without salary settings receive the meal rate too; it does not create a base salary. Employees hired or reactivated after the operation are not added automatically. Reapplying the same date updates that date for employees active at the time. The entire save is rejected if the date touches locked payroll for any target employee.

For an individual tariff, leave **Uang makan per hari (Rp)** blank to follow the bulk rate (or zero if none applies). An explicit personal amount, including zero, takes precedence only if its effective date is later than the applicable bulk date. A bulk rate wins on the same date. The draft and locked slip show meal allowance separately from base pay, overtime, and manual additions. All payroll money inputs show `Rp` and dotted thousands; the API still uses whole rupiah.

A preview distinguishes employees with no applicable salary from employees whose configured tariff leaves scheduled work, approved absence, or attendance uncovered. The warning names the uncovered dates when available; those periods cannot be locked.

- **Penggajian:** choose an outlet and month, then select **Hitung gaji** for a new period or **Buka draf** for a saved one. Once the preview is open, the same button becomes **Hitung ulang**. The default is the full calendar month; **Pilih rentang khusus** keeps custom periods available. Use **Draf tersimpan** to reopen another draft in the selected range. Review each employee's take-home pay before choosing **Kunci periode**. **Batal** leaves the draft unchanged.
- **Lembur:** shows automatic overtime for the selected month from accepted check-in/checkout evidence, with the scheduled end, recorded attendance, completed breaks, and payable duration. No request or approval is needed.
- **Riwayat gaji:** shows only locked periods. **Lihat slip** opens the employee list and CSV export. In the selected employee's **Rincian → Koreksi slip**, enter the correction type, amount, and reason in a separate form. Saving or canceling returns to the same slip.

**Gaji pokok periode ini** is the computed base-pay line. If the monthly amount is prorated or the rate changes, **Dasar perhitungan gaji pokok** shows the monthly reference and the calendar days counted separately.

If locking is blocked by a pending workforce request, the confirmation links to the exact requests that block the draft, including employees assigned to another outlet. Legacy overtime requests no longer block payroll. **Kembali ke penggajian** reopens the same draft.

In an open preview, HR or Super Admin uses **+ Tambahan gaji** in the employee row (on phones, open **Rincian** first). Save named items with positive whole-rupiah amounts, and edit or remove them before locking. Items belong to that employee and period only and persist across recalculation. They increase take-home pay without changing base salary, overtime, or the basis for attendance deductions. Locked slips and CSV show the item labels and amounts separately from post-lock corrections.

## Time and amount model

- **Scheduled** comes from the dated roster snapshot. Overnight shifts end on the next date when `end <= start`.
- **Actual regular** is the overlap of the first check-in/latest check-out with the roster window, minus overlapping completed employee breaks.
- **Payable regular** is actual regular, except an approved paid absence pays the scheduled minutes and an unpaid absence pays zero.
- **Monthly salary** accrues a calendar-day share of the employee's configured salary on every effective date, including rest days and days without a roster. A full calendar month at the same rate pays exactly the configured salary before deductions and overtime. For split periods, use the actual calendar dates; cumulative rupiah rounding makes adjacent periods add up to the full amount. An approved unpaid absence excludes that date's share; attendance violations do not forfeit the share.
- **Payroll outlet** for a monthly rate is the employee's assigned outlet when the rate is saved. Cross-outlet roster, absences, and overtime are still included in that outlet's slip. For a permanent transfer set a new rate with an effective date after updating the employee's outlet. A monthly employee is paid by only one outlet per date.
- **Meal allowance** adds the configured whole-rupiah amount once per work date with an accepted check-in followed by an accepted checkout for the same outlet and shift. It can follow an overnight shift or a shift worked at a different outlet. A missing, rejected, or deleted punch cannot qualify; approved absence alone does not qualify. The allowance does not change the base for attendance deductions.
- **Actual overtime** starts at the later of the roster's scheduled end and accepted check-in, and ends at the accepted checkout for the same employee, work date, outlet, and shift. Both punches are required. Rejected or mismatched evidence, unscheduled/off days, and approved absences earn no overtime.
- **Payable overtime** subtracts completed breaks overlapping that interval. Early arrival does not count. A Full Shift uses its full scheduled end, not an eight-hour threshold. Overnight shifts use the roster work date and outlet timezone.
- **Overtime amount** uses the employee's date-effective hourly overtime tariff. Payable duration is floored to completed minutes after subtracting breaks; money is rounded to whole rupiah. For example, a scheduled 08:00–16:00 shift with checkout at 18:00 earns two hours before subtracting overtime breaks.
- Attendance deductions remain explicit line deductions. All monetary amounts are integer minor units (IDR uses whole rupiah).

## Percentage attendance deductions

In **Potongan presensi**, configure percentages per outlet and effective date. Each deduction uses the employee's own effective monthly salary as the basis. The payroll outlet's configured percentages apply, or the defaults below when no policy is effective.

| Violation | Default rate | At IDR 1,800,000 |
| --- | ---: | ---: |
| Late / early checkout, 1–30 minutes | 0.50% each | 9,000 each |
| Late / early checkout, 31–60 minutes | 0.75% each | 13,500 each |
| Late / early checkout, over 60 minutes | 1.00% each | 18,000 each |
| Exactly one punch missing | 2.50% | 45,000 |
| No punches and no approved absence | 5.00% | 90,000 |

Deducted rupiah per violation = applicable salary basis × rate, rounded to a whole rupiah. A rate of zero makes that violation cost zero. Classification uses whole minutes between effective accepted punches and the roster in the work outlet's timezone. Lateness and early checkout can add up. After shift end, a missing punch or no punches replaces those timing penalties. Approved leave, permission, sick leave, and unscheduled days incur no percentage deduction.

A finished rostered day with one missing punch can be locked. Unfinished shifts, unresolved open breaks, and pending requests still block closing. Locked slip snapshots preserve the applied rate, salary basis, reasons, and amounts and are not recomputed when a rule changes.

## Authorization

All endpoints are private. Admin routes require an active admin cookie and resolve outlet-manager scope by either outlet ID or legacy outlet name. Outlet managers can view scoped payroll and automatic overtime, compute previews, and export; only HR/Super Admin can configure rates and deduction policies, manage draft earnings, lock periods, or add signed post-lock monetary adjustments. Mutation routes require same-origin requests. Mobile routes accept an active employee bearer/cookie session, scope every object to that employee, and require same-origin for cookie authentication. The printable slip requires the same employee session and cannot be opened for another employee.

## Admin API

### `GET /api/operations/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD&periodId=...`

Returns `{ periods, overtime, rates, slips, employees, outlets, deductionPolicies, bulkMealRates, canEditDeductions, preview? }`. HR and Super Admin can include bulk meal rate history with `includeBulkMeals=1`. Deduction policies are scoped by outlet and sorted by descending effective date. When `periodId` selects an unlocked period, `preview` contains its current recomputation and `slips` remains empty; when it selects a locked period, `slips` contains immutable snapshots. A missing or out-of-scope selected period returns `404`. Automatic overtime rows expose `scheduledEnd`, `checkIn`, `checkOut` as ISO timestamps, plus `actualMinutes`, `breakMinutes`, and `payableMinutes`. Period summaries expose regular, overtime, deductions, immutable original net, signed adjustment total, and final net.

### `POST /api/operations/payroll`

JSON actions:

- `set-bulk-meal-rate`: `{ action, dailyAmount, effectiveFrom }` → `{ employeeCount }`. Upserts the whole-rupiah amount (including zero) for all active employees on the given date, independent of salary configuration or outlet. HR Admin and Super Admin only. A locked payroll day for any target on or after the effective date rejects the entire write.
- `create-rate`: `{ action, employeeId, monthlyBaseSalary, replaceOpenRate?, overtimeHourlyRate, mealAllowanceDaily?, effectiveFrom, effectiveTo? }` → `{ rateId }`. Money values use whole rupiah; base pay must be positive and other rates may be zero. An omitted or null meal amount inherits the applicable bulk rate. Monthly rate date ranges may not overlap. With `replaceOpenRate: true` the previous open monthly rate ends the day before the new rate begins, provided no locked dates are affected.
- `edit-scheduled-rate`: `{ action, rateId, monthlyBaseSalary, overtimeHourlyRate, mealAllowanceDaily?, effectiveFrom, effectiveTo? }` → `{ rateId }`. Atomically replaces an unused future version while retaining its employee and payroll outlet. Omitting `mealAllowanceDaily` preserves the scheduled amount; null follows the bulk rate. The new version must also start in the future, cannot overlap another version, and cannot cover a locked date.
- `cancel-scheduled-rate`: `{ action, rateId }` → `{ ok: true }`. Removes only the still-future version when its dates are not locked. Other versions and their effective dates are unchanged. Both scheduled-rate actions are restricted to HR Admin and Super Admin.
- `end-monthly-rate`: `{ action, rateId, effectiveTo }` → `{ ok: true }`. Sets the last paid date for an open monthly rate, including for a nonactive employee. Payroll lock requires an end date for nonactive employees with open monthly rates covering the period. Locked pay dates cannot be removed.
- `save-deduction-policy`: `{ action, outletId, effectiveFrom, basisPoints }` → `{ ok: true }`. Upserts the indicated outlet/date. `basisPoints` must specify `late30`, `late60`, `lateOver60`, `early30`, `early60`, `earlyOver60`, `missingPunch`, and `unexcused` as integers 0–10,000 (`75` means 0.75%).
- `create-preview`: `{ action, outletId, dateFrom, dateTo }` → `{ preview }`. Preview includes slips, `missingRateEmployees`, and `inactiveMonthlyEmployees`. When any monthly salary is missing, the preview totals are incomplete and cannot be used for payment.
- `refresh-preview`: `{ action, periodId }` → a newly computed preview while the period remains unlocked.
- `lock`: `{ action, periodId }` → atomically creates immutable slip snapshots and employee/day locks. It rejects missing rates, overlapping locks, and lock races. `PAYROLL_PENDING_REQUESTS` includes `details.workforceIds` and `details.pendingWorkforce`: pending workforce requests at the payroll outlet during the period, or on any employee date being locked. If an employee no longer has a slip, their draft items appear in `preview.unassignedAdditions` and must be removed or made payable before locking.
- `add-adjustment`: `{ action, slipId, amount, reason }` → `{ adjustmentId }`. `amount` is signed and non-zero. Adjustments never rewrite the original slip snapshot.
- `add-earning`: `{ action, periodId, employeeId, label, amount }` → `{ additionId }`. The employee must have a slip in the selected draft. `label` is 1–120 characters and `amount` is a whole rupiah from 1 to 1,000,000,000.
- `edit-earning`: `{ action, periodId, additionId, label, amount }` → `{ additionId }`. Edits an item within the selected draft without changing its employee.
- `delete-earning`: `{ action, periodId, additionId }` → `{ ok: true }`. Removes an item from the selected draft.

Rates are date-versioned. Closing an open rate does not rewrite locked payroll. Preview periods support create, list, and refresh only while unlocked. Locked period and slip snapshots have no update/delete API and are guarded by database triggers; monetary corrections are append-only signed adjustments.

Existing daily rate records and daily or mixed locked slips are retained for history. Unlocked previews must be recalculated using effective monthly rates. Archived daily rates and attendance snapshots never supply a new salary or deduction.

Existing overtime requests are retained only as historical records; they do not determine new overtime or block payroll. New previews use automatic attendance-based overtime when recalculated. Already locked slips keep their original amounts and snapshot fields.

### `GET /api/operations/payroll/export?periodId=...`

Returns a UTF-8 CSV scoped to the admin. It includes actual/payable hours, original/adjusted/final amounts, and `additions_amount` and `addition_items` columns.

## Employee API

### `GET /api/v1/mobile/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD`

Returns `{ slips, overtime, breaks, openBreak }`. Slips contain immutable itemized snapshots, separate signed adjustments, and final totals.

### `POST /api/v1/mobile/payroll`

- `start-break`: `{ action }` → `{ breakId }`; requires an active own check-in. Server time is persisted and only one open break is allowed.
- `end-break`: `{ action }`; closes the own open break using server time.

### `GET /api/v1/mobile/payroll/slips/{slipId}/print`

Returns a printable itemized HTML slip for the authenticated employee only. It displays paid/unpaid absence, actual/payable overtime, rates, deductions, custom earnings, immutable original net, signed adjustments, and final net. Historical approved-overtime fields may remain in old locked snapshots; new calculations do not require approval.

## Tables and exports

Owned tables are `payroll_rates`, `payroll_monthly_rates`, `payroll_attendance_policies`, `overtime_requests`, `employee_breaks`, `payroll_periods`, `payroll_period_days`, `payroll_slips`, `payroll_additions`, `payroll_adjustments`, and `payroll_employee_lock_days`.

Store exports:

- `ensurePayrollSchema(): Promise<void>`
- `assertPayrollUnlocked(employeeId: string, workDate: string): Promise<void>` throws `ApiProblem(409, "PAYROLL_LOCKED", ...)`.
- `assertNoOpenBreak(employeeId: string): Promise<void>` throws `ApiProblem(409, "OPEN_BREAK", ...)`.
- `listPayrollPeriods({ from?, to?, outletIds? }): Promise<PayrollPeriodSummary[]>`
- `listOvertimeEntries({ from, to, employeeId?, outletIds? }): Promise<OvertimeEntry[]>`

`payroll_employee_lock_days` has a unique `(employee_id, work_date)` key. Source-module mutations must check this table inside their mutation batch. Database triggers reject attendance record INSERT/UPDATE/DELETE, attendance adjustment INSERT, break changes, and overtime changes after lock. Conditional workforce absence and roster triggers are installed regardless of which feature schema initializes second. Slip UPDATE/DELETE and locked period UPDATE/DELETE abort at database level. Employee checkout is blocked while an open break exists.

## Audit and immutability

Rate creation and scheduled changes, break start/end, preview creation, draft earnings mutations, lock, and post-lock adjustment append audit records with actor, request ID, target, and relevant details. A locked snapshot includes employee/outlet identity, effective rate windows, daily roster/absence/attendance/break/overtime calculations, custom earnings, and totals. Post-lock adjustments are append-only records with signed amount, reason, actor and request ID.
