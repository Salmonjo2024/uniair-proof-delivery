# Laporan 01: Tahap 1, Fondasi, data, dan hak akses

Tanggal: 2026-12-10. Branch: `feat/tahap-1-fondasi`.

## Ringkasan

Database kini punya 19 tabel. Semuanya memakai Row Level Security dengan default tolak, dan klien hanya punya hak `SELECT`. Semua perubahan data lewat fungsi Postgres `SECURITY DEFINER` yang memeriksa peran di `user_roles`. Staf masuk dengan email dan kata sandi, dan pengguna baru hanya bisa masuk lewat undangan admin (Edge Function `admin-invite-user`). Halaman "Data Resi" punya impor CSV dengan pratinjau dari server, laporan baris gagal, tambah manual, dan tombol "Tandai tiba". Data contoh fiktif sudah terisi, dan uji "Selesai bila" lulus lewat API maupun layar.

## Perubahan

- Migrasi `supabase/migrations/20261210010000_tahap1_fondasi.sql`, sudah diterapkan ke project `uniair-pod`:
  - 9 enum, 19 tabel (17 tabel dari spesifikasi, ditambah `driver_sessions` dan `rate_limits`), indeks, dan trigger `updated_at`.
  - Fungsi peran di schema `private` (tidak terekspos API): `has_role`, `has_any_role`, `is_internal_staff`, `my_vendor_id`, `can_see_shipment`.
  - 16 policy `SELECT`. `otp_challenges`, `driver_sessions`, dan `rate_limits` sengaja tanpa policy (hanya service role).
  - Audit otomatis di 12 tabel lewat trigger. `audit_logs` menolak `UPDATE`, `DELETE`, dan `TRUNCATE`, termasuk dari service role.
  - Profil otomatis dibuat dari `auth.users`.
  - RPC: `import_shipments`, `create_shipment`, `mark_arrived`, `create_vendor`, `set_user_role`, `set_user_vendor`.
  - Nilai awal `settings` (7 hari, 10 menit, 2/24/48 jam, 2/3 hari kerja, `billing_requires_original = true`).
- Edge Function `supabase/functions/admin-invite-user`, sudah di-deploy.
- Frontend:
  - Halaman `/masuk`, `/atur-sandi` (tujuan tautan undangan), dan layout staf `_app` dengan header navy dan menu sesuai peran.
  - `/resi` (Data Resi), `/vendor` (admin), `/pengguna` (admin: undang, beri/cabut peran, atur vendor koordinator).
  - `src/lib/csv.ts` (parser CSV: tanda kutip, koma atau titik koma ala Excel Indonesia, BOM), `session.ts`, `shipments.ts`.
- `src/integrations/supabase/types.ts` dibuat ulang dengan `supabase gen types`.
- `scripts/seed-contoh.ts`: data contoh, aman dijalankan ulang.
- Uji: `src/lib/*.test.ts` (unit) dan `src/test/db/tahap1.db.test.ts` (API sungguhan, `bun run test:db`).
- `supabase/config.toml` ditarik dari remote, lalu diubah: `enable_signup = false`, `site_url` ke URL publish, dan `http://localhost:8080/**` di daftar redirect. Sudah diterapkan dengan `supabase config push`. Percobaan signup mandiri kini ditolak dengan `signup_disabled`.

## Keputusan

