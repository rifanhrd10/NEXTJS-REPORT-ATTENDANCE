# SORA Attendance

SORA Attendance is a Cloudflare Worker application for retail employee attendance, dated rosters, leave approvals, operational reporting, and locked payroll. It uses vinext, React, D1, and private R2 evidence storage.

## Requirements

- Node.js `>=22.13.0`
- Cloudflare D1 binding named `DB`
- Private R2 binding named `EVIDENCE`

## Local setup

```bash
npm install
npm run dev
```

Admin sign-in uses a case-insensitive username, not the contact email. To set
the seeded Super Admin password on first sign-in, put the following in the
ignored `.dev.vars` file before starting the dev server:

```txt
ADMIN_BOOTSTRAP_USERNAME=superadmin
ADMIN_BOOTSTRAP_PASSWORD=<random password, minimum 12 characters>
```

No default password or signing secret exists. Create each employee PIN through the Super Admin/HR Admin employee form before mobile login.

## Interface and branding

- The admin sign-in uses the two-panel SORA layout on desktop and a single-column form on mobile. Employee sign-in remains at `/absensi`.
- Refresh validates the existing admin session before rendering. Active sessions render the admin workspace directly; signed-out or expired sessions render the login form.
- The admin workspace uses a navy/blue SORA theme with a persistent desktop sidebar and a collapsible phone drawer. Dashboard, calendar, rosters, approvals, payroll, reports, and master-data pages share the same cards, forms, tables, and icon system.
- The admin header identifies the current page and its navigation group. On narrow screens its navigation button opens a drawer with a scrollable menu and a fixed account footer. Escape closes the drawer and returns focus to the navigation button.
- Every admin menu opens with the same Dashboard-style panel: a blue top border, a section label and title, and relevant actions beside the title. Calendars, schedules, and approvals also use the Dashboard's metric tiles; reports and master data keep their lists, and payroll keeps its preview form.
- Admin section titles use one scale: 20 px on desktop and 18 px on phones at the default text size. Workflow tabs come before their filters and actions. Primary actions are blue; supporting actions are outlined. Empty panels use the same neutral dashed surface. The Dashboard retains its larger attendance total.
  Admin inputs use a light background, and visible periods use Indonesian date labels. Payroll dates stay intact even when a range takes two lines.
- Admin and employee app text uses 14–15 px for labels and content at the default browser text size. Form fields use 16 px on narrow or touch screens.
- Admin tables and employee attendance history share the same header and row styles. Numeric columns align right; wide tables scroll inside a labeled, keyboard-focusable region instead of widening the page.
- Calculation rules, tariff guidance, and attendance requirements are available in expandable help. Validation errors, unsent attendance status, and warnings about pay or irreversible actions remain visible.
- `/absensi` is the phone-first employee portal, with fixed bottom navigation for home, attendance, history, and self-service. Camera and location requirements remain unchanged.
- `public/sora-logo.png` and `public/sora-mark.png` are cropped transparent derivatives of the supplied SORA Software logo. The same cloud mark supplies the browser favicon, Apple touch icon, and 192/512px PWA icons.
- Browser titles and the installable application name use SORA Attendance. The `sora-attendance-pwa-v2` service-worker cache replaces the previous branding assets; cached attendance requests and authentication contracts are unchanged.
- Visual changes do not populate business data. Calendar totals reflect real assignments and attendance; a period without assigned rosters remains empty.


## Master data history

- **Posisi → Nonaktif** shows existing inactive positions. Edit a position's status to reactivate the same record; its name is still reserved while inactive. Renaming a different position to that name does not merge the two.
- **Karyawan → Nonaktif** shows deactivated employees. Deactivation revokes employee sessions without deleting the employee record, their code, or their attendance, requests, and payroll history. Edit the same record to reactivate it, rather than creating a duplicate.
- Master employee status is either **Aktif** or **Nonaktif**. Dated leave is handled in **Cuti & Persetujuan** and does not change the master status. The retired manual **Cuti** status migrates to **Nonaktif** to keep those accounts blocked until an admin explicitly reactivates them.
- **Laporan Absensi** opens with searchable active employees. Choose **Arsip karyawan** for inactive employees. Each report covers the first through the last day of one calendar month and remembers the selected month after refresh. The summary counts days with accepted check-ins, late arrivals, early departures, and excused days (including approved leave, permission, and sick days). Desktop uses a daily table; phones use compact rows with expandable shift and evidence details. **Koreksi** routes submissions to **Cuti & Persetujuan**. This report does not change payroll periods or the attendance evidence retention policy.
- **Unduh Excel** downloads the selected employee and month as an `.xlsx` workbook. **Ringkasan** shows the employee, month, and totals; **Rincian Harian** includes every date, outlet, shift, punches, deviation minutes, and status notes. Attendance photos are not embedded.
- On the **Laporan Absensi** list, **Unduh semua karyawan** exports one workbook for the selected month, with a summary row per employee and daily rows grouped by employee code. Choose an active **Outlet** to limit the list and workbook to employees based there and attendance recorded there; **Semua outlet** retains the full admin scope, including historical outlet records. The search box does not narrow the workbook. Select **Sertakan arsip** to include inactive employees in the same workbook.

