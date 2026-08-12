# Dokumentasi API Mobile Absensi Karyawan

Dokumen ini khusus untuk aplikasi Android/iOS bagian absensi karyawan. Admin tetap memakai dashboard web.

Base URL produksi mengikuti domain aplikasi, contoh:

```txt
https://domain-anda.com
```

Semua request/response memakai JSON.

## Ringkasan flow aplikasi Android

1. Karyawan login memakai `kode karyawan 4 digit` dan `tanggal lahir dd/mm/yyyy`.
2. App menyimpan token dari response login.
3. App mengambil profil dengan `/api/mobile/me`.
4. App mengambil status hari ini dengan `/api/mobile/attendance/today`.
5. Saat karyawan absen:
   - app ambil GPS akurasi tinggi;
   - app verifikasi wajah di sisi Android;
   - app kirim foto wajah + lokasi ke `/api/mobile/attendance/submit`.
6. Riwayat mobile memakai `/api/mobile/attendance/history`, periode sama dengan laporan/gaji:
   - Periode 1: tanggal 29 sampai 13
   - Periode 2: tanggal 14 sampai 28

## Authentication

Setelah login, semua endpoint selain login wajib pakai header:

```http
Authorization: Bearer <token>
```

Token berlaku 30 hari.

Untuk production, siapkan secret environment:

```txt
MOBILE_API_SECRET=<secret panjang random>
```

Kalau secret tidak diset, API memakai secret development bawaan. Jangan pakai secret bawaan untuk production.

## 1. Login karyawan

```http
POST /api/mobile/auth/login
Content-Type: application/json
```

Body:

```json
{
  "code": "1002",
  "birthDate": "10/10/1995"
}
```

Response sukses:

```json
{
  "ok": true,
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "tokenType": "Bearer",
  "expiresIn": 2592000,
  "employee": {
    "id": "emp-xxx",
    "name": "Rifan Hardiyan",
    "code": "1002",
    "birthDate": "10/10/1995",
    "outletId": "outlet-xxx",
    "position": "Kapster",
    "status": "Aktif",
    "faceEnrollment": "Terdaftar"
  },
  "homeOutlet": {
    "id": "outlet-xxx",
    "regionId": "region-xxx",
    "name": "Outlet Kartini",
    "address": "...",
    "latitude": -6.127037,
    "longitude": 106.909973,
    "radius": 120,
    "timezone": "Asia/Jakarta",
    "shifts": {
      "shift1": { "name": "Pagi", "start": "08:00", "end": "16:00" },
      "shift2": { "name": "Sore", "start": "14:00", "end": "22:00" }
    }
  },
  "homeRegion": {
    "id": "region-xxx",
    "code": "TMG",
    "dailyBaseSalary": 18000,
    "name": "Temanggung"
  },
  "period": {
    "key": "period1",
    "label": "Periode 1 · 29 Juli–13 Agustus",
    "startDate": "2026-07-29",
    "endDate": "2026-08-13",
    "days": [
      { "key": "2026-07-29", "label": "29 Jul" }
    ]
  }
}
```

Response gagal:

```json
{
  "ok": false,
  "code": "INVALID_CREDENTIALS",
  "error": "Kode karyawan atau tanggal lahir tidak cocok."
}
```

## 2. Profil sesi aktif

```http
GET /api/mobile/me
Authorization: Bearer <token>
```

Response sama seperti data profil pada login, tanpa membuat token baru.

## 3. Status absensi hari ini

```http
GET /api/mobile/attendance/today
Authorization: Bearer <token>
```

Optional query:

```http
GET /api/mobile/attendance/today?date=2026-08-12
```

Response:

```json
{
  "ok": true,
  "date": "2026-08-12",
  "phase": "sudah_masuk",
  "checkIn": {
    "id": "att-mobile-emp-xxx-masuk-2026-08-12",
    "type": "Masuk",
    "time": "2026-08-12T01:23:00.000Z",
    "outletId": "outlet-xxx",
    "shiftKey": "shift1",
    "lateMinutes": 0,
    "deduction": 0,
    "status": "Tepat waktu"
  },
  "checkOut": null,
  "note": null,
  "records": []
}
```

Nilai `phase`:

- `belum_masuk`
- `sudah_masuk`
- `sudah_pulang`

## 4. Riwayat absensi per periode

```http
GET /api/mobile/attendance/history
Authorization: Bearer <token>
```

Optional query untuk melihat periode tertentu:

```http
GET /api/mobile/attendance/history?periodStart=2026-07-29
```

Response:

```json
{
  "ok": true,
  "period": {
    "key": "period1",
    "label": "Periode 1 · 29 Juli–13 Agustus",
    "startDate": "2026-07-29",
    "endDate": "2026-08-13",
    "days": []
  },
  "rows": [
    {
      "date": "2026-08-12",
      "label": "12 Agu",
      "checkIn": null,
      "checkOut": null,
      "note": null
    }
  ]
}
```

