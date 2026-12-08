# Permohonan tenaga kerja

Fitur ini menangani cuti, izin, sakit, dan koreksi absensi. Semua tanggal menggunakan `YYYY-MM-DD`. Admin wajib memiliki sesi cookie; mobile menerima bearer token atau cookie. Mutasi berbasis cookie wajib same-origin.

## Perilaku data

- Cuti/izin/sakit multi-hari menghasilkan satu `workforce_absences` per tanggal dalam batch persetujuan yang sama.
- Saldo tidak memiliki default hukum. HR/Super Admin memberi grant bertanggal (`validFrom`–`expiresOn`). Persetujuan berbayar mengalokasikan grant yang paling cepat kedaluwarsa dan mengurangi saldo secara atomik.
- Employee selalu mengajukan tanpa menentukan status berbayar. Approver menetapkan `paid` saat menyetujui.
- Rentang absence tetap menyimpan satu row kalender per tanggal untuk blok check-in dan kalender. Persetujuan wajib memiliki roster lengkap; hanya tanggal `kind=work` yang berstatus paid dan mengurangi saldo. Hari `off` tetap tercatat tetapi `paid=false`. `chargedDays`/`approvedDays` pada respons adalah jumlah hari kerja yang dibebankan.
- Payroll terkunci menghasilkan `PAYROLL_LOCKED`; trigger database menutup race approval/lock. Absence tidak dapat disetujui bila ada Masuk/Pulang aktif (`ACTIVE_ATTENDANCE`), sedangkan check-in mobile ditolak bila sudah ada absence (`ABSENCE_CONFLICT`).
- Koreksi hanya satu tanggal, hanya Masuk/Pulang, dan menyimpan snapshot efektif absensi saat pengajuan. Outlet, shift, tanggal lokal (termasuk Pulang shift overnight), keterlambatan, potongan dari `penalty_rules`, status, region, dan upah harian dihitung server dari roster/outlet. Persetujuan gagal dengan `CORRECTION_SNAPSHOT_STALE` bila sumber berubah, lalu menambahkan satu `attendance_adjustments` immutable dalam batch keputusan.
- Approval membuat token sumber dari roster, ketidakhadiran disetujui, absensi, dan koreksi karyawan terkait. Claim batch hanya tersimpan bila token masih sama; perubahan konkuren membatalkan seluruh batch dengan `APPROVAL_SOURCE_STALE`.
- Karyawan mengajukan cuti, izin, dan sakit langsung dari aplikasi. Kepala toko untuk outlet permohonan, HR Admin, atau Super Admin bisa memberi satu keputusan akhir; tidak ada tahap kedua. Kepala toko hanya mengakses outlet sendiri. Delegasi lama disimpan sebagai arsip dan tidak memberi akses. Super Admin dapat menyetujui atau menolak permohonan yang dibuatnya sendiri; HR Admin dan Kepala toko tetap ditolak dengan `SELF_APPROVAL_FORBIDDEN`. Pengecualian Super Admin tidak melewati validasi koreksi, penguncian payroll, atau pencatatan audit.
- Lampiran privat disimpan di binding R2 `EVIDENCE`. Hanya PDF/JPEG/PNG, maksimal 10 MiB, dan hanya requester atau approver berscope yang dapat membaca.
- Permohonan tidak memiliki operasi hapus: permohonan `pending` dibatalkan agar jejak audit tetap utuh, sedangkan keputusan dan adjustment koreksi bersifat immutable. Hanya lampiran permohonan `pending` yang dapat dihapus.

## Admin requests

### `GET /api/operations/requests`

Query: `from`, `to`, opsional `status=pending|approved|rejected|cancelled`. Respons:

```json
{"ok":true,"from":"2026-01-01","to":"2026-12-31","pendingCount":2,"requests":[]}
```

### `POST /api/operations/requests`

Admin hanya membuat permohonan koreksi absensi. Cuti, izin, dan sakit diajukan dari aplikasi karyawan.

Membuat koreksi (nilai finansial dari client diabaikan):

```json
{"action":"create","employeeId":"emp-1","kind":"correction","startDate":"2026-11-20","endDate":"2026-11-20","reason":"Jam masuk belum tercatat","paid":false,"records":[{"outletId":"outlet-1","shiftKey":"shift1","type":"Masuk","time":"2026-11-20T01:05:00.000Z"}]}
```

Memutus:

```json
{"action":"decide","requestId":"uuid","decision":"approve","decisionNote":"Dokumen dan jadwal diperiksa","paid":true}
```

Untuk menolak gunakan `decision: "reject"`. Membatalkan pending: `{"action":"cancel","requestId":"uuid"}`.

## Saldo

- `GET /api/operations/requests/balances?employeeId=emp-1&asOf=2026-11-23` → `{"ok":true,"balances":[]}`. Respons memuat grant yang aktif pada `asOf`; tanggal berlaku dan expiry ditampilkan pada tiap saldo.
- `POST /api/operations/requests/balances` (Super Admin/HR):

```json
{"employeeId":"emp-1","kind":"leave","days":12,"validFrom":"2026-01-01","expiresOn":"2026-12-31","note":"Saldo cuti 2026"}
```

Respons 201: `{"ok":true,"grantId":"uuid"}`.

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
- Panel: `RequestsAdminPanel` dan `RequestsEmployeePanel` dari `app/operations/requests-panel.tsx`.
