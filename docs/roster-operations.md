# Operasi roster

Roster menyimpan satu jadwal per karyawan per tanggal kerja. `workDate` adalah tanggal mulai shift pada zona waktu outlet; jika `end <= start`, shift berakhir pada hari berikutnya. Jam `start`/`end` merupakan snapshot konfigurasi outlet agar perubahan master tidak mengubah histori. `kind=off` berarti libur terjadwal. Penugasan ke `outletId` berbeda dari outlet induk karyawan merupakan otorisasi lintas outlet pada tanggal tersebut.

Jadwal, pertukaran, dan persetujuan ketidakhadiran tidak memakai aturan minimum staf. Aturan lama yang sudah tersimpan tidak lagi dipakai dan tidak dihapus dari database.

Mutasi jadwal ditolak pada periode payroll terkunci, hari yang sudah memiliki absensi mobile, ketidakhadiran disetujui, interval shift absolut yang bertumpang tindih (termasuk lintas malam dan lintas zona waktu), serta jadwal yang memiliki pertukaran aktif. `start_at`/`end_at` internal menyimpan instant UTC hasil snapshot zona outlet. Trigger database menutup race terhadap penguncian payroll, check-in mobile, overlap, dan pengajuan swap ganda. Pertukaran memerlukan penerimaan rekan lalu persetujuan admin; versi kedua jadwal diperiksa dan dipindahkan dalam batch atomik untuk mencegah persetujuan stale.

## Admin

Semua endpoint memerlukan cookie sesi admin. Mutasi memerlukan origin yang sama. Outlet Manager hanya melihat dan mengubah outlet cakupannya; Super Admin dan HR Admin dapat melakukan penugasan lintas outlet.

**Jadwal Kerja** menampilkan satu kartu per karyawan dalam minggu Senin–Minggu. Gunakan panah untuk pindah minggu, atau pilih tanggal dalam minggu yang ingin dilihat dari **Filter**. **Shift 1** biru, **Shift 2** kuning, **Shift Full** ungu, **Libur** abu-abu, dan tanggal kosong memakai tanda **–**. Klik tanggal untuk melihat jam, outlet, dan aksi tanggal itu. Filter outlet menampilkan karyawan yang berasal dari atau bertugas di outlet itu pada minggu tersebut; jadwal mereka di cabang lain yang masih dalam cakupan admin tetap terlihat.

Di **Tambah jadwal**, pilih satu karyawan dan outlet tugas. Jam shift otomatis mengikuti **Outlet & Shift**. **Shift Full** memakai jam masuk Shift 1 dan jam pulang Shift 2 sebagai satu interval (misalnya 08:00–22:00), dengan satu absen masuk dan satu absen pulang. Shift Full tidak membuat permohonan lembur. Pilih jenis hari dan terapkan pada satu atau beberapa tanggal sebelum menyimpan. Satu tanggal hanya punya satu jenis. Pilihan tetap ada saat berpindah bulan dan bisa diurungkan dari draf.

Dari **Aksi jadwal** pada kartu karyawan, pilih **Ubah beberapa tanggal**. Jika karyawan punya jadwal di beberapa outlet, pilih outlet tugas terlebih dahulu. Pilih shift atau libur dan terapkan pada tanggal yang sudah memiliki jadwal, lalu cek **Ringkasan perubahan** sebelum menyimpan. Pilihan tetap ada saat berpindah bulan dan bisa diurungkan per tanggal. Tanggal kosong menggunakan **Tambah jadwal**. Tanggal dengan absensi mobile, payroll terkunci, atau pertukaran aktif ditandai dan tidak dapat diubah.

Untuk menghapus jadwal sekaligus, pilih **Hapus beberapa tanggal** dari **Aksi jadwal**. Pilih tanggal di kalender, cek daftar jadwal yang akan dihapus, lalu klik **Hapus N jadwal**. Pilihan tetap ada saat berpindah bulan; jadwal yang dilindungi tidak bisa dipilih. Tambah, ubah, dan hapus jadwal tidak meminta alasan; aksi, pelaku, dan waktu otomatis tercatat di **Riwayat**.

Di HP, **Filter** dapat dilipat. **Pertukaran** tetap menjadi tab terpisah. **Riwayat** memiliki filter **Dari/Sampai** dan menampilkan waktu pencatatan dalam WIB.

### `GET /api/operations/roster`

Query: `from=YYYY-MM-DD`, `to=YYYY-MM-DD`, dan `outletId` opsional. Response sukses:

```json
{
  "ok": true,
  "assignments": [],
  "swaps": [],
  "pendingSwapCount": 0,
  "history": [],
  "options": { "employees": [], "outlets": [] }
}
```

`options` memuat karyawan dan outlet aktif sesuai cakupan admin. Parameter `outletId` membatasi hasil jadwal, pertukaran, dan riwayat, tetapi tidak mempersempit pilihan outlet yang bisa diakses admin.

Dengan `employeeId` dan `outletId`, endpoint mengembalikan `{ok,days}` untuk kalender ubah atau hapus. Setiap hari memuat `id`, `version`, `workDate`, `slot`, `start`, `end`, dan `blockedReason` (null jika tidak diblokir).

### `POST /api/operations/roster`
Body adalah object JSON dengan salah satu aksi:

- `assignment.save`: `{action,id?,employeeId,outletId,workDate,shiftKey,kind,start?,end?,reason?}`. Saat jam tidak dikirim, jadwal mengambil jam shift outlet; edit yang tidak mengubah outlet, shift, atau status kerja mempertahankan jam snapshot. `shiftFull` selalu memakai jam turunan outlet atau snapshot yang sudah tersimpan.
- `assignment.create-many`: `{action,employeeId,outletId,days:[{workDate,slot}],reason?}`. Kirim 1–31 tanggal berbeda; `slot` adalah `shift1`, `shift2`, `shiftFull`, atau `off`. Server mengambil jam shift per tanggal dari outlet dan menyimpan semua jadwal beserta riwayatnya dalam satu transaksi. Jika satu tanggal bentrok atau dilindungi, tidak ada jadwal dari kelompok itu yang disimpan.
- `assignment.update-many`: `{action,employeeId,outletId,updates:[{id,version,slot}],reason?}`. Kirim 1–31 perubahan dari satu karyawan dan outlet. ID, tanggal, dan outlet jadwal tetap sama; hanya tanggal yang dipilih diperbarui beserta riwayatnya. Slot baru mengambil jam dari outlet. Versi usang, tanggal terlindungi, atau bentrok membatalkan seluruh simpan.
- `assignment.delete`: `{action,id,reason?}`.
- `assignment.delete-many`: `{action,employeeId,outletId,selection:[{id,version}],reason?}`. Hapus 1–31 jadwal berbeda untuk satu karyawan dan outlet. Jika satu jadwal sudah berubah, hilang, atau dilindungi, tidak ada jadwal yang dihapus. Setiap penghapusan dan catatan riwayatnya disimpan dalam satu transaksi.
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
- `SWAP_PENDING`: salah satu jadwal sedang terlibat pertukaran aktif.
- `ROSTER_CHANGED`: snapshot roster berubah sebelum insert check-in selesai.

## Ekspor integrasi

`db/roster-store.ts` mengekspor `ensureRosterSchema`, `listRosterAssignments`, dan `getRosterAssignment` untuk integrasi. Panel publik `RosterAdminPanel` memerlukan prop `today` berformat `YYYY-MM-DD`; `RosterEmployeePanel` tidak memiliki prop wajib.
