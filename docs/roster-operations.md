# Operasi roster

Roster menyimpan satu jadwal per karyawan per tanggal kerja. `workDate` adalah tanggal mulai shift pada zona waktu outlet; jika `end <= start`, shift berakhir pada hari berikutnya. Jam `start`/`end` merupakan snapshot konfigurasi outlet agar perubahan master tidak mengubah histori. `kind=off` berarti libur terjadwal. Penugasan ke `outletId` berbeda dari outlet induk karyawan merupakan otorisasi lintas outlet pada tanggal tersebut dan wajib memiliki alasan.

Minimum staf bersifat opsional. Roster pertama dapat dibuat tanpa `staffing_requirements`. Cakupan menghitung jadwal `work`, mengurangi ketidakhadiran yang telah disetujui pada `workforce_absences`, serta melaporkan kekurangan untuk aturan per outlet/shift/posisi (`*` berarti semua posisi).

Mutasi jadwal ditolak pada periode payroll terkunci, hari yang sudah memiliki absensi mobile, ketidakhadiran disetujui, interval shift absolut yang bertumpang tindih (termasuk lintas malam dan lintas zona waktu), serta jadwal yang memiliki pertukaran aktif. `start_at`/`end_at` internal menyimpan instant UTC hasil snapshot zona outlet. Trigger database menutup race terhadap penguncian payroll, check-in mobile, overlap, dan pengajuan swap ganda. Pertukaran memerlukan penerimaan rekan lalu persetujuan admin; versi kedua jadwal diperiksa dan dipindahkan dalam batch atomik untuk mencegah persetujuan stale.

## Admin

Semua endpoint memerlukan cookie sesi admin. Mutasi memerlukan origin yang sama. Outlet Manager hanya melihat dan mengubah outlet cakupannya; Super Admin dan HR Admin dapat melakukan penugasan lintas outlet.

Di **Jadwal & Kebutuhan Staf → Tambah jadwal**, pilih satu karyawan dan outlet tugas. Pilih jenis hari di atas kalender, lalu klik tanggal: **Shift 1** biru, **Shift 2** kuning, **Libur** abu-abu. Jam kedua shift tampil otomatis dari **Outlet & Shift** dan tidak bisa diedit di form ini. Satu tanggal hanya memiliki satu jenis; menerapkan jenis lain mengganti pilihan sebelumnya di draf, bukan menambah jadwal kedua. Pilihan dapat dihapus dari daftar tanggal terpilih dan tetap ada saat berpindah bulan. Simpan semua jenis sekaligus. Filter **Dari/Sampai** hanya mengatur isi daftar.

Untuk jadwal yang sudah tersimpan, klik **Ubah beberapa tanggal** pada baris karyawan dan outlet yang ingin diatur. Pilih shift atau libur, terapkan pada tanggal yang sudah memiliki jadwal, lalu cek **Ringkasan perubahan** sebelum menyimpan. Pilihan tetap ada saat berpindah bulan dan bisa diurungkan per tanggal. Tanggal kosong tidak dapat dipilih; gunakan **Tambah jadwal**. Tanggal dengan absensi mobile, payroll terkunci, atau pertukaran aktif ditandai dan tidak dapat diubah.

Untuk menghapus jadwal beberapa tanggal sekaligus, klik **Hapus beberapa tanggal** pada baris karyawan dan outlet yang sesuai. Pilih tanggal di kalender, cek daftar jadwal yang akan dihapus, isi alasan, lalu klik **Hapus N jadwal**. Pilihan tetap ada saat berpindah bulan; jadwal yang dilindungi tidak bisa dipilih. Setiap penghapusan tercatat di **Riwayat**.

Di HP, daftar **Jadwal** dan **Pertukaran** tampil sebagai kartu. Buka **Aksi jadwal** pada kartu untuk mengubah atau menghapus jadwal. Tombol **Filter** membuka pilihan periode dan outlet yang tersedia; cakupan yang dipilih tetap terlihat saat filter ditutup. Di **Kebutuhan staf**, aturan aktif tampil sebelum cakupan. **Riwayat** menampilkan tanggal jadwal dan waktu pencatatan dalam WIB.

### `GET /api/operations/roster`

Query: `from=YYYY-MM-DD`, `to=YYYY-MM-DD`, dan `outletId` opsional. Response sukses:

```json
{
  "ok": true,
  "assignments": [],
  "requirements": [],
  "coverage": [],
  "swaps": [],
  "pendingSwapCount": 0,
  "history": [],
  "options": { "employees": [], "outlets": [] }
}
```

`coverage` berisi `workDate`, `minimum`, `scheduled`, `approvedAbsences`, `available`, dan `deficit`. `options` sudah dibatasi sesuai role dan dipakai form nyata `RosterAdminPanel`.

Dengan `employeeId` dan `outletId`, endpoint mengembalikan `{ok,days}` untuk kalender ubah atau hapus. Setiap hari memuat `id`, `version`, `workDate`, `slot`, `start`, `end`, dan `blockedReason` (null jika tidak diblokir).

### `POST /api/operations/roster`
Body adalah object JSON dengan salah satu aksi:

