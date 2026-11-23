# Payroll operations

Payroll preserves the existing configurable regional daily-base-salary model for regular pay. An employee rate may override that daily rate, but hourly regular pay is never silently substituted. Overtime requires an explicit configured hourly rate; the application does not invent a statutory multiplier. A period containing approved overtime cannot be locked when that employee/date lacks an effective overtime rate.

## Time and amount model

- **Scheduled** comes from the dated roster snapshot. Overnight shifts end on the next date when `end <= start`.
- **Actual regular** is the overlap of the first check-in/latest check-out with the roster window, minus overlapping completed employee breaks.
- **Payable regular** is actual regular, except an approved paid absence pays the scheduled minutes and an unpaid absence pays zero.
- **Regular amount** is one configured daily rate when payable regular minutes are positive: employee override first, the check-in salary snapshot second, then the outlet region's configured daily base salary. Zero is a valid configured value at every level and is never replaced by a truthy fallback.
- **Lateness policy** is versioned with each employee rate. Visible defaults preserve the previous policy: 10-minute grace, IDR 10,000 deduction after grace, and daily-pay forfeiture after 20 minutes. HR can change every value and can disable forfeiture. Each slip day records late minutes, forfeiture, and the explanation.
- **Approved overtime** is the approved overtime window.
- **Actual overtime** is the overlap of recorded attendance and that approved window.
- **Payable overtime** is actual overtime minus overlapping completed breaks.
- Attendance deductions remain explicit line deductions. All monetary amounts are integer minor units (IDR uses whole rupiah).

## Authorization

All endpoints are private. Admin routes require an active admin cookie and resolve outlet-manager scope by either outlet ID or legacy outlet name. Outlet managers can view scoped payroll, compute previews, export, and decide overtime; only HR/Super Admin can configure rates, lock periods, or add signed post-lock monetary adjustments. Mutation routes require same-origin requests. Mobile routes accept an active employee bearer/cookie session, scope every object to that employee, and require same-origin for cookie authentication. The printable slip requires the same employee session and cannot be opened for another employee.

## Admin API

### `GET /api/operations/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD&periodId=...`

Returns `{ periods, overtime, rates, slips, employees, outlets, preview? }`. When `periodId` selects an unlocked period, `preview` contains its current recomputation and `slips` remains empty; when it selects a locked period, `slips` contains immutable snapshots. A missing or out-of-scope selected period returns `404`. Overtime rows expose `approvedMinutes`, `actualMinutes`, and `payableMinutes` separately. Period summaries expose regular, overtime, deductions, immutable original net, signed adjustment total, and final net.

### `POST /api/operations/payroll`

JSON actions:

- `create-rate`: `{ action, employeeId, regularDailyRate?, overtimeHourlyRate, lateGraceMinutes?, lateDeduction?, forfeitAfterMinutes?: number|null, currency, effectiveFrom, effectiveTo? }` → `{ rateId }`. `regularDailyRate` is an optional override; omission preserves the regional daily rate. Explicit zero values are preserved for the regular override, overtime rate, grace, and deduction; they are not replaced by defaults. Omitted policy fields use the visible previous-policy defaults `10`, `10000`, and `20`; explicit `null` disables forfeiture. Rate windows for an employee may not overlap.
- `create-preview`: `{ action, outletId, dateFrom, dateTo }` → `{ preview }`. Preview includes slips and `missingRateEmployees`.
- `refresh-preview`: `{ action, periodId }` → a newly computed preview while the period remains unlocked.
- `lock`: `{ action, periodId }` → atomically creates immutable slip snapshots and employee/day locks. It rejects missing rates, pending overlapping overtime/workforce requests, overlapping locks, and lock races.
- `decide-overtime`: `{ action, overtimeId, decision, approvedStart, approvedEnd, reason }`. Decision must win a guarded pending-row update. Approved hours may be narrowed but may not overlap roster hours.
- `add-adjustment`: `{ action, slipId, amount, reason }` → `{ adjustmentId }`. `amount` is signed and non-zero. Adjustments never rewrite the original slip snapshot.

Rates are versioned create/list records rather than mutable rows. Preview periods support create, list, and refresh only while unlocked. After `lock`, period and slip snapshots have no update/delete API and database triggers reject direct update/delete; corrections are append-only signed adjustments, which are immutable themselves.

### `GET /api/operations/payroll/export?periodId=...`

Returns a UTF-8 CSV scoped to the admin. It includes approved/actual/payable hours and original/adjusted/final amounts.

## Employee API

### `GET /api/v1/mobile/payroll?from=YYYY-MM-DD&to=YYYY-MM-DD`

Returns `{ slips, overtime, breaks, openBreak }`. Slips contain immutable itemized snapshots, separate signed adjustments, and final totals.

### `POST /api/v1/mobile/payroll`

- `request-overtime`: `{ action, workDate, start, end, reason }` → `{ overtimeId }`. A work roster is required.
- `cancel-overtime`: `{ action, overtimeId }`; only a pending own request can be cancelled.
- `start-break`: `{ action }` → `{ breakId }`; requires an active own check-in. Server time is persisted and only one open break is allowed.
- `end-break`: `{ action }`; closes the own open break using server time.

### `GET /api/v1/mobile/payroll/slips/{slipId}/print`

Returns a printable itemized HTML slip for the authenticated employee only. It displays paid/unpaid absence, approved/actual/payable overtime, rates, deductions, immutable original net, signed adjustments, and final net.

## Tables and exports

Owned tables are `payroll_rates`, `overtime_requests`, `employee_breaks`, `payroll_periods`, `payroll_period_days`, `payroll_slips`, `payroll_adjustments`, and `payroll_employee_lock_days`.

Store exports:

- `ensurePayrollSchema(): Promise<void>`
- `assertPayrollUnlocked(employeeId: string, workDate: string): Promise<void>` throws `ApiProblem(409, "PAYROLL_LOCKED", ...)`.
- `assertNoOpenBreak(employeeId: string): Promise<void>` throws `ApiProblem(409, "OPEN_BREAK", ...)`.
- `listPayrollPeriods({ from?, to?, outletIds? }): Promise<PayrollPeriodSummary[]>`
- `listOvertimeEntries({ from, to, employeeId?, outletIds? }): Promise<OvertimeEntry[]>`

`payroll_employee_lock_days` has a unique `(employee_id, work_date)` key. Source-module mutations must check this table inside their mutation batch. Database triggers reject attendance record INSERT/UPDATE/DELETE, attendance adjustment INSERT, break changes, and overtime changes after lock. Conditional workforce absence and roster triggers are installed regardless of which feature schema initializes second. Slip UPDATE/DELETE and locked period UPDATE/DELETE abort at database level. Employee checkout is blocked while an open break exists.

## Audit and immutability

Rate creation, overtime request/decision/cancellation, break start/end, preview creation, lock, and post-lock adjustment append audit records with actor, request ID, target, and relevant details. A locked snapshot includes employee/outlet identity, effective rate windows, daily roster/absence/attendance/break/overtime calculations, and totals. Post-lock adjustments are append-only records with signed amount, reason, actor and request ID.