## Retail operations

- **Dashboard** surfaces incomplete attendance after shift end, pending leave/permission/sick requests, and ended payroll previews awaiting review. Each action opens its operational page. The attendance snapshot compares accepted check-ins with dated rosters, distinguishes upcoming shifts from overdue arrivals, and ranks active outlets by issues. Dates follow each outlet's timezone. Review payroll deductions in **Lembur & Payroll**, not on the attendance dashboard.
- **Kalender Kehadiran** opens in **Minggu** on phones and **Bulan** on desktop. Both calendar views fit all seven columns on phones; an amber count marks a day that needs attention. Tap a date to see scheduled and actual times and status. Phone details use cards, and **Rekap** switches between **Per outlet** and **Per karyawan**; desktop keeps tables. The outlet recap lists only outlets with data matching the period and filters, including historical data at inactive outlets. Outlet and employee filters offer only active choices; past records remain visible with **Semua** selected. Phone filters show the selected names and status even when collapsed. Visible pages refresh every 30 seconds.
- **Jadwal Kerja** shows one Monday–Sunday card per employee. Pick Shift 1, Shift 2, Shift Full, or a day off on each date and save them together. Shift Full runs from the start of Shift 1 to the end of Shift 2 configured in **Outlet & Shift**. Use **Aksi jadwal** for bulk changes. History is recorded automatically without a reason field. Filters offer active choices only; saved schedules for inactive employees and outlets remain visible with **Semua** selected.
- **Cuti & Persetujuan** opens the approval queue. Open only the form you need for leave, permission, sick leave, or attendance correction. **Saldo** and **Pengganti penyetuju** are separate. Requesters cannot approve their own requests; paid entitlement usage excludes roster off days.
- **Lembur & Payroll** opens **Periode** for previews, locked slips, and adjustments. Review overtime in **Lembur** and configure monthly salaries, overtime rates, and deduction percentages in **Pengaturan**.
- New requests, balance grants, approval delegation, payroll previews, and payroll settings offer active master data only. Existing requests, payroll periods, and slips remain available. Use **Akhiri tarif bulanan** to close an open rate even after an employee is deactivated.
- Employees use **Layanan** under `/absensi` for schedules, swaps, requests, corrections, overtime, and breaks. In **Layanan → Gaji**, **Lihat slip** jumps to their private printable slips when available.
- On phones, admin tables keep **Aksi** visible while other columns scroll. The employee home header shows the assigned outlet and its address on separate lines.
- The employee **Beranda** shows the shift date, outlet clock, scheduled hours, and punches in one card. The primary action is **Absen masuk** or **Absen pulang** when eligible. Completed attendance, a day off, approved absence, or a missing shift shows its status without a punch button. An open overnight shift keeps its work date after midnight.
- HR and Super Admin can select **Karyawan → Daftarkan wajah**, confirm the active employee's consent, and capture a photo. **Terdaftar** appears only after the face enrollment provider confirms the employee.
- In **Absensi**, take a photo from the camera preview, then review the separate outlet radius and face verification results. Retake the photo or retry verification if needed. **Kirim absensi** stays disabled until both checks pass. The web flow requires a configured face verification provider, including in development.
- The employee **Riwayat** screen opens to the current calendar month and lets employees browse earlier months. It shows recorded days newest first, with local punch times and distinct indicators for missing punches, lateness, rejected attendance, and approved absences. Empty months show a message instead of blank dates. This does not change payroll periods.

Detailed contracts: [roster](docs/roster-operations.md), [requests and approvals](docs/workforce-requests.md), [payroll](docs/payroll-operations.md).

### Rollout requirements

Apply all pending migrations through `0014_full_roster_shift.sql` before deploying. Provision dated rosters before reopening employee attendance: check-in no longer guesses the nearest outlet/shift and rejects employees without a working assignment. Existing attendance evidence and locked payroll slips are retained.

Grant real leave entitlements; no automatic annual entitlement is invented. In **Lembur & Payroll**, set the monthly base salary and hourly overtime rate for each employee, then review the outlet's attendance deduction percentages. Lock only finished periods with configured salaries and resolved requests.

Direct `POST /api/attendance` corrections are removed. All callers must create a correction through `/api/operations/requests` and obtain approval. Approved corrections append immutable snapshots; subsequent corrections append new approvals rather than editing history. Locked payroll sources cannot be corrected; use an audited payroll adjustment.

