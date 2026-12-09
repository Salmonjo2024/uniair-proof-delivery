# Laporan 03: Tahap 3, Trucking & POD (verifikasi CS dan kertas asli)

Tanggal: 2026-12-10. Branch: `feat/tahap-3-verifikasi`.

## Ringkasan

Halaman `/trucking` ("Trucking & POD") kini lengkap. CS melihat antrean resi yang paling mendesak, membuka foto POD per halaman (zoom dan putar), lalu memutuskan: terima dengan checklist (a)-(e), atau tolak dengan alasan. Cap yang tidak ada ditangani lewat pengecualian: CS mengajukan dengan alasan dan foto bukti pengganti, supervisor_cs menyetujui atau menolak, dan pengaju tidak bisa memutuskan pengajuannya sendiri. Setelah foto diterima, CS atau admin_trucking mencatat kertas asli diterima, dan label "Siap kirim tagihan" muncul. Aksi lain ada di panel yang sama: terbitkan ulang dan cabut tautan, ganti sopir, dan unggah atas nama sopir. Koordinator vendor hanya melihat status dan boleh mengganti sopir.

Semua aturan ditegakkan di server (fungsi SQL dan Edge Function `pod-staf`). Layar hanya menyembunyikan atau menonaktifkan tombol yang pasti ditolak, dan galat dari server ditampilkan apa adanya.

Batas yang disengaja: tidak ada tagihan yang dibuat (label "Siap kirim tagihan" hanya label), dan WhatsApp/SMS belum tersambung (Tahap 4).

## Perubahan

Tahap ini dikerjakan dalam empat tugas.

**Tugas 1, database** (migrasi `20261210030000_tahap3_verifikasi.sql`):

- Fungsi staf `terima_pod`, `tolak_pod`, `ajukan_pengecualian_cap`, `putuskan_pengecualian_cap`, `tandai_asli_diterima`, `ganti_sopir`. Semuanya `SECURITY DEFINER`, memeriksa peran di dalam, dan hanya bisa dieksekusi oleh `authenticated`.
- View `antrean_pod` (`security_invoker`) dengan kolom turunan (lama sejak tiba, lewat batas, siap tagih, skor urgensi).
- Trigger yang mencabut tautan lama saat sopir resi berganti. Tabel baru memakai trigger audit yang sudah ada.

**Tugas 2, Edge Function dan storage** (migrasi `20261210031000`, `20261210031100`, `20261210032000`):

- Edge Function `pod-staf` dengan aksi `foto`, `bukti`, `bukti_url`, `unggah`, `kirim`. Foto dibaca lewat signed URL 300 detik. Tidak ada policy storage untuk staf.
- `staf_kirim_pod` dan inti kirim bersama dengan jalur sopir. Sumber tercatat `atas_nama_sopir`, pengunggahnya staf yang masuk.
- Trigger pada `storage.objects` yang melarang menimpa atau menghapus foto yang sudah tercatat (aturan bisnis 8).
- `tolak_pod` menutup otomatis pengajuan pengecualian yang masih terbuka (`diputuskan_oleh` kosong, ditampilkan "Ditutup sistem").

**Tugas 3, halaman baca** (`src/routes/_app/trucking.tsx`, `src/lib/trucking.ts`, `src/components/trucking/`):

- Ringkasan lima kartu, antrean dengan filter, pencarian, dan urutan paling mendesak, panel detail dengan penampil foto, riwayat versi, keputusan, dan pengecualian. Tampilan HP tersedia.

**Tugas 4, aksi verifikasi** (tugas ini):

- `src/lib/aksi-pod.ts`: aturan tampil per peran (`izinAksi`), checklist (`bolehTerima`, `checklistKirim`), validasi isian, konversi tanggal WIB, dan pemanggilan `pod-staf` (`unggahBukti`, `kirimAtasNama`). `kirimAtasNama` meniru klien sopir: bila `unggah` menjawab 409 `sudah_terkirim`, ia berhenti mengunggah, lanjut `kirim`, dan menerima `ulang: true`.
- Komponen baru di `src/components/trucking/`:
  - `aksi-panel.tsx` (isi slot aksi menurut peran), `verifikasi.tsx` (checklist, "Terima POD"), `tolak-dialog.tsx`.
  - `pengecualian.tsx` (ajukan oleh CS, setujui atau tolak oleh supervisor), `asli-dialog.tsx`, `ganti-sopir-dialog.tsx`, `unggah-atas-nama.tsx`, `use-aksi.ts` (sibuk, galat, toast, invalidasi).
