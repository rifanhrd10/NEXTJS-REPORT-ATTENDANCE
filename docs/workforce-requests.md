# Permohonan tenaga kerja

Fitur ini menangani cuti, izin, sakit, dan koreksi absensi. Semua tanggal menggunakan `YYYY-MM-DD`. Admin wajib memiliki sesi cookie; mobile menerima bearer token atau cookie. Mutasi berbasis cookie wajib same-origin.

## Perilaku data

- Cuti/izin/sakit multi-hari menghasilkan satu `workforce_absences` per tanggal dalam batch persetujuan yang sama.
- Saldo tidak memiliki default hukum. HR/Super Admin memberi grant bertanggal (`validFrom`–`expiresOn`). Persetujuan berbayar mengalokasikan grant yang paling cepat kedaluwarsa dan mengurangi saldo secara atomik.
- Employee selalu mengajukan tanpa menentukan status berbayar. Approver menetapkan `paid` saat menyetujui.
- Rentang absence tetap menyimpan satu row kalender per tanggal untuk blok check-in dan kalender. Persetujuan wajib memiliki roster lengkap; hanya tanggal `kind=work` yang berstatus paid dan mengurangi saldo. Hari `off` tetap tercatat tetapi `paid=false`. `chargedDays`/`approvedDays` pada respons adalah jumlah hari kerja yang dibebankan.
- Sebelum approval, staffing minimum untuk roster kerja diperiksa. Kekurangan staf hanya dapat dioverride dengan alasan eksplisit 12–1000 karakter yang tersimpan bersama keputusan.
- Payroll terkunci menghasilkan `PAYROLL_LOCKED`; trigger database menutup race approval/lock. Absence tidak dapat disetujui bila ada Masuk/Pulang aktif (`ACTIVE_ATTENDANCE`), sedangkan check-in mobile ditolak bila sudah ada absence (`ABSENCE_CONFLICT`).
- Koreksi hanya satu tanggal, hanya Masuk/Pulang, dan menyimpan snapshot efektif absensi saat pengajuan. Outlet, shift, tanggal lokal (termasuk Pulang shift overnight), keterlambatan, potongan dari `penalty_rules`, status, region, dan upah harian dihitung server dari roster/outlet. Persetujuan gagal dengan `CORRECTION_SNAPSHOT_STALE` bila sumber berubah, lalu menambahkan satu `attendance_adjustments` immutable dalam batch keputusan.
- Approval membuat token sumber dari roster seluruh staf outlet terkait, requirements, posisi/status employee, absence, attendance, dan adjustment. Claim batch hanya tersimpan bila token masih sama; perubahan konkuren membatalkan seluruh batch dengan `APPROVAL_SOURCE_STALE`.
- Pembuat admin tidak dapat menyetujui permohonannya sendiri (`SELF_APPROVAL_FORBIDDEN`). Delegasi memiliki principal, delegate, outlet, dan rentang tanggal. Outlet Manager hanya melihat outlet sendiri atau delegasi aktif.
- Lampiran privat disimpan di binding R2 `EVIDENCE`. Hanya PDF/JPEG/PNG, maksimal 10 MiB, dan hanya requester atau approver berscope yang dapat membaca.
- Permohonan tidak memiliki operasi hapus: permohonan `pending` dibatalkan agar jejak audit tetap utuh, sedangkan keputusan dan adjustment koreksi bersifat immutable. Hanya lampiran permohonan `pending` yang dapat dihapus.

## Admin requests

### `GET /api/operations/requests`

Query: `from`, `to`, opsional `status=pending|approved|rejected|cancelled`. Respons:

```json
{"ok":true,"from":"2026-01-01","to":"2026-12-31","pendingCount":2,"requests":[]}
```

### `POST /api/operations/requests`

Membuat absence (201):

```json
{"action":"create","employeeId":"emp-1","kind":"leave","startDate":"2026-12-01","endDate":"2026-12-03","reason":"Keperluan keluarga","paid":true}
```

Membuat koreksi (nilai finansial dari client diabaikan):

