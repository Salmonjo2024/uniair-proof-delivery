# Laporan 00: Validasi sebelum Tahap 1

Tanggal: 2026-12-10. Spesifikasi: `master-prompt-uniair-pod.md` (Knowledge + Tahap 1-5).

## Ringkasan

Kerangka dari Lovable sudah tersedia: TanStack Start, React 19, shadcn/ui, dan Supabase. Project Supabase `uniair-pod` (`gnqzneoetfwjdekwobgk`, region Tokyo, Postgres 17) masih kosong, belum ada tabel di schema `public`. Laporan ini berisi usulan arsitektur, daftar aturan yang ambigu beserta usulan default, ketergantungan eksternal, usulan schema, dan matriks hak akses. Belum ada migrasi yang dibuat. Migrasi Tahap 1 menunggu konfirmasi atas bagian "Keputusan yang dibutuhkan".

## Temuan lingkungan

- Akses database dari mesin developer memakai Supabase CLI (`supabase db query --remote`) dengan token login. Database password tidak diperlukan untuk query.
- `AGENTS.md` bawaan Lovable meminta perubahan schema dilakukan lewat Lovable. Tim memutuskan schema dikelola sendiri lewat `supabase/migrations/` dan Supabase CLI. Aturan proyek ini dicatat di luar blok Lovable di `AGENTS.md`.
- Server function TanStack di hosting Lovable membutuhkan `SUPABASE_SERVICE_ROLE_KEY` dan `LOVABLE_CRON_SECRET` di Secrets Lovable. Tim tidak mengelola Secrets hosting itu secara langsung.

## Keputusan arsitektur (usulan)

1. **Semua logika yang perlu hak istimewa ditaruh di Supabase, bukan di hosting Lovable.** Halaman sopir memanggil Supabase Edge Function. Aksi staf yang mengubah status (terima, tolak, pengecualian, tautan, ganti sopir) memakai fungsi Postgres `SECURITY DEFINER` yang memeriksa peran di tabel `user_roles`. Alasannya: tim memegang penuh project Supabase (migrasi, `supabase secrets set`, deploy function), sedangkan Secrets hosting Lovable tidak. Hosting Lovable hanya menyajikan frontend dengan publishable key.
2. **Aturan "Terima POD hanya jika checklist lengkap" ditegakkan di fungsi database.** Tombol di layar hanya cerminan. Panggilan API langsung dengan checklist tidak lengkap ditolak oleh fungsi yang sama.
3. **Tidak ada `INSERT/UPDATE/DELETE` langsung dari klien** untuk tabel status (pods, pod_reviews, stamp_exceptions, pod_upload_links, pod_originals). Klien hanya `SELECT` lewat RLS dan memanggil RPC.
4. **Penjadwal memakai `pg_cron` di Supabase.** Aturan pengingat 2/24/48 jam dan 2/3 hari kerja dihitung oleh fungsi SQL. Pengiriman pesan (Tahap 4) dipicu lewat `pg_net` ke Edge Function pengirim.
5. **Token tautan sopir** adalah HMAC-SHA256 dengan rahasia di Supabase Edge Function secrets atas (`link_id`, `versi`). Database hanya menyimpan `link_id`, `versi`, status, dan masa berlaku.
6. **Data contoh ditandai `is_sample = true`.** Adapter simulasi pesan menolak resi yang bukan data contoh, dan adapter asli menolak data contoh.

## Aturan yang ambigu dan usulan default

