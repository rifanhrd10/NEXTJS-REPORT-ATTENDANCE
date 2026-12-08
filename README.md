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
- The admin workspace follows the blue SORA design handoff: a white sidebar, breadcrumb bar, page headings above the content, and shared panel, form, and table styles. New sessions open **Dashboard**; the last permitted tab is restored on refresh.
- The account menu at the bottom of the sidebar contains outlet scope, the employee portal link, and sign-out. On phones the sidebar becomes a drawer; Escape closes it and returns focus to the navigation button.
- Workflow tabs precede filters and actions. Primary actions are blue, supporting actions are outlined, and validation and empty states stay within the relevant panel. Pay periods retain their selected dates when a label wraps.
- Admin and employee app text uses 14–15 px for labels and content at the default browser text size. Form fields use 16 px on narrow or touch screens.
- Admin data tables use a light header and row dividers. Numeric columns align right; wide tables scroll inside a labeled, keyboard-focusable region instead of widening the page.
- Calculation rules, tariff guidance, and attendance requirements are available in expandable help. Validation errors, unsent attendance status, and warnings about pay or irreversible actions remain visible.
- `/absensi` is the phone-first employee portal. Home, attendance, history, and self-service scroll above a solid bottom menu that stays visible without covering content. When a photo is captured, the attendance action sits above the menu. Camera and location requirements remain unchanged.
- `public/sora-logo.png` and `public/sora-mark.png` are cropped transparent derivatives of the supplied SORA Software logo. The same cloud mark supplies the browser favicon, Apple touch icon, and 192/512px PWA icons.
- Browser titles and the installable application name use SORA Attendance. The `sora-attendance-pwa-v2` service-worker cache replaces the previous branding assets; cached attendance requests and authentication contracts are unchanged.
- Visual changes do not populate business data. Calendar totals reflect real assignments and attendance; a period without assigned rosters remains empty.


## Master data history

- Region/outlet edits and region/outlet/admin deactivation submit only the affected record; they do not resend stale copies of unrelated master records.
- **Posisi → Nonaktif** shows existing inactive positions. Edit a position's status to reactivate the same record; its name is still reserved while inactive. Renaming a different position to that name does not merge the two.
- **Karyawan → Nonaktif** shows deactivated employees. Deactivation revokes employee sessions without deleting the employee record, their code, or their attendance, requests, and payroll history. Edit the same record to reactivate it, rather than creating a duplicate.
- Master employee status is either **Aktif** or **Nonaktif**. Dated leave is handled in **Cuti & Persetujuan** and does not change the master status. The retired manual **Cuti** status migrates to **Nonaktif** to keep those accounts blocked until an admin explicitly reactivates them.
- **Laporan Absensi** opens with searchable active employees. Choose **Arsip karyawan** for inactive employees. Each report covers the first through the last day of one calendar month and remembers the selected month after refresh. The summary counts days with accepted check-ins, late arrivals, early departures, and excused days (including approved leave, permission, and sick days). Desktop uses a daily table; phones use compact rows with expandable shift and evidence details. **Koreksi** routes submissions to **Cuti & Persetujuan**. This report does not change payroll periods or the attendance evidence retention policy.
- **Unduh Excel** downloads the selected employee and month as an `.xlsx` workbook. **Ringkasan** shows the employee, month, and totals; **Rincian Harian** includes every date, outlet, shift, punches, deviation minutes, and status notes. Attendance photos are not embedded.
- On the **Laporan Absensi** list, **Unduh semua karyawan** exports one workbook for the selected month, with a summary row per employee and daily rows grouped by employee code. Choose an active **Outlet** to limit the list and workbook to employees based there and attendance recorded there; **Semua outlet** retains the full admin scope, including historical outlet records. The search box does not narrow the workbook. Select **Sertakan arsip** to include inactive employees in the same workbook.

## Retail operations