- Impor dibuat dua langkah: pratinjau memanggil fungsi yang sama dengan `_dry_run = true`. Server menjadi satu-satunya sumber validasi, dan layar tidak memvalidasi ulang.
- Baris valid disimpan dan baris gagal dilewati. Baris gagal dilaporkan dan bisa diunduh sebagai CSV beserta alasannya.
- Saat impor ulang, kolom sopir/vendor, `email_cs`, dan `arrival_at` yang kosong tidak menghapus data lama. Pasangan sopir dan vendor hanya berubah bila `hp_sopir` diisi.
- No resi yang muncul lebih dari sekali dalam satu file ditolak semua kecuali kemunculan pertama, walau kemunculan pertama juga gagal.
- Nomor HP dinormalisasi ke `+62`. Satu nomor HP tidak boleh dipakai sopir dari vendor lain.
- Waktu tanpa zona dibaca sebagai WIB. Format: `YYYY-MM-DD HH:MI`, `DD/MM/YYYY HH:MI`, atau ISO dengan zona. Waktu tiba di masa depan ditolak.
- "Tandai tiba" hanya bisa sekali. Waktu yang dipakai jam server.
- Ganti sopir lewat impor otomatis mencabut tautan unggah yang aktif (aturan bisnis 1).
- Ada akun contoh kedua untuk peran `cs` (cs B), karena uji "Selesai bila" butuh dua CS. Peran lain tetap satu akun.
- Nomor HP sopir contoh memakai awalan `+62800`, yang bukan prefiks nomor seluler.
- Fungsi RPC sengaja bisa dipanggil peran `authenticated`. Pemeriksaan peran ada di dalam fungsi. Peringatan advisor Supabase `authenticated_security_definer_function_executable` (6 buah) diterima dengan alasan ini.

## Uji "Selesai bila"

**cs A tidak bisa membaca resi cs B, baik lewat layar maupun API.** Status: **lulus**.

| Langkah | Diharapkan | Hasil aktual |
| --- | --- | --- |
| API: cs A `select` semua resi contoh | RS-CONTOH-001 s/d 004 | 001-004 |
| API: cs A `select ... in (005..008)` | Daftar kosong, tanpa galat | `[]` |
| API: cs B `select` semua resi contoh | 005 s/d 008 | 005-008 |
| Layar: cs A masuk, buka Data Resi | Hanya 001-004 | 001-004, tanpa galat konsol |
| Layar: cs A mencari "RS-CONTOH-005" | "Tidak ada resi yang cocok." | Sesuai |

## Uji tambahan

`bun run test:db`: 20 dari 20 lulus. Isinya:
- isolasi cs A/B, termasuk sopir;
- supervisor, admin_trucking, dan admin melihat 8 resi;
- vendor_koordinator hanya melihat resi vendornya (003, 004) dan profilnya sendiri;
- pengguna tanpa login ditolak (`42501`), dan cs tidak membaca audit log;
- cs tidak bisa `UPDATE` resi, tidak bisa memberi dirinya peran admin (lewat tabel maupun RPC), tidak bisa impor, dan tidak bisa menandai tiba;
- audit log tidak bisa diubah, bahkan oleh service role;
- pratinjau impor tidak menulis apa pun, dan impor ulang memperbarui tanpa menggandakan;
- laporan baris gagal (koli, vendor, CS, tanggal, resi ganda);
- tandai tiba hanya sekali;
- audit impor tercatat;
- Edge Function menolak non-admin (403) dan data tidak valid (400).

`bun run test`: 13 dari 13 lulus (parser CSV, sesi, routing).

Uji layar headless (Playwright, script di luar repo): 15 dari 15 lulus. Isinya:
- isolasi cs A;
- cs A tidak punya tombol impor dan menu Pengguna;
- admin_trucking mengimpor CSV bertitik koma dengan satu baris gagal, pratinjau benar, laporan baris gagal tersedia;
- alamat yang berisi titik koma terbaca utuh;
- tandai tiba mengisi waktu WIB;
- tidak ada galat konsol.

Pemeriksaan lain: `tsc --noEmit` bersih, ESLint bersih untuk file yang diubah, `vite build` berhasil, dan advisor keamanan Supabase tanpa temuan selain yang diterima di atas.

## Belum diuji

- Pengiriman email undangan sungguhan sampai pengguna membuat kata sandi di `/atur-sandi`. Lihat Risiko soal SMTP.
- Perubahan peran lewat halaman Pengguna. Fungsi `set_user_role` sudah diuji dari sisi penolakan, tetapi alur layar admin belum diuji.

## Risiko dan pertanyaan terbuka

1. **Email undangan.** SMTP bawaan Supabase hanya mengirim ke email anggota tim organisasi dan dibatasi per jam. Untuk staf sungguhan perlu SMTP sendiri (Authentication → Emails → SMTP Settings).
2. Data contoh dan akun contoh ada di database produksi pilot. Akun contoh memakai domain `example.com` dan sandi di `.env.local` pengembang. Hapus akun ini sebelum pilot dengan pengguna nyata.