| No | Aturan | Masalah | Usulan default |
| --- | --- | --- | --- |
| A1 | Kolom CSV `email_cs` | Email yang tidak terdaftar sebagai pengguna cs | Baris gagal dengan alasan "CS tidak ditemukan" |
| A2 | Kolom CSV `vendor` | Nama vendor belum ada di tabel vendors | Baris gagal; vendor dikelola admin. Kolom kosong berarti sopir Uniair |
| A3 | Identitas sopir dari CSV | Kunci pencocokan sopir | Nomor HP dinormalisasi ke format +62; nama diperbarui bila berbeda |
| A4 | Masa berlaku tautan "paling lama 7 hari setelah arrival" | Tautan dikirim sebelum arrival (saat ada TI + sopir) | Kedaluwarsa = arrival_at + 7 hari; sebelum arrival, tautan tetap berlaku |
| A5 | Unggah sebelum "Tandai tiba" | Sopir sudah di lokasi tetapi arrival belum ditandai | Unggah tetap diizinkan; arrival_at tidak diisi otomatis; CS melihat label "arrival belum ditandai" |
| A6 | Pengecualian cap | Diajukan sopir (Tahap 2) atau cs (Tahap 3) | Sopir hanya menandai "Customer tidak bisa memberi cap" + alasan. cs mengajukan pengecualian formal dengan bukti pengganti. supervisor_cs memutuskan |
| A7 | POD sudah DITERIMA | Bolehkah dibatalkan | Tidak bisa diubah di pilot; koreksi lewat catatan audit |
| A8 | Batas kertas asli "3 hari kerja setelah hari arrival" | Titik batas waktu | Akhir hari kerja ke-3 (23:59 WIB), hitungan dimulai hari kerja setelah tanggal arrival |
| A9 | Model data POD | Versi dan halaman | `pods` = satu kiriman (versi); `pod_files` = halaman per kiriman; status foto resi diambil dari kiriman terbaru |
| A10 | Login staf | Password atau magic link | Email + password dari tautan undangan |
| A11 | Pembatasan laju | Kunci pembatasan | Per tautan dan per alamat IP, dicatat di tabel `rate_limits` |

## Ketergantungan eksternal

| Ketergantungan | Memblokir | Pengganti sementara |
| --- | --- | --- |
| Penyedia WhatsApp Business dan SMS | Adapter asli di Tahap 4 | Adapter simulasi; OTP data contoh dibaca admin di `messages_outbox` |
| SMTP sendiri untuk email undangan | Undangan staf dalam jumlah banyak; email bawaan Supabase sangat dibatasi per jam | Pengguna uji dibuat lewat admin API tanpa email |
| Daftar hari libur | Ketepatan hitungan hari kerja di Tahap 4 | Tabel `holidays` dengan halaman admin; awalnya kosong |
| Teks data pribadi dan masa simpan foto (UU PDP) | Teks final di halaman sopir | Teks sementara yang ditandai "draf" |
| Keputusan finance soal kertas asli | Default `billing_requires_original` | Default `true` sesuai spesifikasi |
| HP uji Android dan iPhone | Uji lapangan Tahap 2 | Uji di emulator mobile browser |

## Risiko

- Plan Free Supabase menghentikan sementara project yang tidak aktif selama 1 minggu. Pilot dengan pengguna nyata butuh plan berbayar atau aktivitas rutin.
- Database berada di region Tokyo. Perlu dicek apakah ini dapat diterima untuk data pribadi sopir dan penerima menurut UU PDP.
- Batas penyimpanan Plan Free 1 GB. Perkiraan 10 halaman x 0,5 MB per POD berarti sekitar 200 POD per 1 GB.

## Usulan schema

Enum:
- `app_role`: admin, supervisor_cs, cs, admin_trucking, vendor_koordinator
- `photo_status`: BELUM_DIUNGGAH, MENUNGGU_VERIFIKASI, DITERIMA, DITOLAK
- `original_status`: BELUM_DITERIMA, DITERIMA_KANTOR
- `reject_reason`: buram, halaman_kurang, tanpa_tanda_tangan, tanpa_cap, resi_salah, lainnya
- `exception_status`: diajukan, disetujui, ditolak
- `link_status`: aktif, dicabut, kedaluwarsa, selesai
- `upload_source`: kamera, galeri, atas_nama_sopir
- `message_channel`: simulasi, whatsapp, sms
- `message_status`: antre, terkirim, gagal