- **Dashboard** shows today's actual roster and accepted check-ins in a navy attendance panel with a per-outlet matrix (one square per scheduled employee, or a proportional bar for larger teams). The outlet filter scopes attendance, outlet comparisons, and recent activity. The action queue opens incomplete attendance, pending employee requests, or ended payroll previews. Dates follow each outlet's timezone.
- **Kalender Kehadiran** opens in **Minggu** on phones and **Bulan** on desktop. Select a date to see scheduled shifts, punches, and status; on wide screens its detail sits beside the calendar. Both views fit all seven columns on phones, with an amber count for days needing attention. **Rekap** can show **Per outlet** or **Per karyawan** on phones. Only active outlets and employees appear as filter choices; historical records remain visible with **Semua** selected. Visible pages refresh every 30 seconds.
- **Jadwal Kerja** shows a Monday–Sunday roster matrix on desktop and weekly cards on phones. Pick Shift 1, Shift 2, Shift Full, or a day off on each date and save them together. Shift Full runs from the start of Shift 1 to the end of Shift 2 configured in **Outlet & Shift**. Use **Aksi jadwal** for bulk changes; deletion confirms the affected dates. History is recorded automatically without a reason field. Filters offer active choices only; saved schedules for inactive employees and outlets remain visible with **Semua** selected.
- Invalid or empty roster-history date ranges show validation instead of breaking the page. Schedule inputs freeze during saves, and employee schedule responses cannot overwrite a newer period selection.
- Shift exchange requests and approvals are removed. Admins change schedules manually using single-date or bulk edits; employees have a read-only schedule. Existing exchange/audit records are retained, and old pending exchanges no longer block manual edits.
- Employees submit leave, permission, and sick requests directly in **Layanan → Permohonan**. The manager of the request outlet makes one decision in **Cuti & Persetujuan**; HR or Super Admin can decide when needed. There is no second approval and no approver delegation. Attendance corrections and dated balances remain separate. Paid entitlement usage excludes roster off days.
- Balance grants disable their form until the save and refresh finish, preventing duplicate grants from repeated clicks. Switching employees clears the previous balances and ignores late responses for an earlier selection.
- **Lembur & Payroll** opens the monthly payroll workflow. **Lembur**, **Riwayat gaji**, and **Pengaturan gaji** separate automatic overtime, locked slips, and configuration. Overtime requires matching accepted check-in/checkout and counts the time after the scheduled shift ends. Early arrival does not count; Full Shift uses its full scheduled end. There is no overtime request or break logging.
- Custom payroll dates keep their starting month when switching back to a full month. Settings wait for the matching response before displaying tariffs; controls remain disabled while changes are pending.
- New requests, balance grants, payroll previews, and payroll settings offer active master data only. Existing requests, payroll periods, and slips remain available. Use **Akhiri tarif bulanan** to close an open rate even after an employee is deactivated.
- In **Layanan** under `/absensi`, the employee schedule opens with the first three shifts or days off in the selected period. Expand the rest of the schedule or its change history when needed. Request forms open from their own actions; the period navigation applies to request history. Unsent form entries stay in the current app session when switching menus and are cleared on refresh or logout. **Gaji** shows automatic overtime and private printable slips.
- On phones, admin tables keep **Aksi** visible while other columns scroll. The employee home header shows the assigned outlet and its address on separate lines.
- The employee **Beranda** shows the shift date, outlet clock, scheduled hours, and punches in one card. The primary action is **Absen masuk** or **Absen pulang** when eligible. Completed attendance, a day off, approved absence, or a missing shift shows its status without a punch button. An open overnight shift keeps its work date after midnight.
- In **Absensi**, take or retake a photo and check the outlet location. **Kirim absensi** stays disabled until the location check passes. The photo is only uploaded when submitted and is kept as private evidence; there is no face enrollment or biometric check.
- The employee **Riwayat** screen opens to the current calendar month and lets employees browse earlier months. It shows recorded days newest first, with local punch times and distinct indicators for missing punches, lateness, rejected attendance, and approved absences. Empty months show a message instead of blank dates. This does not change payroll periods.

Detailed contracts: [roster](docs/roster-operations.md), [requests and approvals](docs/workforce-requests.md), [payroll](docs/payroll-operations.md).

### Rollout requirements

Apply all pending migrations through `0020_retire_employee_breaks.sql` before deploying. Legacy exchange, overtime request, and break records are retained but no longer block checkout or closing payroll. Workforce-request blockers remain enforced. Attendance still requires a valid dated roster; existing evidence and locked slips are retained.

Grant real leave entitlements; no automatic annual entitlement is invented. In **Lembur & Payroll**, set the monthly base salary and hourly overtime rate for each employee, then review the outlet's attendance deduction percentages. Lock only finished periods with configured salaries and resolved requests.

Direct `POST /api/attendance` corrections are removed. All callers must create a correction through `/api/operations/requests` and obtain approval. Approved corrections append immutable snapshots; subsequent corrections append new approvals rather than editing history. Locked payroll sources cannot be corrected; use an audited payroll adjustment.