- `assignment.save`: `{action,id?,employeeId,outletId,workDate,shiftKey,kind,start?,end?,reason}`. Saat jam tidak dikirim, jadwal mengambil jam shift outlet; edit yang tidak mengubah outlet, shift, atau status kerja mempertahankan jam snapshot yang sudah tersimpan. `start` dan `end` opsional untuk kompatibilitas klien yang sudah ada.
- `assignment.create-many`: `{action,employeeId,outletId,days:[{workDate,slot}],reason}`. Kirim 1–31 tanggal berbeda; `slot` adalah `shift1`, `shift2`, atau `off`. Server mengambil jam shift per tanggal dari outlet dan menyimpan semua jadwal beserta riwayatnya dalam satu transaksi. Jika satu tanggal bentrok atau dilindungi, tidak ada jadwal dari kelompok itu yang disimpan.
- `assignment.update-many`: `{action,employeeId,outletId,updates:[{id,version,slot}],reason}`. Kirim 1–31 perubahan dari satu karyawan dan outlet. ID, tanggal, dan outlet jadwal tetap sama; hanya tanggal yang dipilih diperbarui beserta riwayatnya. Slot baru mengambil jam dari outlet. Versi usang, tanggal terlindungi, atau bentrok membatalkan seluruh simpan.
- `assignment.delete`: `{action,id,reason}`.
- `assignment.delete-many`: `{action,employeeId,outletId,selection:[{id,version}],reason}`. Hapus 1–31 jadwal berbeda untuk satu karyawan dan outlet. Jika satu jadwal sudah berubah, hilang, atau dilindungi, tidak ada jadwal yang dihapus. Setiap penghapusan dan catatan riwayatnya disimpan dalam satu transaksi.
- `requirement.save`: `{action,id?,outletId,shiftKey,position,minimum}`. `id` kosong membuat aturan baru; `id` yang ada memperbarui aturan yang sama. Kombinasi outlet, shift, dan posisi harus unik.
- `requirement.delete`: `{action,id}`.
- `swap.approve`: `{action,swapId,reason?}`.
- `swap.reject`: `{action,swapId,reason?}`.

## Mobile karyawan

Cookie mobile maupun bearer token diterima. Mutasi berbasis cookie memerlukan origin yang sama. Data selalu dibatasi ke identitas sesi dan tidak memuat kredensial atau tanggal lahir.

### `GET /api/v1/mobile/roster`

Query: `from`, `to`. Response berisi `viewerEmployeeId`, jadwal sendiri pada `assignments`, permintaan yang melibatkan pengguna pada `swaps`, pilihan jadwal rekan yang role/outlet-scoped pada `counterparts`, serta ringkasan aman perubahan jadwal sendiri pada `changes`. Panel memuat ulang setiap 30 detik saat terlihat dan ketika aplikasi kembali aktif untuk menampilkan notifikasi tanpa menggandakan item.

### `POST /api/v1/mobile/roster`

- `swap.create`: `{action,assignmentId,counterpartEmployeeId,counterpartAssignmentId,reason}`.
- `swap.accept`: `{action,swapId}` hanya karyawan tujuan dan status `pending_counterpart`.
- `swap.reject`: `{action,swapId}` hanya karyawan tujuan dan status `pending_counterpart`.
- `swap.cancel`: `{action,swapId}` hanya pemohon selama belum diputus admin.

Status swap: `pending_counterpart`, `accepted`, `approved`, `rejected`, `cancelled`.

Jadwal yang terlibat dalam permintaan berstatus `pending_counterpart` atau `accepted` tidak dapat diubah maupun dihapus. Status terminal (`approved`, `rejected`, `cancelled`) tidak dapat ditransisikan lagi dan permintaan pertukaran tidak memiliki operasi hapus.

## Kode konflik utama

- `APPROVED_ABSENCE`: jadwal kerja bertepatan dengan ketidakhadiran disetujui.
- `SHIFT_OVERLAP`: interval shift tumpang tindih.
- `PAYROLL_LOCKED`: payroll tanggal terkait telah dikunci.
- `ATTENDANCE_EXISTS`: check-in mobile sudah tercatat; gunakan alur koreksi.
- `SWAP_STALE`: jadwal/permintaan berubah selama proses.
- `ROSTER_CONFLICT`: karyawan sudah memiliki jadwal pada tanggal tersebut.
- `REQUIREMENT_CONFLICT`: aturan minimum untuk kombinasi outlet, shift, dan posisi sudah ada.
- `SWAP_PENDING`: salah satu jadwal sedang terlibat pertukaran aktif.
- `STAFFING_MINIMUM`: persetujuan ketidakhadiran menurunkan staf di bawah minimum.
- `ROSTER_CHANGED`: snapshot roster berubah sebelum insert check-in selesai.

## Ekspor integrasi

`db/roster-store.ts` mengekspor `ensureRosterSchema`, `listRosterAssignments`, `getRosterAssignment`, `listStaffingCoverage`, dan `assertStaffingAllowsAbsence`. Panel publik `RosterAdminPanel` memerlukan prop `today` berformat `YYYY-MM-DD`; `RosterEmployeePanel` tidak memiliki prop wajib.