`GET /api/operations/monitor?from=YYYY-MM-DD&to=YYYY-MM-DD` serves the calendar within the authenticated admin's outlet scope. Optional `outletId` and `employeeId` narrow results. Ranges are limited to 63 days; oversized evidence sets fail explicitly instead of producing a partial report. No roster means no inferred absence; absence is marked only after the scheduled shift ends. Status lateness uses the existing 10-minute operational threshold, while payroll follows its configured policy.

`GET /api/operations/dashboard` serves the authenticated, outlet-scoped daily snapshot and up to eight recent records. Approval counts use the request queue's default date window and include active delegations; these do not widen attendance or payroll scope. Payroll review counts ended preview periods, not a guarantee that each period can be locked.

## Production configuration

Required:

```txt
APP_ENV=production
ADMIN_BOOTSTRAP_USERNAME=superadmin
ADMIN_BOOTSTRAP_PASSWORD=<bootstrap secret; remove after credential creation>
FACE_VERIFICATION_URL=https://provider.example/verify
FACE_VERIFICATION_API_KEY=<provider secret>
EVIDENCE_RETENTION_DAYS=90
```

To enable **Daftarkan wajah**, also set `FACE_ENROLLMENT_URL` to the trusted provider's HTTPS enrollment endpoint. It uses the same credential and employee IDs as verification. See the [enrollment contract](docs/mobile-attendance-api.md#admin-face-enrollment).

Native Android/iOS builds also require device attestation in production:

```txt
DEVICE_ATTESTATION_VERIFY_URL=https://provider.example/attest
DEVICE_ATTESTATION_API_KEY=<provider secret>
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

Optional local enforcement flags:

```txt
MOBILE_REQUIRE_FACE_VERIFICATION=true
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

The outlet editor uses OpenStreetMap tiles and a submit-based Indonesian location search. Set `LOCATION_SEARCH_URL` only when routing searches through a self-hosted or contracted Nominatim-compatible provider; otherwise the public Nominatim endpoint is used for low-volume admin searches.

Production attendance fails closed when the face provider or private R2 evidence binding is unavailable. Native clients fail closed when attestation is unavailable. Browser sessions use `HttpOnly`, `SameSite=Strict` cookies; native clients receive opaque access and rotating refresh tokens.

## Database and deployment

```bash
npm run db:generate
npm run build
npm start
```

Apply every SQL file in `drizzle/` to the target D1 database before serving traffic. `.openai/hosting.json` declares `DB` and `EVIDENCE` bindings. The custom Worker entry at `worker/index.ts` injects bindings into the application and adds CSP, HSTS, clickjacking, referrer, permissions, and MIME-sniffing headers.

Existing admin passwords are preserved. The seeded admin (`adm-1`) signs in as
`superadmin`; other existing accounts receive `admin-<rowid>` usernames that
Super Admins can view or change in **Daftar admin**.

Health check: `GET /api/health`. A `503` means D1, R2, or a production verification provider is unavailable.

Evidence retention: a Super Admin calls `POST /api/admin/maintenance/retention`. The endpoint deletes at most 1,000 expired evidence objects per call and records the action in the append-only audit log. Repeat while `hasMore` is true. Automate this call from an authenticated operations job.

## Backup and restore

- Export D1 before every migration and at least daily with the Cloudflare D1 export workflow.
- Enable R2 object versioning or replication appropriate to the deployment account.
- Encrypt backup artifacts, restrict operators, and test restoration quarterly in an isolated environment.
- Keep D1 and R2 snapshots from the same maintenance window so evidence references remain consistent.
- Never copy production face evidence into developer machines.

## Security operations

- Rotate provider and bootstrap secrets immediately after exposure.
- Disable an employee or reset its PIN to revoke all mobile sessions.
- Reset an admin password to revoke its current sessions.
- Review `audit_logs` for authentication, master-data, attendance-adjustment, attendance-submit, and retention events.
- Do not make the R2 evidence bucket public. Evidence is served only through the authenticated, outlet-scoped API.

## Verification commands

```bash
npx tsc --noEmit
npm run lint
npm test
npm audit
```

`npm test` builds the Worker and runs isolated API integration tests with
in-memory D1/R2. CRUD coverage includes master data, dated rosters, shift swaps,
leave approvals, private attachments, overtime, and locked payroll workflows.
Master-data deletion is deactivation: historical references are preserved.
Changes to multiple master tables are committed in one D1 batch, so a duplicate
or invalid reference cannot leave half of the submitted master rows saved.

Both production and development dependency trees must remain at zero known vulnerabilities. The `esbuild` override keeps Drizzle Kit's legacy loader on the current patched compiler; verify `npm run db:generate` whenever that override changes.

Mobile API contract: `docs/mobile-attendance-api.md`. Machine-readable contract: `docs/openapi.yaml`.