`GET /api/operations/monitor?from=YYYY-MM-DD&to=YYYY-MM-DD` serves the calendar within the authenticated admin's outlet scope. Optional `outletId` and `employeeId` narrow results. Ranges are limited to 63 days; oversized evidence sets fail explicitly instead of producing a partial report. No roster means no inferred absence; absence is marked only after the scheduled shift ends. Status lateness uses the existing 10-minute operational threshold, while payroll follows its configured policy.

`GET /api/operations/dashboard` serves the authenticated, outlet-scoped daily snapshot and up to eight recent records. Outlet Manager approval counts include only requests from the manager's own outlet. Payroll review counts ended preview periods, not a guarantee that each period can be locked.

## Production configuration

Required:

```txt
APP_ENV=production
ADMIN_BOOTSTRAP_USERNAME=superadmin
ADMIN_BOOTSTRAP_PASSWORD=<bootstrap secret; remove after credential creation>
EVIDENCE_RETENTION_DAYS=90
```

Native Android/iOS builds also require device attestation in production:

```txt
DEVICE_ATTESTATION_VERIFY_URL=https://provider.example/attest
DEVICE_ATTESTATION_API_KEY=<provider secret>
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

Optional local enforcement flags:

```txt
MOBILE_REQUIRE_DEVICE_ATTESTATION=true
```

The outlet editor uses OpenStreetMap tiles and a submit-based Indonesian location search. Set `LOCATION_SEARCH_URL` only when routing searches through a self-hosted or contracted Nominatim-compatible provider; otherwise the public Nominatim endpoint is used for low-volume admin searches.

Attendance requires the private R2 evidence binding. Native clients fail closed when device attestation is unavailable. Browser sessions use `HttpOnly`, `SameSite=Strict` cookies; native clients receive opaque access and rotating refresh tokens.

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

### VPS automatic deployment

GitHub Actions checks pull requests to `main` and automatically deploys successful pushes to `main` to `hris.bayaro.id`. Manual runs must also target `main`. Lint, build, API tests, TypeScript, and deployment migration tests must pass before deployment. Production deployments run one at a time.

Installed dependencies are cached by runner platform, Node version, and the exact lockfile. Lint, build/API tests, and TypeScript run concurrently; any failed check blocks deployment. Release uploads use fast parallel gzip compression. Cache misses, runner queues, upload throughput, and database backup size affect deployment time; there is no fixed one-minute guarantee.

The runner uploads a Linux-built release over SSH using the repository secrets `HRIS_DEPLOY_KEY` and `HRIS_KNOWN_HOSTS`. The dedicated SSH key is restricted to the server-side deployment command; do not use a personal root key. The deploy entrypoint is installed separately on the VPS at `/home/ubuntu/hris-deploy/deploy.sh`.

The VPS keeps releases under `/www/wwwroot/hris.bayaro.id/releases` and the active release behind `current`. Database and private evidence live in `shared/state`, outside release directories. Environment secrets belong in `shared/.dev.vars` and are never packaged in CI. Each deployment stops attendance briefly, backs up state under `backups`, checks and applies SQL migrations, switches releases, and verifies `/api/health`. Failure restores the previous release and backed-up state. Failed state is retained for investigation. Backups and old releases require disk monitoring and periodic operator cleanup.

The migration runner records checksums in `hris_deploy_migrations` and rejects edited or missing applied migrations. A legacy database without a ledger requires a one-time, explicit `deploy/migrate.py --adopt-legacy` bootstrap while the application is stopped; this verifies its baseline schema before adopting migrations 0000–0005. Normal CI deployments never automatically adopt an unknown schema.

DNS and HTTPS certificate provisioning are independent of application deployment. A healthy loopback deployment does not prove that public DNS or TLS is configured.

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
in-memory D1/R2. CRUD coverage includes master data, dated rosters, manual roster edits,
leave approvals, private attachments, overtime, and locked payroll workflows.
Master-data deletion is deactivation: historical references are preserved.
Changes to multiple master tables are committed in one D1 batch, so a duplicate
or invalid reference cannot leave half of the submitted master rows saved.

Both production and development dependency trees must remain at zero known vulnerabilities. The `esbuild` override keeps Drizzle Kit's legacy loader on the current patched compiler; verify `npm run db:generate` whenever that override changes.

Mobile API contract: `docs/mobile-attendance-api.md`. Machine-readable contract: `docs/openapi.yaml`.