Jika `note.type = "Izin"`, penggajian menganggap tidak masuk kerja. Jika `note.type = "Cuti"`, penggajian tetap membayar gaji pokok harian.

## 5. Submit absensi masuk/pulang

```http
POST /api/mobile/attendance/submit
Authorization: Bearer <token>
Content-Type: application/json
```

Body absen masuk:

```json
{
  "type": "Masuk",
  "capturedAt": "2026-08-12T01:23:00.000Z",
  "latitude": -6.127036,
  "longitude": 106.909974,
  "accuracy": 18,
  "faceVerified": true,
  "faceStatus": "Wajah valid",
  "antiSpoofScore": 95,
  "facePhoto": "data:image/jpeg;base64,..."
}
```

Body absen pulang:

```json
{
  "type": "Pulang",
  "capturedAt": "2026-08-12T09:05:00.000Z",
  "latitude": -6.127036,
  "longitude": 106.909974,
  "accuracy": 18,
  "faceVerified": true,
  "faceStatus": "Wajah valid",
  "antiSpoofScore": 95,
  "facePhoto": "data:image/jpeg;base64,..."
}
```

Response sukses:

```json
{
  "ok": true,
  "record": {
    "id": "att-mobile-emp-xxx-masuk-2026-08-12",
    "employeeId": "emp-xxx",
    "outletId": "outlet-xxx",
    "shiftKey": "shift1",
    "type": "Masuk",
    "time": "2026-08-12T01:23:00.000Z",
    "lateMinutes": 0,
    "deduction": 0,
    "status": "Tepat waktu",
    "locationStatus": "Valid di Outlet Kartini, 12 m dari outlet.",
    "latitude": -6.127036,
    "longitude": 106.909974,
    "accuracy": 18,
    "distance": 12,
    "facePhoto": "data:image/jpeg;base64,..."
  },
  "today": {
    "date": "2026-08-12",
    "phase": "sudah_masuk"
  }
}
```

## Aturan validasi di server

Server tidak percaya penuh pada data client. Saat submit absensi, server akan:

- memastikan token valid;
- memastikan belum absen masuk 2x;
- memastikan tidak bisa pulang sebelum masuk;
- menghitung outlet dari GPS:
  - absen masuk boleh di outlet aktif mana pun yang paling dekat dan masih dalam radius;
  - absen pulang mengikuti outlet saat absen masuk;
- menolak jika GPS di luar radius outlet;
- menolak jika akurasi GPS lebih dari 150 meter;
- menolak jika `faceVerified` bukan `true`;
- menentukan shift otomatis dari jam absen masuk:
  - Shift 1/2 dibaca dari master outlet;
  - rentang deteksi default 3 jam sebelum dan 3 jam sesudah jam masuk shift;
  - jika jam absen tidak masuk rentang shift mana pun, request ditolak;
- menghitung telat dari jam masuk shift yang terdeteksi;
- potongan telat:
  - telat sampai 10 menit: Rp 0;
  - telat di atas 10 menit: Rp 10.000;
  - telat di atas 20 menit: gaji pokok harian hangus di perhitungan gaji.

## Error code penting

| HTTP | Code | Arti |
| --- | --- | --- |
| 401 | `UNAUTHORIZED` | Token kosong/tidak valid |
| 401 | `INVALID_CREDENTIALS` | Kode karyawan/tanggal lahir salah |
| 409 | `CHECK_IN_EXISTS` | Sudah absen masuk |
| 409 | `CHECK_IN_REQUIRED` | Belum absen masuk tapi mencoba pulang |
| 409 | `CHECK_OUT_EXISTS` | Sudah absen pulang |
| 422 | `LOCATION_REQUIRED` | Latitude/longitude tidak dikirim |
| 422 | `LOW_GPS_ACCURACY` | Akurasi GPS terlalu rendah |
| 422 | `OUT_OF_RADIUS` | Lokasi di luar radius outlet |
| 422 | `FACE_NOT_VERIFIED` | Verifikasi wajah belum valid |
| 422 | `SHIFT_NOT_MATCHED` | Jam absen tidak masuk rentang shift |

## Catatan implementasi Android

- Gunakan HTTPS.
- Simpan token di secure storage, bukan plain shared preferences.
- Gunakan fused location provider high accuracy.
- Kirim `accuracy` dari GPS ke API.
- Untuk keamanan GPS spoofing yang lebih kuat, pertimbangkan Play Integrity API di Android production.
- `faceVerified` sebaiknya berasal dari proses face match/liveness di aplikasi, bukan tombol manual.
- Ukuran `facePhoto` sebaiknya dikompres JPEG agar request tidak terlalu besar.