```json
{"action":"create","employeeId":"emp-1","kind":"correction","startDate":"2026-11-20","endDate":"2026-11-20","reason":"Jam masuk belum tercatat","paid":false,"records":[{"outletId":"outlet-1","shiftKey":"shift1","type":"Masuk","time":"2026-11-20T01:05:00.000Z"}]}
```

Memutus:

```json
{"action":"decide","requestId":"uuid","decision":"approve","decisionNote":"Dokumen dan jadwal diperiksa","paid":true,"capacityOverrideReason":"Disetujui karena ada tenaga pengganti lintas shift"}
```

`capacityOverrideReason` dihilangkan bila kapasitas cukup. Untuk menolak gunakan `decision: "reject"`. Membatalkan pending: `{"action":"cancel","requestId":"uuid"}`.

## Saldo

- `GET /api/operations/requests/balances?employeeId=emp-1&asOf=2026-11-23` → `{"ok":true,"balances":[]}`. Respons memuat grant yang aktif pada `asOf`; tanggal berlaku dan expiry ditampilkan pada tiap saldo.
- `POST /api/operations/requests/balances` (Super Admin/HR):

```json
{"employeeId":"emp-1","kind":"leave","days":12,"validFrom":"2026-01-01","expiresOn":"2026-12-31","note":"Saldo cuti 2026"}
```

Respons 201: `{"ok":true,"grantId":"uuid"}`.

## Delegasi

- `GET /api/operations/requests/delegations` → `{"ok":true,"delegations":[]}`. Manager hanya melihat delegasi yang melibatkan dirinya.
- Buat: `POST` body `{"action":"create","principalAdminId":"manager-1","delegateAdminId":"manager-2","outletId":"outlet-1","validFrom":"2026-12-01","validTo":"2026-12-10","reason":"Pengganti selama dinas luar"}`.
- Hapus: `POST` body `{"action":"delete","delegationId":"uuid"}`.

## Mobile

- `GET /api/v1/mobile/requests?from=...&to=...&status=...` → `{"ok":true,"from":"...","to":"...","pendingCount":0,"requests":[],"balances":[],"correctionOptions":[]}`. `balances` hanya memuat grant aktif pada tanggal server. `correctionOptions` hanya memuat roster kerja milik employee, termasuk outlet, shift, jam snapshot, dan timezone.
- Buat (201): `POST /api/v1/mobile/requests` body `{"action":"create","kind":"sick","startDate":"2026-11-23","endDate":"2026-11-24","reason":"Pemulihan sesuai surat dokter"}`.
- Koreksi employee menggunakan `kind: "correction"`, satu tanggal, dan `records` Masuk/Pulang seperti endpoint admin. Server mempertahankan counterpart efektif bila hanya satu record diubah, lalu menghitung ulang seluruh nilai finansial.
- Batalkan pending: body `{"action":"cancel","requestId":"uuid"}`.

## Lampiran

Admin memakai `/api/operations/requests/{requestId}/attachment`; employee memakai `/api/v1/mobile/requests/{requestId}/attachment`.

- `PUT`: body raw file, header `Content-Type: application/pdf|image/jpeg|image/png`, `X-File-Name` nama asli. Respons 201 `{"ok":true,"attachment":{"name":"...","contentType":"...","size":123}}`.
- `GET`: stream privat dengan `Content-Disposition: attachment` dan `Cache-Control: private, no-store`.
- `DELETE`: menghapus referensi pending lalu objek R2.

## Integrasi

- `ensureWorkforceSchema()` menginisialisasi schema runtime.
- `listApprovedAbsences(from,to)` dan `getEmployeeAbsence(employeeId,workDate)` dipakai kalender, laporan, dan blok check-in.
- `getDelegatedOutletIds(adminId,date)` dapat dipakai roster/payroll untuk otorisasi spesifik modul; fungsi ini tidak memperluas akses attendance umum.
- Panel: `RequestsAdminPanel` dan `RequestsEmployeePanel` dari `app/operations/requests-panel.tsx`.