- Antrean pengecualian cap: kartu ringkasan "Pengecualian cap menunggu" dan label di antrean ("Pengecualian cap: menunggu supervisor", "Cap tidak ada: menunggu pengajuan CS" untuk POD yang sopirnya melapor tanpa cap tetapi belum diajukan CS).
- `TautanDialog` dipakai ulang di panel (tipe propnya dilonggarkan agar menerima baris antrean). Pencabutan tautan kini ikut memuat ulang antrean.
- Pembersihan dari tinjauan Tugas 3:
  - `KeputusanVersi` dan `PengecualianItem` pindah ke `keputusan-versi.tsx`, logika bukti ke `bukti-pengganti.tsx`; panel-detail turun dari 524 baris.
  - `InfoSopir` (nama, asal, "Belum ada sopir") dan `BarisStatusResi` (badge foto dan kertas asli) menggantikan salinan di antrean dan panel.
- Teks tombol tutup pada dialog diubah dari "Close" menjadi "Tutup".

### Siapa melihat aksi apa

| Aksi                                                   | admin | supervisor_cs                   | cs pemilik resi | admin_trucking | vendor_koordinator (resinya) |
| ------------------------------------------------------ | ----- | ------------------------------- | --------------- | -------------- | ---------------------------- |
| Terima POD, Tolak (POD menunggu verifikasi)            | ya    | ya                              | ya              | tidak          | tidak                        |
| Ajukan pengecualian cap                                | ya    | ya                              | ya              | tidak          | tidak                        |
| Setujui atau tolak pengecualian                        | ya    | ya (bukan pengajuannya sendiri) | tidak           | tidak          | tidak                        |
| Tandai asli diterima                                   | ya    | tidak                           | ya              | ya             | tidak                        |
| Terbitkan ulang dan cabut tautan (foto belum diterima) | ya    | ya                              | ya              | ya             | tidak                        |
| Ganti sopir (foto belum diterima)                      | ya    | tidak                           | ya              | ya             | ya (hanya sopir vendornya)   |
| Unggah atas nama sopir (belum diunggah atau ditolak)   | ya    | tidak                           | ya              | ya             | tidak                        |

Server tetap memeriksa ulang semuanya. Tabel ini mengikuti aturan fungsi SQL dan `pod_staf_izin`.

## Keputusan

- **Poin (c) diganti pengecualian.** Bila POD terbaru punya pengecualian `disetujui`, poin (c) tidak bisa dicentang lagi dan diganti teks "Cap diganti pengecualian yang disetujui <nama supervisor>". Saat terima, `cap` dikirim `false`, dan server mencatat `exception_id` pada review. Hanya pengecualian milik versi terbaru yang bisa ditindak.
- **Server tetap penentu.** Poin (c) pada POD tanpa cap tetap bisa dicentang. Tombol aktif, tetapi server menolak dengan pesan "POD tanpa cap hanya bisa diterima dengan pengecualian cap yang sudah disetujui supervisor_cs", dan pesan itu tampil di bawah tombol.
- **Pengaju tidak melihat tombol keputusan.** Pengaju (juga bila ia supervisor_cs atau admin) melihat keterangan "Anda yang mengajukan pengecualian ini. Keputusan harus dari supervisor lain." sebagai ganti tombol Setujui dan Tolak. Server menolak juga bila dipanggil langsung.
- **Catatan keputusan pengecualian:** opsional saat menyetujui, wajib di layar saat menolak. Aturan "wajib saat menolak" hanya di layar; server menerima catatan kosong.
- **Pengajuan yang menunggu keputusan tampil paling atas** di panel, supaya supervisor langsung melihat Setujui dan Tolak tanpa menggulir melewati checklist.
- **Tolak** menjelaskan bahwa sopir akan diminta mengunggah ulang lewat tautan yang sama, dan memberi tahu bila ada pengajuan pengecualian terbuka yang ikut ditutup.
- **Tandai asli diterima:** tanggal-jam default sekarang (WIB), diartikan sebagai WIB (UTC+7) saat dikirim; penerima terisi nama pengguna sebagai awalan; centang "Cocok dengan foto POD" wajib.
- **Unggah atas nama sopir:** maksimal 10 halaman, dikompres dengan `prosesFoto` (sama seperti HP sopir), satu `client_submission_id` per pengisian dan dipakai ulang di semua percobaan.
- **Resi yang foto POD-nya sudah diterima** tidak menampilkan tautan, ganti sopir, dan unggah, sesuai aturan server.
- **Antrean pengecualian** ada di ringkasan (kartu dan label), bukan tab terpisah.