Tabel (kolom inti):
- `profiles`: id (= auth.users.id), nama, email, vendor_id (untuk vendor_koordinator)
- `user_roles`: user_id, role; unik (user_id, role)
- `vendors`: id, nama (unik), aktif
- `drivers`: id, nama, hp (unik, +62), vendor_id null = sopir Uniair, aktif
- `shipments`: id, no_resi (unik), no_ti, no_job, customer, alamat, jumlah_koli, driver_id, vendor_id, cs_id, arrival_at, photo_status, original_status, is_sample, timestamps
- `pod_upload_links`: id, shipment_id, driver_id, versi, status, saluran, expires_at, dibuat_oleh, dicabut_at
- `otp_challenges`: id, link_id, code_hash, expires_at, attempts, sent_count_window, created_at
- `driver_sessions`: id, link_id, shipment_id, expires_at (24 jam). Tambahan di luar daftar spesifikasi untuk sesi OTP
- `pods`: id, shipment_id, versi, client_submission_id (unik, cegah ganda), nama_penerima, catatan, cap_tidak_tersedia, alasan_tanpa_cap, sumber, lokasi, uploaded_at (jam server), status
- `pod_files`: id, pod_id, halaman, storage_path, ukuran, mime, sumber
- `pod_reviews`: id, pod_id, reviewer_id, keputusan, checklist (a-e), alasan_tolak, catatan, created_at
- `stamp_exceptions`: id, pod_id, diajukan_oleh, alasan, bukti_path, status, diputuskan_oleh, diputuskan_at; diputuskan_oleh tidak boleh sama dengan diajukan_oleh
- `pod_originals`: id, shipment_id, diterima_at, penerima, cocok_dengan_foto, dicatat_oleh
- `messages_outbox`: id, shipment_id, penerima, saluran, templat, isi, status, idempotency_key (unik), sent_at
- `tasks`: id, shipment_id, jenis, ditugaskan_ke_role, ditugaskan_ke_user, status, dedupe_key (unik), closed_at
- `holidays`: tanggal (PK), keterangan
- `settings`: key (PK), value jsonb
- `audit_logs`: id, actor_id atau actor_driver_link_id, aksi, entitas, entitas_id, data, created_at; hanya INSERT
- `rate_limits`: kunci, jendela, jumlah. Tambahan di luar daftar spesifikasi

Storage: bucket privat `pod-photos`, path `shipment_id/pod_id/halaman.jpg`; bucket privat `stamp-evidence`. Tidak ada policy storage untuk peran `anon`.

## Matriks hak akses (RLS, akses langsung dari klien)

R = baca, RPC = hanya lewat fungsi server, "-" = tidak ada akses. Sopir tidak punya akses langsung sama sekali; semuanya lewat Edge Function.

| Tabel | admin | supervisor_cs | cs | admin_trucking | vendor_koordinator |
| --- | --- | --- | --- | --- | --- |
| shipments | R + RPC | R semua | R milik cs_id sendiri | R + RPC (impor, tandai tiba) | R milik vendor_id sendiri |
| drivers | R + RPC | R | R (sopir resi miliknya) | R + RPC | R + RPC (sopir vendornya) |
| vendors | R + RPC | R | R | R | R (vendornya) |
| pods, pod_files | R | R | R (resi miliknya) | R + RPC (atas nama sopir) | R status saja (resi vendornya) |
| pod_reviews | R | R | R + RPC (resi miliknya) | R | - |
| stamp_exceptions | R | R + RPC (putuskan) | R + RPC (ajukan) | R | - |
| pod_originals | R | R | R + RPC | R + RPC | R (resi vendornya) |
| pod_upload_links | R + RPC | R + RPC | R + RPC (resi miliknya) | R + RPC | R status (resi vendornya) |
| messages_outbox | R | R templat | - | - | - |
| tasks | R | R | R (ditugaskan kepadanya) | R (ditugaskan kepadanya) | R (ditugaskan kepadanya) |
| holidays, settings | R + RPC | R | R | R | - |
| audit_logs | R | R | - | - | - |
| otp_challenges, driver_sessions, rate_limits | - | - | - | - | - |

## Uji "Selesai bila"

Belum ada. Tahap ini hanya validasi.

## Keputusan yang dibutuhkan sebelum Tahap 1

1. Setujui keputusan arsitektur 1-6, khususnya bahwa logika istimewa ada di Supabase, bukan di hosting Lovable.
2. Setujui atau ubah usulan default A1-A11.
3. Setujui tabel tambahan `driver_sessions` dan `rate_limits`.
4. Konfirmasi bahwa tidak ada pihak yang mengubah schema lewat agent Lovable selama pengembangan ini.
