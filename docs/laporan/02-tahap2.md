# Laporan 02: Tahap 2, Halaman sopir dan unggah POD

Tanggal: 2026-12-10. Branch: `feat/tahap-2-sopir` (bertumpuk di atas `feat/ui-rapi`, PR #2).

## Ringkasan

Sopir kini bisa membuka tautan `/p/:token` di HP tanpa akun. Ia masuk dengan OTP 6 digit, memotret lembar POD (kamera atau galeri, maksimal 10 halaman), mengisi nama penerima dan status cap, lalu mengirim. Foto dan isian disimpan di HP (IndexedDB) sebelum dikirim. Saat tidak ada sinyal, halaman menampilkan "Belum terkirim", lalu mengirim otomatis saat sinyal kembali, tepat satu kali. Halaman sopir tidak pernah menyentuh database langsung. Semua lewat Edge Function `sopir` yang memeriksa tautan, sesi, dan batas laju. Staf (admin, admin_trucking, supervisor_cs, dan cs pemilik resi) menerbitkan, menyalin, menerbitkan ulang, dan mencabut tautan dari Data Resi.

## Perubahan

- Migrasi `supabase/migrations/20261210020000_tahap2_sopir.sql`, sudah diterapkan ke project `uniair-pod`:
  - Kolom `pod_files.peringatan text[]` (hanya `buram` atau `gelap`).
  - Bucket storage `pod-photos`: privat, maksimal 5 MB, hanya `image/jpeg`. Tidak ada policy storage, jadi hanya service role yang bisa membaca dan menulis.
  - Helper di schema `private`: `add_workdays` (lewati Sabtu, Minggu, dan `holidays`), `original_deadline` (akhir hari kerja ke-3 setelah tiba, 23:59:59 WIB), `valid_link`, `valid_session`.
  - `public.hit_rate_limit(kunci, detik, maks)`.
  - Fungsi sopir (hanya `service_role`): `sopir_buka`, `sopir_otp_buat`, `sopir_otp_cek`, `sopir_status`, `sopir_sesi`, `sopir_kirim`.
  - Fungsi staf (`authenticated`, peran diperiksa di dalam): `terbitkan_tautan_sopir(_shipment_id, _ulang)` dan `cabut_tautan_sopir(_shipment_id)`.
  - Trigger yang mengakhiri semua sesi sopir saat tautan dicabut atau diganti versi.
  - `private.audit_row` kini mengisi `actor_link_id` dari `app.actor_link_id`, jadi kiriman sopir tercatat di audit log dengan tautan pelakunya.
- Edge Function (sudah di-deploy):
  - `sopir` (`verify_jwt = false`, publik): aksi `buka`, `kirim_otp`, `cek_otp`, `status`, `unggah`, `kirim`.
  - `tautan-sopir` (JWT staf): menerbitkan tautan dan mengembalikan URL sesuai origin pemanggil.
  - `_shared/http.ts` (CORS berdasarkan daftar origin) dan `_shared/tautan.ts` (token, HMAC, OTP).
  - `admin-invite-user` dirapikan memakai helper `_shared/http.ts`. Perilakunya tetap.
- Secret Edge Function `LINK_SECRET` dan `OTP_SECRET`, diatur dengan `supabase secrets set`. Nilainya tidak ada di repo maupun di chat.
- `supabase/config.toml`: blok `[functions.sopir] verify_jwt = false`.
- Frontend sopir:
  - Halaman `src/routes/p.$token.tsx` (alur: memuat, tautan tidak berlaku, offline, OTP, siap) dan `src/routes/p.index.tsx` (membuka tautan terakhir; dipakai saat aplikasi dibuka dari layar utama).
  - Komponen `src/components/sopir/`: `shell.tsx`, `otp-gate.tsx`, `unggah-pod.tsx`, `status-pod.tsx`.
  - Logika `src/lib/sopir/`: `api.ts` (klien Edge Function), `store.ts` (IndexedDB dan sesi), `image.ts` (kompres dan cek kualitas), `pengirim.ts` (antrean kirim), `sw.ts`, `format.ts`.
  - PWA: `public/sopir-sw.js` (scope `/p/`, aktif hanya di build produksi), `public/sopir.webmanifest`, ikon 192 dan 512.
- Frontend staf: `src/components/resi/tautan-dialog.tsx` dan tombol "Tautan" di Data Resi (tabel dan kartu mobile).
- `src/integrations/supabase/types.ts` dibuat ulang dengan `supabase gen types`.
- Uji: `src/lib/sopir/image.test.ts` (unit) dan `src/test/db/tahap2.db.test.ts` (API sungguhan).

## Keputusan

- **Format token** `id.versi.mac`. `mac` adalah HMAC-SHA256 (`LINK_SECRET`) yang dipotong 16 byte. Token tidak disimpan di database, jadi kebocoran database tidak membocorkan tautan. Terbitkan ulang menaikkan `versi`, sehingga token lama langsung ditolak.
- **Satu pesan untuk semua tautan yang tidak sah**: "Tautan tidak berlaku. Minta tautan baru ke CS Uniair." Token palsu, rusak, dicabut, kedaluwarsa, dan versi lama mendapat jawaban yang sama persis (status 404). Dengan begitu, penyerang tidak bisa menebak apakah sebuah resi ada.
- **Masa berlaku tautan**: sampai `expires_at` (jika diisi) dan tidak lebih dari `link_valid_days` (7 hari) setelah `arrival_at`.
- **OTP**: 6 digit tanpa bias modulo. Berlaku 5 menit, dengan maksimal 5 percobaan. Kirim kode dibatasi 3 kali per jam per tautan dan 60 kali per jam per IP. Batas per IP sengaja longgar karena banyak sopir bisa berbagi IP operator seluler (CGNAT). Kode disimpan sebagai HMAC, bukan teks asli. Sebelum menerima kode, sopir hanya melihat "nomor berakhiran 0001", tanpa data resi.
- **Mode simulasi OTP**: belum ada penyedia WhatsApp/SMS (Tahap 4). Untuk resi contoh (`is_sample`), kode ditulis ke `messages_outbox` dengan saluran `simulasi`, dan admin bisa membacanya di dialog Tautan. Untuk resi asli, kirim kode menjawab 503 "pengiriman belum tersedia", jadi kode tidak pernah muncul di layar staf untuk data asli.
- **Sesi sopir**: token acak 32 byte. Database hanya menyimpan hash SHA-256-nya. Sesi berlaku 24 jam untuk satu resi dan berakhir saat tautan dicabut.
- **Kirim tepat satu kali**: HP membuat `client_submission_id` (UUID) sebelum mengirim. Server mengunci baris resi, lalu kiriman dengan ID yang sama mengembalikan hasil pertama (`ulang: true`). Uji 3 kiriman paralel ditambah 1 kiriman ulang menghasilkan tepat 1 baris `pods`.
- **Unggah per halaman**: foto dikirim satu per satu sebagai body JPEG mentah, ke `pod-photos/<resi>/<kiriman>/<n>.jpg`. Server memeriksa magic byte JPEG dan batas 5 MB, tanpa percaya header `Content-Type`. Halaman yang sudah naik dicatat di HP, jadi sinyal putus di tengah tidak mengulang dari awal.
- **Cap**: harus tepat salah satu, "POD sudah ditandatangani dan dicap" atau "Customer tidak bisa memberi cap". Pilihan kedua wajib disertai alasan. Aturan ini diperiksa di HP dan diulang di server.
- **Foto di HP**: dikecilkan ke sisi terpanjang 2.000 px, JPEG kualitas 0,85 (hasil uji sekitar 75-110 KB per halaman). Peringatan "gelap" diberikan bila rata-rata luminans di bawah 60, dan "buram" bila varians Laplacian di bawah 60. Peringatan tidak memblokir; sopir diminta konfirmasi dulu.
- **Satu kiriman aktif**: selama status foto `MENUNGGU_VERIFIKASI`, kiriman baru ditolak (409 `sudah_terkirim`). Kiriman ulang dibuka lagi setelah CS menolak (Tahap 3).
- **Tombol Tautan** disembunyikan bila status foto `DITERIMA`, dan dinonaktifkan bila resi belum punya sopir.
- **Service worker hanya di build produksi**, supaya tidak mengganggu hot reload saat pengembangan. Respons API tidak pernah di-cache.
- **Batas kertas POD asli** di halaman Status POD dihitung server: 3 hari kerja setelah tiba, pukul 23:59 WIB (contoh: tiba Kamis 10 Des, batas Selasa 15 Des).

## Uji "Selesai bila"

**1. Tautan kedaluwarsa atau dicabut ditolak.** Status: **lulus**.

| Langkah | Diharapkan | Hasil aktual |
| --- | --- | --- |
| API: buka tautan aktif | 200, hanya "nomor berakhiran 0001" | Sesuai |
| API: cs A mencabut tautan, lalu buka lagi | 404 `tautan_tidak_berlaku`; sesi yang sudah masuk ikut 401 | Sesuai |
| API: `arrival_at` digeser 8 hari ke belakang | 404 | Sesuai |
| API: `expires_at` di masa lalu | 404 | Sesuai |
| API: terbitkan ulang (versi 2) | Token versi 1 ditolak, versi 2 berlaku | Sesuai |
| API: token palsu, MAC diubah, versi asal, kosong | Jawaban identik dengan tautan dicabut | Sesuai |
| Layar: tautan dicabut lalu halaman dimuat ulang | Judul "Tautan tidak berlaku" | Sesuai |

**2. Kirim saat mode pesawat lalu online menghasilkan tepat satu kiriman.** Status: **lulus**.

Uji layar headless, viewport Pixel 7, `localhost:8081`:

| Langkah | Diharapkan | Hasil aktual |
| --- | --- | --- |
| Admin menerbitkan tautan, sopir membuka | Form OTP, data resi belum tampil | Sesuai |
| Kirim kode, isi kode dari outbox simulasi | Kartu resi tampil | Sesuai |
| Ambil 2 foto (kamera dan galeri), isi penerima, centang cap | 2 halaman tampil, label "galeri" | Sesuai |
| Muat ulang halaman | Foto, nama penerima, dan centang cap tetap ada | Sesuai |
| `setOffline(true)`, tekan Kirim POD | Banner "Tidak ada sinyal", kotak "Belum terkirim" | Sesuai |
| Tekan "Coba kirim sekarang" saat offline | Server tetap 0 kiriman | `pods = 0` |
| `setOffline(false)` | "POD terkirim", "Belum terkirim" hilang | Sesuai |
| Sinyal putus-sambung sekali lagi, tunggu 4 detik | Tetap satu kiriman | `pods = 1` |
| Cek database | 2 `pod_files` (kamera, galeri), ukuran wajar | 111 KB dan 76 KB |
| Tab Status POD | "Menunggu diperiksa CS" dan batas kertas asli | Sesuai |
| Konsol selama alur unggah | Tanpa galat | Sesuai |

Hasil: 14 dari 14 lulus. Data uji (resi, foto di storage, outbox) dihapus otomatis setelah uji.

## Uji tambahan

`bun run test:db`: 42 dari 42 lulus (20 dari Tahap 1 dan 22 dari Tahap 2). Uji Tahap 2:
- Tautan: 6 uji di atas.
- OTP: kode salah mengurangi sisa percobaan; setelah 5 kali salah, kode benar pun ditolak; kirim kode ke-4 dalam satu jam ditolak (429); kode tidak tersimpan sebagai teks asli.
- Status POD hanya berisi 12 kolom yang boleh dilihat sopir.
- File non-JPEG ditolak walau header mengaku JPEG (415), dan sesi palsu tidak bisa mengunggah (401).
- Kiriman tanpa cap dan tanpa alasan ditolak (400).
- Kiriman yang sama dikirim 4 kali menghasilkan tepat 1 `pods` dengan halaman, sumber, dan peringatan yang benar. Status resi berubah ke `MENUNGGU_VERIFIKASI`.
- Kiriman kedua saat masih menunggu verifikasi ditolak (409).
- Audit log mencatat `pods insert` dengan `actor_link_id`.
- Hak akses:
  - cs B tidak bisa menerbitkan atau mencabut tautan resi cs A.
  - Vendor koordinator dan pengguna tanpa login tidak bisa menerbitkan tautan.
  - Fungsi `sopir_*` tidak bisa dipanggil anon maupun staf (`42501`).
  - Foto POD tidak bisa diunduh langsung dari storage oleh anon maupun cs.
  - `otp_challenges` dan `driver_sessions` tidak terbaca staf.

`bun run test`: 18 dari 18 lulus (ditambah 5 uji ukuran dan analisis kualitas foto).

Regresi uji layar Tahap 1: 15 dari 15 lulus.

Pemeriksaan lain:
- `tsc --noEmit` bersih.
- ESLint bersih untuk semua file Tahap 2. Galat `prettier/prettier` di `src/integrations/supabase/*` sudah ada di `main`; file itu dikelola Lovable dan dibuat oleh generator, jadi tidak diubah.
- `vite build` berhasil, dan aset PWA ikut ke `.output/public`.
- Pemeriksaan kode: tidak ada import klien Supabase di `src/lib/sopir`, `src/components/sopir`, maupun `src/routes/p.*`.
- Advisor keamanan Supabase: `authenticated_security_definer_function_executable` kini 8 buah (ditambah `terbitkan_tautan_sopir` dan `cabut_tautan_sopir`), diterima dengan alasan yang sama seperti Tahap 1. `auth_leaked_password_protection` masih terbuka (lihat di bawah).

## Risiko dan pertanyaan terbuka

- **Teks pemberitahuan data pribadi** di halaman sopir masih draf. Perlu disetujui pemilik produk atau legal sesuai UU PDP sebelum dipakai sopir sungguhan.
- **Penyedia WhatsApp/SMS** untuk OTP belum ada (Tahap 4). Sampai saat itu, tautan untuk resi asli tidak bisa dipakai masuk, karena kirim kode menjawab 503.
- **Ambang buram dan gelap** (60 dan 60) masih heuristik dari foto uji. Perlu dikalibrasi dengan 20-30 foto POD asli dari lapangan.
- **File yatim di storage**: foto yang sudah naik tetapi kirimannya tidak pernah diselesaikan tetap tersimpan. Usul: pembersihan berkala di Tahap 5 untuk folder tanpa baris `pods` yang berumur lebih dari 7 hari.
- **Staf belum bisa melihat foto POD**. Signed URL dan halaman verifikasi CS adalah Tahap 3.
- **PWA dan service worker** baru teruji di build lokal. Perlu dicoba sekali di domain publish Lovable, di HP Android sungguhan (pasang ke layar utama, lalu buka tanpa sinyal).
- **Leaked password protection** Supabase Auth belum aktif. Fitur ini butuh paket Pro. Keputusan pemilik produk: naik paket, atau terima risikonya untuk pilot.
- **PR bertumpuk**: branch ini dibuat dari `feat/ui-rapi` (PR #2). PR #2 sebaiknya di-merge dulu supaya PR Tahap 2 hanya berisi perubahan Tahap 2.