## Uji "Selesai bila"

**POD tanpa cap dan tanpa pengecualian tidak bisa diterima, termasuk lewat panggilan API langsung.** Status: **lulus**.

Uji layar `scripts/uji-layar/tahap3.mjs` (headless, desktop 1440x900, `localhost:8081`). Resi uji dan POD dibuat lewat Edge Function `sopir` seperti sopir sungguhan.

| Langkah                                                                                   | Diharapkan                                                                                                                                           | Hasil aktual                                                                                                                               |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| cs A membuka resi X (POD tanpa cap dari sopir)                                            | "Terima POD" ada tetapi nonaktif                                                                                                                     | Sesuai                                                                                                                                     |
| Centang (a), (b), (d), (e), (c) dibiarkan                                                 | Tetap nonaktif                                                                                                                                       | Sesuai                                                                                                                                     |
| Centang (c) lalu "Terima POD" (memaksa)                                                   | Server menolak, galat tampil, status tetap `MENUNGGU_VERIFIKASI`                                                                                     | Pesan "POD tanpa cap hanya bisa diterima dengan pengecualian cap yang sudah disetujui supervisor_cs" tampil; status tidak berubah          |
| API langsung (cs A, tanpa layar): `terima_pod` dengan `cap: true` dan dengan `cap: false` | Keduanya ditolak                                                                                                                                     | Keduanya ditolak dengan pesan yang sama; status tidak `DITERIMA`                                                                           |
| cs A mengajukan pengecualian tanpa isi                                                    | Validasi alasan dan foto, tidak ada baris tersimpan                                                                                                  | Sesuai                                                                                                                                     |
| cs A mengajukan dengan alasan dan foto bukti                                              | Baris `diajukan`, bukti ada di storage                                                                                                               | Sesuai                                                                                                                                     |
| cs A (pengaju) melihat panel                                                              | Tidak ada tombol Setujui, "Terima POD" masih nonaktif                                                                                                | Sesuai                                                                                                                                     |
| Antrean cs A                                                                              | Label "Pengecualian cap: menunggu supervisor"; kartu "Pengecualian cap menunggu" menyaring X dan Y, bukan Z                                          | Sesuai                                                                                                                                     |
| Supervisor membuka resi X                                                                 | Setujui dan Tolak tampil, bukti bisa dilihat                                                                                                         | Sesuai                                                                                                                                     |
| Supervisor menyetujui dengan catatan                                                      | Status `disetujui`, `diputuskan_oleh` berbeda dari pengaju                                                                                           | Sesuai                                                                                                                                     |
| cs A membuka X lagi                                                                       | Teks "Cap diganti pengecualian yang disetujui Supervisor CS Contoh", (c) tidak bisa dicentang, centang (a), (b), (d), (e) membuat "Terima POD" aktif | Sesuai                                                                                                                                     |
| cs A menekan "Terima POD"                                                                 | Berhasil, `photo_status = DITERIMA`, badge "Foto: Diterima"                                                                                          | Sesuai; review tercatat dengan `cap = false` dan `exception_id` terisi                                                                     |
| "Tandai asli diterima": tanggal default, simpan tanpa centang                             | Tanggal = hari ini WIB; ditolak di layar; belum tercatat                                                                                             | Sesuai                                                                                                                                     |
| Centang "Cocok dengan foto POD", simpan                                                   | `original_status = DITERIMA_KANTOR`; label "Siap kirim tagihan"; `antrean_pod.siap_tagih = true`                                                     | Sesuai                                                                                                                                     |
| Supervisor mengajukan pengecualian di resi Y lalu melihat panelnya                        | Tidak ada Setujui atau Tolak untuk pengajuannya sendiri                                                                                              | Sesuai                                                                                                                                     |
| API langsung: supervisor menyetujui pengajuannya sendiri                                  | Ditolak server                                                                                                                                       | "Pengaju tidak boleh memutuskan pengajuan pengecualian cap miliknya sendiri"                                                               |
| API langsung: `terima_pod` pada POD Y (cap false, pengecualian belum disetujui)           | Ditolak                                                                                                                                              | Ditolak                                                                                                                                    |
| Resi Z: Tolak tanpa alasan, lalu "Lainnya" tanpa catatan                                  | Validasi di layar, status tidak berubah                                                                                                              | Sesuai                                                                                                                                     |
| Resi Z: "Lainnya" dengan catatan                                                          | `DITOLAK`, alasan `lainnya` dan catatan tercatat                                                                                                     | Sesuai                                                                                                                                     |
| Sopir mengunggah ulang resi Z                                                             | Versi 2 `MENUNGGU_VERIFIKASI`, "Terima POD" tersedia lagi                                                                                            | Sesuai                                                                                                                                     |
| admin_trucking membuka resi W (belum diunggah)                                            | Tanpa "Terima POD" dan pengecualian; ada "Unggah atas nama sopir"                                                                                    | Sesuai                                                                                                                                     |
| Unggah atas nama: kirim tanpa foto, lalu 2 foto dan penerima                              | Validasi; lalu POD `atas_nama_sopir`, 2 halaman, tanpa tautan, `MENUNGGU_VERIFIKASI`                                                                 | Sesuai                                                                                                                                     |
| Koordinator vendor membuka resi vendornya                                                 | Hanya tombol "Ganti sopir"; tidak ada panggilan `pod-staf`                                                                                           | Sesuai (0 panggilan)                                                                                                                       |
| Ganti sopir: daftar pilihan                                                               | Hanya sopir aktif vendor itu (bukan Uniair, bukan vendor lain, bukan sopir saat ini); peringatan tautan dicabut                                      | Sesuai                                                                                                                                     |
| Ganti sopir tanpa memilih, lalu memilih                                                   | Validasi; lalu `driver_id` resi berubah                                                                                                              | Sesuai                                                                                                                                     |
| Konsol browser pada semua sesi (cs A, supervisor, admin trucking, vendor)                 | Tanpa galat                                                                                                                                          | Sesuai. Pada sesi cs A, satu-satunya entri adalah respons 400 dari `terima_pod` yang sengaja dipaksa; skrip memeriksa jumlahnya tepat satu |

Hasil skrip: **46 dari 46 lulus**. Pembersihan: 0 resi uji dan 0 sopir uji tersisa. Bukti sisi server yang sama (terima tanpa pengecualian, `cap` bohong, pengaju menyetujui sendiri) ada di `src/test/db/tahap3.db.test.ts` dan ikut lulus di `bun run test:db` di bawah.

Screenshot (desktop 1440x900) ada di scratchpad sesi: `/private/tmp/claude-501/s/325118489942/scratchpad/t4-*.png` (17 berkas: verifikasi, galat server, dialog ajukan, menunggu supervisor, antrean pengecualian, keputusan supervisor, pengaju sendiri, siap terima, dialog asli, siap kirim tagihan, dialog tolak, setelah tolak, unggah atas nama, ganti sopir vendor).

## Uji tambahan

Perintah yang dijalankan pada tugas ini, dengan hasil:

| Perintah                                                                                       | Hasil                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run test`                                                                                 | 9 file, **98 uji lulus** (tambahan tugas ini: `src/lib/aksi-pod.test.ts` 27, `src/components/trucking/aksi.test.tsx` 20, dan 2 uji pengecualian di `src/lib/trucking.test.ts`)                                                                                                                                                                                                                                                  |
| `bun run test:db` (sekali, di akhir)                                                           | 4 file, **96 uji lulus** (regresi Tahap 1-2 ikut hijau)                                                                                                                                                                                                                                                                                                                                                                         |
| `scripts/uji-layar/tahap3.mjs`                                                                 | 46 dari 46 lulus                                                                                                                                                                                                                                                                                                                                                                                                                |
| `scripts/uji-layar/trucking-t3.mjs` (regresi halaman baca, termasuk mobile 390x844 dan vendor) | 19 dari 19 lulus, 0 resi uji tersisa                                                                                                                                                                                                                                                                                                                                                                                            |
| `bunx tsc --noEmit -p .`                                                                       | bersih                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bunx eslint` pada semua berkas yang diubah                                                    | bersih                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bunx prettier --check` pada berkas yang sama                                                  | bersih                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `bunx vite build`                                                                              | berhasil, `routeTree.gen.ts` tidak berubah                                                                                                                                                                                                                                                                                                                                                                                      |
| `supabase db advisors --remote --type security`                                                | 17 temuan, semuanya `WARN`, tidak ada `ERROR`: 16 `authenticated_security_definer_function_executable` (fungsi `public` yang memang dipanggil staf, pola sama seperti Tahap 1-2; tambahan Tahap 3: `terima_pod`, `tolak_pod`, `ajukan_pengecualian_cap`, `putuskan_pengecualian_cap`, `tandai_asli_diterima`, `ganti_sopir`, `pod_staf_izin`, `staf_kirim_pod`) dan 1 `auth_leaked_password_protection` (terbuka sejak Tahap 2) |

Yang dicakup uji komponen (tanpa jaringan, `supabase` ditiru):

- Tombol "Terima POD": aktif hanya bila kelima poin tercentang; (c) diganti pengecualian disetujui (cap dikirim `false`, kunci JSON persis); pengecualian yang belum disetujui tidak membuka (c); galat server ditampilkan.
- Dialog Tolak: wajib alasan, `lainnya` wajib catatan, payload `tolak_pod`.
- Pengecualian: tombol Setujui dan Tolak muncul untuk supervisor lain, tidak untuk pengaju (juga supervisor), cs hanya melihat status; tolak wajib catatan.
- Aturan peran per aksi (`izinAksi`) untuk semua peran, termasuk cs bukan pemilik tanpa aksi apa pun dan vendor hanya "Ganti sopir".
- Pemanggilan `pod-staf`: unggah bukti, `kirimAtasNama` (urutan unggah lalu kirim, `client_submission_id` sama, 409 `sudah_terkirim` lalu kirim dan `ulang: true`, galat lain menghentikan proses).
- Konversi tanggal WIB.

Tidak diuji pada tugas ini: tampilan HP untuk aksi verifikasi (hanya halaman baca yang diuji di HP), dan uji pada data asli.

## Risiko dan pertanyaan terbuka

- **File yatim di storage.** Foto yang diunggah lewat `pod-staf` (halaman atas nama sopir dan bukti pengganti) tetapi kirimannya tidak pernah selesai tidak dibersihkan. Contohnya bukti yang sudah naik tetapi `ajukan_pengecualian_cap` gagal. Perlu pekerjaan pembersihan berkala (rencana Tahap 5). Di akhir tugas, bucket `pod-photos` berisi 3 objek tanpa resi (dibuat 09 Des 19:48, 19:58, dan 20:12 UTC, masing-masing dari sesi singkat yang resinya sudah dihapus). Pola waktunya tidak cocok dengan skrip tugas ini, jadi tidak saya hapus; mohon dicek sebelum dibersihkan.
- **Urutan penghapusan data.** Foto yang sudah tercatat hanya bisa dihapus setelah baris `pod_files` dan `stamp_exceptions`-nya hilang (trigger storage). Kebijakan retensi atau purge harus menghapus baris resi dulu, baru objek storage. Skrip uji sudah memakai urutan itu.
- **Badan permintaan di atas 8 MB** pada jalur galat awal (401, 403, 413, 429) masih membuat klien menggantung, baik di `pod-staf` maupun `sopir`. Foto dikompres ke 2000 px sehingga jarang terjadi, tetapi belum ada batas keras.
- **WhatsApp dan SMS belum tersambung (Tahap 4).** Setelah "Ganti sopir" atau "Tolak", sopir perlu tautan yang diterbitkan staf, dan tidak ada pemberitahuan otomatis ke sopir. Untuk resi asli, kirim OTP masih menjawab 503 sampai ada penyedia.
- **`/trucking` bersandar pada RLS.** Tidak ada penjaga rute; vendor dan peran lain tetap tidak mendapat data di luar haknya karena RLS dan pemeriksaan di fungsi.
- **CS hanya bisa memilih sopir dari resinya sendiri.** Kebijakan `drivers_select` (Tahap 1) hanya mengizinkan cs melihat sopir yang sedang mengantar resinya, sehingga daftar "Ganti sopir" untuk cs sangat pendek (admin, supervisor_cs, dan admin_trucking melihat semua). Memperluasnya berarti membuka nomor HP semua sopir untuk CS. Perlu keputusan pemilik produk sebelum kebijakan diubah.
- **Aturan di layar saja:** catatan wajib saat menolak pengecualian. Server menerima catatan kosong.
- **Pengajuan lama setelah POD ditolak.** Pengajuan pengecualian yang belum diputuskan ditutup otomatis oleh `tolak_pod` ("Ditutup sistem"); versi baru perlu pengajuan baru.
- **supervisor_cs tidak bisa "Tandai asli diterima", "Ganti sopir", maupun "Unggah atas nama sopir"** karena fungsi SQL memang tidak mengizinkannya (sesuai spec). Bila ingin dibuka, perlu migrasi baru.
- **Antrean dibatasi 2000 baris** di klien (sama seperti Data Resi). Cukup untuk pilot.
- **Leaked password protection** Supabase Auth belum aktif (butuh paket Pro), sama seperti Tahap 2.
