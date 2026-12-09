# Rencana implementasi Tahap 3, 4, dan 5

Spec: `/Users/nanskuy/Downloads/master-prompt-uniair-pod.md` (bagian Task, Tahap 3-5, Context, Stop conditions). Spec mengikat; rencana ini menjabarkannya.

Laporan tahap sebelumnya (pola dan keputusan yang sudah berlaku): `docs/laporan/01-tahap1.md`, `docs/laporan/02-tahap2.md`.

## Global Constraints

Berlaku untuk semua task. Nilai di sini dipakai persis.

**Repo dan git**
- Repo: `/Users/nanskuy/Document/Adnan/Project/uniair-proof-delivery`. Kerja di branch fitur yang sedang aktif (controller yang membuat branch). Jangan pernah commit ke `main`, jangan push, jangan force-push, jangan buat PR. Controller yang push.
- Commit message bahasa Indonesia, gaya `feat(tahap3): ...` / `test(tahap3): ...`, diakhiri baris `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Rahasia (wajib)**
- Jangan pernah mencetak, menyalin ke file yang di-commit, atau menulis di laporan isi `.env.local` (`SUPABASE_SERVICE_ROLE_KEY`, `SEED_PASSWORD`), password DB, token, atau nilai secret Edge Function. Muat env dengan `set -a; . ./.env; . ./.env.local; set +a` di dalam perintah yang sama, tanpa `echo`.
- Secret baru dibuat dengan nilai acak (`openssl rand -base64 32`) ke file sementara di scratchpad, lalu `supabase secrets set --env-file <file> --yes`, lalu file dihapus. Nilai tidak pernah ditampilkan.
- Kunci API penyedia WhatsApp/SMS tidak ada. Jangan mengarang nama penyedia, endpoint, atau format API.

**Supabase**
- Project `uniair-pod`, sudah ter-link di CLI. Perintah:
  - terapkan migrasi: `supabase db push --remote --yes` (file baru di `supabase/migrations/`, nama `2026121003xxxx_...` untuk Tahap 3, `2026121004xxxx_...` Tahap 4, `2026121005xxxx_...` Tahap 5; jangan mengubah migrasi yang sudah diterapkan).
  - query: `supabase db query --remote --read-only "<sql>"` (atau `--yes` untuk menulis).
  - tipe: `supabase gen types typescript --remote --schema public > src/integrations/supabase/types.ts` setelah migrasi.
  - Edge Function: `supabase functions deploy <nama> --yes` (tambah `--no-verify-jwt` hanya untuk fungsi publik/terjadwal yang memeriksa sendiri), dan blok `[functions.<nama>]` di `supabase/config.toml` bila perlu.
- Pola keamanan yang sudah berlaku dan wajib diikuti:
  - Semua tabel RLS aktif, default tolak, klien hanya `SELECT` lewat policy. Semua perubahan data lewat fungsi `SECURITY DEFINER` dengan `set search_path = ''` yang memeriksa peran (`private.has_role`, `private.has_any_role`, `private.is_internal_staff`, `private.can_see_shipment`, `private.my_vendor_id`). Tabel baru: RLS aktif, `revoke all` dari `anon, authenticated`, lalu grant `select` + policy bila memang perlu dibaca.
  - Trigger audit (`private.audit_row`, dipasang lewat loop di migrasi Tahap 1) wajib dipasang di setiap tabel baru yang berisi keputusan atau perubahan. `audit_logs` hanya bisa ditambah.
  - Fungsi untuk staf: `grant execute ... to authenticated`, `revoke ... from public, anon`. Fungsi yang hanya untuk server: grant ke `service_role` saja.
  - Bucket `pod-photos` privat tanpa policy storage. Staf melihat foto hanya lewat signed URL berumur pendek (300 detik) yang diterbitkan Edge Function setelah memeriksa hak akses. Jangan menambah policy `storage.objects` untuk staf (uji Tahap 2 memastikan unduh langsung ditolak).
  - Pesan gagal ke klien berbahasa Indonesia, tanpa detail internal.
- Helper yang sudah ada dan harus dipakai ulang: `private.add_workdays(date,int)`, `private.original_deadline(timestamptz)`, `public.hit_rate_limit`, `supabase/functions/_shared/http.ts` (`cors`, `json`, `allowedOrigin`), `supabase/functions/_shared/tautan.ts` (`buatToken`, dll.), fungsi `terbitkan_tautan_sopir` / `cabut_tautan_sopir`, komponen `src/components/resi/tautan-dialog.tsx`, `src/components/app/{page-header,status-badge}.tsx`, `src/components/ui/native-select.tsx`, `src/lib/shipments.ts` (label dan tone status), `src/lib/session.ts` (`hasAnyRole`, `errorMessage`, `formatWib`), `src/lib/sopir/image.ts` (`prosesFoto`).

**Nilai bisnis (dari spec, persis)**
- Status foto: `BELUM_DIUNGGAH -> MENUNGGU_VERIFIKASI -> DITERIMA`, atau `DITOLAK -> unggah ulang -> MENUNGGU_VERIFIKASI`. Status kertas asli: `BELUM_DITERIMA -> DITERIMA_KANTOR`.
- Checklist verifikasi (kunci JSON persis): `resi_cocok` (a), `ttd_nama` (b), `cap` (c), `koli_catatan` (d), `halaman_terbaca` (e). Terima hanya bila kelimanya `true`, kecuali `cap` boleh `false` bila POD itu punya `stamp_exceptions` berstatus `disetujui`. Ditegakkan di server.
- Alasan tolak: enum `reject_reason` (`buram`, `halaman_kurang`, `tanpa_tanda_tangan`, `tanpa_cap`, `resi_salah`, `lainnya`); `lainnya` wajib catatan.
- Pengecualian cap: diajukan cs dengan alasan dan bukti pengganti; diputuskan supervisor_cs; pengaju tidak boleh memutuskan pengajuannya sendiri (juga bila pengaju punya peran supervisor_cs).
- Siap kirim tagihan = `photo_status = 'DITERIMA'` dan (bila setting `billing_requires_original = true`) `original_status = 'DITERIMA_KANTOR'`. Hanya label, tanpa membuat tagihan.
- Settings yang ada: `link_valid_days 7`, `wa_fallback_minutes 10`, `remind_upload_hours 2`, `cs_task_hours 24`, `escalate_hours 48`, `original_remind_workdays 2`, `original_task_workdays 3`, `billing_requires_original true`.
- Hari kerja: Senin-Jumat dikurangi tabel `holidays`, dihitung mulai hari setelah arrival (tanggal WIB). "Lewat N hari kerja" = waktu sekarang melewati akhir hari kerja ke-N (23:59:59 WIB), sama dengan cara `private.original_deadline`.
- Zona waktu tampilan Asia/Jakarta (WIB). Waktu kejadian memakai jam server (`now()`).

**Frontend**
- TanStack Start file routes di `src/routes/_app/` (layout staf `_app.tsx` dengan nav berdasarkan peran). `routeTree.gen.ts` dibuat ulang otomatis oleh `bunx vite build` atau dev server; ikut di-commit.
- Gaya yang sudah ada: kelas `glass`, `glass-strong`, `bg-app`, token `success`/`warning`/`info`, shadcn/ui, react-query, `sonner`. Header navy, tombol utama biru. Desktop CS padat. Status selalu teks + warna (pakai `StatusBadge`). Semua teks UI bahasa Indonesia. Tombol ikon wajib `aria-label`.
- Halaman staf memakai klien `supabase` dari `@/integrations/supabase/client` (RPC, select, `functions.invoke`).

**Uji dan verifikasi (wajib sebelum commit)**
- `bunx tsc --noEmit -p .` bersih.
- `bunx eslint <file yang diubah>` bersih (galat `prettier/prettier` di `src/integrations/supabase/*` sudah ada sejak awal, abaikan file itu).
- `bunx prettier --write <file yang diubah>` (jangan memformat `src/routes/README.md` dan `src/integrations/supabase/*` selain types hasil generate).
- Uji unit: `bun run test`. Uji API sungguhan ke Supabase: `bun run test:db` (file `src/test/db/*.db.test.ts`, pola lihat `src/test/db/tahap2.db.test.ts`: login akun contoh `*.contoh@example.com` dengan `SEED_PASSWORD`, resi uji sementara berawalan `RS-CONTOH-UJI-T<n>-<timestamp>-`, dibersihkan di `afterAll` termasuk objek storage dan outbox). Seluruh suite `bun run test:db` harus tetap lulus (regresi Tahap 1-2).
- Uji layar: Playwright headless (bukan headed), viewport desktop 1440x900 untuk staf, dev server sudah berjalan di `http://localhost:8081` (jangan menjalankan dev server lain). Playwright core: `/Users/nanskuy/.local/lib/node_modules/@playwright/mcp/node_modules/playwright-core`; browser: `ls -d ~/Library/Caches/ms-playwright/chromium_headless_shell-1248/*/chrome-headless-shell`. Contoh script yang sudah lulus: `/private/tmp/claude-501/s/325118489942/scratchpad/ui-tahap2.mjs` (cara load env, membuat resi uji, login, pembersihan). Script uji layar disimpan di `scripts/uji-layar/` di repo (tanpa rahasia; membaca env saat jalan).
- Akun contoh: `admin.contoh@example.com`, `supervisor.contoh@example.com`, `cs.a.contoh@example.com`, `cs.b.contoh@example.com`, `trucking.contoh@example.com`, `vendor.contoh@example.com` (cek email persisnya di `scripts/seed-contoh.ts`).

**Laporan**
- Setiap tahap ditutup dengan `docs/laporan/0N-tahapN.md` dalam format yang sama persis dengan `docs/laporan/02-tahap2.md`: Ringkasan, Perubahan, Keputusan, Uji "Selesai bila" (tabel langkah/diharapkan/aktual + status), Uji tambahan, Risiko dan pertanyaan terbuka. Hanya klaim yang dibuktikan oleh perintah yang benar-benar dijalankan.

## Task 1: Tahap 3 database, verifikasi POD di server

**Tujuan:** semua aturan verifikasi Tahap 3 ditegakkan di Postgres, dibuktikan dengan uji API. Ini adalah inti "Selesai bila" Tahap 3.

**File:** `supabase/migrations/20261210030000_tahap3_verifikasi.sql`, `src/integrations/supabase/types.ts` (generate), `src/test/db/tahap3.db.test.ts`.

**Yang dibangun (fungsi `public`, `SECURITY DEFINER`, untuk `authenticated`):**
1. `terima_pod(_pod_id uuid, _checklist jsonb)`:
   - Pemanggil: cs pemilik resi (`shipments.cs_id`), supervisor_cs, atau admin. Selain itu `42501`.
   - POD harus versi terbaru resi itu dan berstatus `MENUNGGU_VERIFIKASI`. Kunci baris resi (`for update`) supaya dua keputusan bersamaan tidak lolos.
   - Checklist wajib berisi lima kunci di Global Constraints, semuanya `true`; `cap` boleh `false` hanya bila ada `stamp_exceptions` untuk POD itu berstatus `disetujui`. POD yang dikirim dengan `cap_tidak_tersedia = true` hanya bisa diterima dengan pengecualian `disetujui`.
   - Efek: baris `pod_reviews` (`keputusan 'terima'`, checklist, `exception_id` bila dipakai), `pods.status = 'DITERIMA'`, `shipments.photo_status = 'DITERIMA'`, tautan aktif resi menjadi `status 'selesai'` (aturan bisnis 1: tautan berlaku sampai POD diterima).
2. `tolak_pod(_pod_id uuid, _alasan public.reject_reason, _catatan text)`:
   - Pemanggil sama dengan `terima_pod`. `lainnya` tanpa catatan ditolak.
   - Efek: `pod_reviews` (`'tolak'`), `pods.status = 'DITOLAK'`, `shipments.photo_status = 'DITOLAK'`. Tautan tetap aktif supaya sopir bisa unggah ulang (fungsi `sopir_kirim` Tahap 2 sudah menerima status `DITOLAK`). Pengiriman pesan "unggah ulang" ke sopir dikerjakan Tahap 4 (dari baris `pod_reviews`), bukan di sini.
3. `ajukan_pengecualian_cap(_pod_id uuid, _alasan text, _bukti_path text)`:
   - Pemanggil: cs pemilik resi, supervisor_cs, atau admin. POD harus `MENUNGGU_VERIFIKASI`. Satu pengajuan `diajukan` per POD (pengajuan ganda ditolak). `_bukti_path` wajib dan harus berada di bawah `<shipment_id>/pengecualian/` (file diunggah oleh Edge Function Task 2).
4. `putuskan_pengecualian_cap(_exception_id uuid, _setuju boolean, _catatan text)`:
   - Pemanggil: supervisor_cs (atau admin). Pengaju tidak boleh memutuskan pengajuannya sendiri, dengan pesan jelas (selain constraint tabel yang sudah ada). Hanya yang berstatus `diajukan`.
5. `tandai_asli_diterima(_shipment_id uuid, _diterima_at timestamptz, _penerima text, _cocok_dengan_foto boolean)`:
   - Pemanggil: cs pemilik resi, admin_trucking, atau admin. `_cocok_dengan_foto` harus `true`. `_diterima_at` tidak boleh di masa depan dan tidak sebelum `arrival_at`. Hanya sekali per resi.
   - Efek: `pod_originals`, `shipments.original_status = 'DITERIMA_KANTOR'`.
6. `ganti_sopir(_shipment_id uuid, _driver_id uuid)`:
   - Pemanggil: admin, admin_trucking, cs pemilik resi, atau vendor_koordinator untuk resi vendornya dengan sopir dari vendornya sendiri. Sopir harus `aktif`. Tidak bisa bila foto sudah `DITERIMA`.
   - Efek: `shipments.driver_id` (dan `vendor_id` mengikuti sopir), tautan aktif dicabut (aturan bisnis 1). Periksa apakah pencabutan saat ganti sopir sudah ada di migrasi Tahap 1 (`import_shipments`); bila logika itu ada di dalam fungsi impor, satukan ke satu tempat (misalnya trigger pada perubahan `driver_id`) supaya tidak ganda.
7. View `public.antrean_pod` (`with (security_invoker = true)`, jadi RLS `shipments` berlaku) satu baris per resi berisi: kolom resi yang dibutuhkan antrean (no_resi, no_job, no_ti, customer, alamat, jumlah_koli, cs_id, vendor, sopir dan apakah sopir vendor), `arrival_at`, `photo_status`, `original_status`, `jam_sejak_arrival`, `belum_unggah_lewat_24j`, `original_deadline`, `asli_lewat_batas`, `siap_tagih`, data POD terbaru (id, versi, uploaded_at, cap_tidak_tersedia), status pengecualian terbaru, `diterima_hari_ini` (diterima pada tanggal WIB hari ini), dan `skor_urgensi` atau urutan yang menaruh paling mendesak di atas (aturan urutan Anda tentukan dan tulis di komentar SQL). vendor_koordinator membaca view ini hanya untuk status (tanpa data POD yang sensitif bila RLS `pods` menyembunyikannya; pastikan view tidak membocorkan kolom `pods` ke vendor).
8. Audit: tabel yang berubah sudah ber-trigger audit; pastikan `pod_reviews`, `stamp_exceptions`, `pod_originals`, `pods`, `shipments`, `pod_upload_links` tercatat.

**Uji `src/test/db/tahap3.db.test.ts` (wajib, terhadap server sungguhan):**
- Selesai bila: POD tanpa cap (`cap: false`) dan tanpa pengecualian ditolak `terima_pod` lewat panggilan RPC langsung; juga POD `cap_tidak_tersedia` dengan checklist `cap: true` tanpa pengecualian ditolak; checklist kurang satu kunci ditolak; nilai non-boolean ditolak.
- Dengan pengecualian `diajukan` (belum disetujui) tetap ditolak; setelah `disetujui` oleh supervisor lain, diterima.
- Pengaju (akun yang juga diberi peran supervisor_cs untuk uji, atau supervisor yang mengajukan sendiri) tidak bisa menyetujui pengajuannya sendiri.
- cs B tidak bisa menerima/menolak/mengajukan untuk resi cs A; vendor_koordinator tidak bisa menerima.
- Tolak `lainnya` tanpa catatan ditolak; tolak sah membuat status `DITOLAK`, dan sopir bisa mengirim ulang lewat Edge Function `sopir` (versi 2) lalu status kembali `MENUNGGU_VERIFIKASI`; versi 1 tetap ada (tidak ditimpa).
- Terima POD versi lama (bukan terbaru) ditolak; terima dua kali ditolak.
- Setelah diterima, tautan berstatus `selesai` dan `sopir?aksi=buka` menjawab "tautan tidak berlaku".
- `tandai_asli_diterima`: cocok `false` ditolak, masa depan ditolak, cs B ditolak, admin_trucking berhasil; `siap_tagih` di `antrean_pod` mengikuti `billing_requires_original`.
- `ganti_sopir`: vendor_koordinator hanya untuk resi vendornya dengan sopir vendornya; tautan lama dicabut.
- `antrean_pod`: cs A hanya melihat resinya; vendor tidak melihat kolom/isi POD sensitif.
- Audit log tercatat untuk terima, tolak, pengecualian, asli diterima.
- Buat POD uji lewat Edge Function `sopir` (OTP dari outbox, seperti uji Tahap 2) atau, bila jauh lebih sederhana, sisipkan baris `pods`/`pod_files` dengan service role; tulis pilihan Anda di laporan.

**Selesai bila task:** migrasi diterapkan ke remote, tipe di-generate, `bun run test:db` seluruhnya lulus, tsc dan eslint bersih, satu commit atau lebih.

## Task 2: Tahap 3 Edge Function `pod-staf`

**Tujuan:** staf melihat foto lewat signed URL, mengunggah bukti pengecualian, dan mengunggah POD atas nama sopir, tanpa akses storage langsung.

**File:** `supabase/functions/pod-staf/index.ts`, `supabase/config.toml` bila perlu, migrasi tambahan `20261210031000_tahap3_atas_nama.sql` bila butuh fungsi SQL, `src/test/db/tahap3-staf.db.test.ts`.

**Yang dibangun:** Edge Function dengan JWT staf (pola `supabase/functions/tautan-sopir/index.ts` untuk auth, `_shared/http.ts` untuk CORS/JSON), aksi lewat `?aksi=`:
1. `foto` (`{pod_id}`): hanya staf internal yang `can_see_shipment` (cek dengan klien ber-JWT pemanggil, misalnya `select` ke `pods` yang tunduk RLS). Mengembalikan semua halaman POD itu beserta versi lain resi yang sama bila diminta (`{shipment_id}` untuk riwayat versi), tiap file dengan `signed_url` berumur 300 detik, `halaman`, `sumber`, `peringatan`, `ukuran`. vendor_koordinator ditolak.
2. `bukti` (body JPEG mentah, header `x-shipment`): unggah bukti pengganti cap ke `<shipment_id>/pengecualian/<uuid>.jpg`, validasi magic byte JPEG dan maksimal 5 MB, pemanggil cs pemilik/supervisor_cs/admin. Mengembalikan `path` untuk `ajukan_pengecualian_cap`. Juga `bukti_url` (`{exception_id}`) mengembalikan signed URL 300 detik untuk bukti.
3. `unggah` dan `kirim` atas nama sopir: pemanggil admin_trucking, cs pemilik resi, atau admin. Mengikuti aturan yang sama dengan `sopir` Tahap 2 (maks 10 halaman, JPEG, 5 MB, nama penerima wajib, cap XOR `cap_tidak_tersedia` + alasan, idempoten dengan `client_submission_id`, hanya bila `photo_status` `BELUM_DIUNGGAH` atau `DITOLAK`). `pods.sumber` dan `pod_files.sumber` = `atas_nama_sopir`, `uploaded_by` = user pemanggil. Pakai ulang logika SQL `sopir_kirim` sejauh mungkin (misalnya refaktor intinya ke fungsi `private` yang dipanggil keduanya) daripada menyalin; bila refaktor, uji Tahap 2 harus tetap lulus.
- Batasi laju dengan `hit_rate_limit` per user.

**Uji `src/test/db/tahap3-staf.db.test.ts`:** signed URL bisa diunduh dan mengembalikan JPEG; cs B dan vendor ditolak `foto`; bukti non-JPEG ditolak; unggah atas nama sopir oleh admin_trucking menghasilkan POD `sumber atas_nama_sopir` dengan `uploaded_by` benar dan idempoten; cs B tidak bisa unggah atas nama untuk resi cs A; unduh langsung storage oleh staf tetap ditolak.

**Selesai bila task:** fungsi di-deploy, uji lulus, seluruh `bun run test:db` lulus.

## Task 3: Tahap 3 halaman "Trucking & POD" (ringkasan, antrean, panel detail)

**Tujuan:** layar utama verifikasi CS.

**File:** `src/routes/_app/trucking.tsx` (rute `/trucking`), komponen di `src/components/trucking/` (misalnya `ringkasan.tsx`, `antrean.tsx`, `panel-detail.tsx`, `penampil-foto.tsx`), helper data di `src/lib/trucking.ts`, nav di `src/routes/_app.tsx`.

**Yang dibangun:**
- Nav "Trucking & POD" untuk admin, supervisor_cs, cs, admin_trucking, vendor_koordinator.
- Ringkasan (kartu angka, klik = filter): menunggu verifikasi; belum diunggah lewat 24 jam sejak arrival; ditolak menunggu unggah ulang; diterima hari ini; kertas asli lewat batas. Dihitung dari `antrean_pod`.
- Antrean: tabel padat dengan kolom resi/job/customer, sopir (label "Uniair" atau nama vendor), status foto (StatusBadge), lama sejak arrival (mis. "26 j"), status kertas asli (+ "Lewat batas" / "Siap kirim tagihan"), aksi. Filter status, pencarian (resi/job/customer/sopir), urutan default paling mendesak di atas. Kartu di mobile seperti Data Resi.
- Panel detail (sheet/drawer di kanan) untuk resi terpilih: foto per halaman dari `pod-staf?aksi=foto` dengan zoom (klik/scroll, tombol + dan -) dan putar 90 derajat, waktu server unggah, lokasi bila ada (koordinat + akurasi, tautan ke peta tidak wajib), saluran tautan, sumber foto per halaman, peringatan buram/gelap, catatan sopir, nama penerima, status cap dari sopir, dan riwayat versi (daftar versi; pilih versi menampilkan fotonya; keputusan review per versi).
- vendor_koordinator hanya melihat status resi vendornya: tanpa foto dan tanpa aksi verifikasi (aksi ganti sopir dikerjakan Task 4).
- Belum ada aksi tulis di task ini selain membuka panel (aksi di Task 4). Sediakan tempat (slot) aksi di panel supaya Task 4 tinggal mengisi.

**Uji:** unit test untuk helper urutan/label di `src/lib/trucking.test.ts`; tsc/eslint/build bersih; satu screenshot headless desktop dan mobile dari halaman dengan data contoh untuk dicek controller (simpan ke scratchpad `/private/tmp/claude-501/s/325118489942/scratchpad/t3-*.png`), tanpa galat konsol.

## Task 4: Tahap 3 aksi verifikasi, uji layar, dan laporan Tahap 3

**Tujuan:** semua aksi Tahap 3 di panel detail, uji layar "Selesai bila", laporan.

**File:** komponen di `src/components/trucking/` (misalnya `verifikasi.tsx`, `tolak-dialog.tsx`, `pengecualian.tsx`, `asli-dialog.tsx`, `ganti-sopir-dialog.tsx`, `unggah-atas-nama.tsx`), `scripts/uji-layar/tahap3.mjs`, `docs/laporan/03-tahap3.md`.

**Yang dibangun:**
- Checklist (a)-(e) dengan label dari spec; tombol "Terima POD" hanya aktif bila semua tercentang, atau (c) diganti pengecualian yang `disetujui` (tampilkan teks "Cap diganti pengecualian yang disetujui <nama supervisor>"). Server tetap penentu; galat server ditampilkan.
- "Tolak": dialog wajib pilih alasan; `lainnya` wajib catatan; menampilkan bahwa sopir akan diminta unggah ulang.
- Pengecualian cap: cs mengajukan dengan alasan dan foto bukti pengganti (pilih file, dikompres dengan `prosesFoto`, unggah ke `pod-staf?aksi=bukti`); supervisor_cs melihat antrean pengecualian (di ringkasan atau tab "Pengecualian cap", termasuk POD dengan `cap_tidak_tersedia` dari sopir yang belum diajukan, ditandai "menunggu pengajuan CS") dan menyetujui/menolak dengan catatan; tombol setujui tidak muncul/aktif untuk pengaju sendiri.
- "Tandai asli diterima" (cs pemilik, admin_trucking, admin): tanggal-jam (default sekarang, WIB), penerima, centang wajib "Cocok dengan foto".
- Label "Siap kirim tagihan".
- Aksi tautan: pakai ulang `TautanDialog` (terbitkan ulang, cabut).
- "Ganti sopir" (admin, admin_trucking, cs pemilik, vendor_koordinator untuk vendornya): pilih dari sopir aktif (vendor hanya sopir vendornya); peringatan bahwa tautan lama dicabut.
- "Unggah atas nama sopir" (admin_trucking, cs pemilik, admin): pilih file (maks 10, dikompres `prosesFoto`), nama penerima, cap/alasan, kirim lewat `pod-staf` dengan `client_submission_id`.
- Setelah aksi: invalidasi query, toast berhasil/gagal.

**Uji layar `scripts/uji-layar/tahap3.mjs` (headless, desktop 1440x900):** buat resi uji dengan POD tanpa cap (lewat Edge Function `sopir` atau service role), login cs A: tombol "Terima POD" nonaktif selama (c) tidak tercentang dan tidak ada pengecualian; ajukan pengecualian; login supervisor: setujui; login cs A: terima berhasil, status "Diterima"; tandai asli diterima, label "Siap kirim tagihan" muncul; tolak alur pada resi lain; vendor hanya melihat status dan ganti sopir; pengaju tidak melihat tombol setujui untuk pengajuannya; tanpa galat konsol. Bersihkan data uji. Simpan screenshot ke scratchpad.

**Laporan `docs/laporan/03-tahap3.md`:** format Global Constraints; "Selesai bila" = POD tanpa cap dan tanpa pengecualian tidak bisa diterima, termasuk lewat API langsung (bukti dari uji Task 1 dan uji layar). Cantumkan hasil `bun run test`, `bun run test:db`, uji layar, tsc, eslint, build, dan `supabase db advisors --remote --type security`.

## Task 5: Tahap 4 database, lapisan pesan dan penjadwal pengingat

**Tujuan:** logika pengingat, tugas, eskalasi, dan antrean pesan di Postgres, deterministik dan tepat satu kali, dapat diuji dengan waktu dimundurkan.

**File:** `supabase/migrations/20261210040000_tahap4_pesan.sql`, `src/test/db/tahap4.db.test.ts`, types.

**Yang dibangun:**
- Setting baru `mode_pesan`: `"simulasi"` (default) atau `"langsung"`. Aturan:
  - `simulasi`: pesan hanya dibuat untuk resi `is_sample = true`, saluran `simulasi`, dan langsung ditandai `terkirim` oleh pengirim (Task 6). Pesan untuk resi bukan contoh tidak dibuat sama sekali (tugas internal tetap dibuat).
  - `langsung`: pesan hanya untuk resi bukan contoh, saluran `whatsapp` lalu `sms` sebagai cadangan. Resi contoh tidak pernah dikirimi pesan sungguhan.
  - Jadi simulasi tidak pernah aktif bersamaan dengan data asli.
- Tabel `message_templates` (`kode text primary key`, `isi text`, `updated_at`, `updated_by`), RLS: baca staf internal, ubah lewat RPC `ubah_templat_pesan(_kode, _isi)` oleh supervisor_cs atau admin, audit. Isi awal berbahasa Indonesia sederhana dengan placeholder `{no_resi}`, `{tautan}`, `{kode}`, `{batas}`, `{customer}`, `{alasan}`. Kode templat minimal: `tautan_sopir`, `otp`, `ingat_unggah`, `unggah_ulang`, `ingat_asli`, `vendor_belum_unggah`, `vendor_ingat_asli`. Templat yang ada di `sopir/index.ts` untuk OTP dipindah ke tabel ini.
- Kontak koordinator vendor: kolom `vendors.hp_koordinator` (nullable, format `+628...` sama dengan `drivers.hp`). Pengingat vendor dikirim ke nomor itu bila ada, dan juga menjadi tugas untuk setiap pengguna vendor_koordinator vendor itu (`assigned_user`), sehingga RLS tugas yang ada tetap membatasi per pengguna.
- Fungsi inti `private.penjadwal_tick(_now timestamptz default now()) returns jsonb` (grant hanya `service_role` lewat wrapper `public.penjadwal_tick` dengan grant ke `service_role` saja):
  - Membaca setting saat dijalankan.
  - Kejadian, masing-masing tepat satu kali lewat `messages_outbox.idempotency_key` atau `tasks.dedupe_key` yang unik (format kunci tulis di komentar SQL, sertakan id resi dan `arrival_at` agar arrival yang dikoreksi tidak memicu ganda secara keliru):
    - Resi punya `no_ti` dan sopir, belum ada tautan aktif dan foto belum `DITERIMA`: kembalikan permintaan "kirim tautan" (tautan dibuat oleh Task 6 karena butuh `LINK_SECRET`). Penerbitan via `terbitkan_tautan_sopir` hanya bisa oleh staf; buat varian `private`/service_role untuk penjadwal.
    - Penolakan baru (`pod_reviews` `tolak`): pesan `unggah_ulang` ke sopir, kunci per review.
    - `remind_upload_hours` sejak arrival dan masih `BELUM_DIUNGGAH`: pesan `ingat_unggah` ke sopir.
    - `cs_task_hours` sejak arrival dan belum `DITERIMA`: tugas `cs_24j` untuk `cs_id`; bila sopir vendor dan foto `BELUM_DIUNGGAH` atau `DITOLAK`: pesan `vendor_belum_unggah` ke koordinator vendor + tugas untuk pengguna vendor itu.
    - `escalate_hours` sejak arrival dan belum `DITERIMA`: tugas `eskalasi_48j` untuk peran supervisor_cs dan admin_trucking (`assigned_role`).
    - Lewat `original_remind_workdays` hari kerja tanpa kertas asli: pesan `ingat_asli` ke sopir dan `vendor_ingat_asli` ke koordinator vendor (bila sopir vendor).
    - Lewat `original_task_workdays` hari kerja: tugas `asli_3hk` untuk cs (`assigned_user`) dan admin_trucking (`assigned_role`).
  - Penutupan otomatis: tugas foto (`cs_24j`, `eskalasi_48j`, tugas vendor) tertutup (`status 'selesai'`, `closed_at`) saat foto `DITERIMA`; tugas `asli_3hk` saat `DITERIMA_KANTOR`.
  - Pesan yang dibuat masuk `messages_outbox` berstatus `antre` dengan isi dari templat (kecuali yang butuh token, dikembalikan untuk Task 6). Kembalikan ringkasan jumlah per jenis kejadian.
  - Hanya resi dengan `arrival_at` yang dihitung untuk pengingat waktu.
- Tambah kolom yang dibutuhkan outbox bila perlu (misalnya `kejadian`, `upaya`, `next_attempt_at`), tanpa mengubah arti kolom lama.
- Pengaturan dan hari libur: RPC `ubah_pengaturan(_key, _value jsonb)` (admin, validasi tipe dan rentang tiap kunci, termasuk `mode_pesan`; beralih ke `langsung` ditolak selama penyedia belum dikonfigurasi, ditandai setting `penyedia_siap` yang hanya bisa di-set service role), `tambah_hari_libur(_tanggal, _keterangan)`, `hapus_hari_libur(_tanggal)` (admin), semua teraudit.
- Isi `holidays` awal: biarkan kosong (placeholder Context "daftar hari libur awal" masih terbuka); uji membuat hari libur sendiri lalu menghapusnya.

**Uji `src/test/db/tahap4.db.test.ts` (Selesai bila):** untuk resi uji contoh, set `arrival_at` mundur bertahap (misalnya 3 jam, 25 jam, 49 jam, lalu tanggal yang melewati 2 dan 3 hari kerja termasuk akhir pekan dan satu hari libur uji), panggil `penjadwal_tick` dua kali di setiap tahap lewat service role, dan pastikan setiap pengingat/tugas muncul tepat satu kali, pada tahap yang benar, dan tidak muncul sebelum waktunya. Juga: tugas tertutup otomatis setelah diterima / asli diterima; resi bukan contoh dalam mode simulasi tidak membuat pesan tetapi tetap membuat tugas; cs tidak bisa memanggil `penjadwal_tick` dan `ubah_pengaturan`; supervisor bisa ubah templat, cs tidak; hitungan hari kerja melewati akhir pekan dan hari libur benar. Kembalikan setting yang diubah uji ke nilai semula.

## Task 6: Tahap 4 Edge Function pengirim dan penjadwal terjadwal

**Tujuan:** pesan benar-benar diproses lewat adapter, fallback SMS, tautan otomatis, dan penjadwal berjalan tiap 5 menit.

**File:** `supabase/functions/_shared/pesan.ts` (adapter), `supabase/functions/penjadwal/index.ts`, refaktor `supabase/functions/sopir/index.ts` (OTP lewat lapisan pesan), migrasi `20261210042000_tahap4_cron.sql`, `src/test/db/tahap4-pengirim.db.test.ts`.

**Yang dibangun:**
- `_shared/pesan.ts`: antarmuka adapter `kirim(pesan) -> {ok, error?}` dengan tiga implementasi:
  - `simulasi`: tidak mengirim ke luar; menandai `terkirim`. Hanya untuk resi contoh (tolak bila resi bukan contoh).
  - `whatsapp` dan `sms`: membaca kredensial dari secret Edge Function (nama env generik: `WHATSAPP_API_URL`, `WHATSAPP_API_TOKEN`, `WHATSAPP_SENDER`, `SMS_API_URL`, `SMS_API_TOKEN`, `SMS_SENDER`). Selama secret tidak ada, adapter mengembalikan galat "penyedia belum dikonfigurasi" dan pesan berstatus `gagal` dengan error itu. Jangan mengarang format request penyedia tertentu; tulis titik integrasi yang jelas dengan komentar bahwa format menunggu penyedia yang dipilih.
- Pengirim (dipakai penjadwal dan OTP): memilih adapter sesuai `mode_pesan`; fallback: pesan WhatsApp yang belum `terkirim` setelah `wa_fallback_minutes` mendapat satu pesan SMS dengan `idempotency_key` = kunci asal + `:sms` (tepat satu kali); mencatat saluran, waktu (`sent_at`), status, error.
- `penjadwal` (Edge Function, `--no-verify-jwt`, memeriksa header `Authorization: Bearer <PENJADWAL_SECRET>` secara timing-safe): memanggil `penjadwal_tick`, menerbitkan tautan untuk permintaan "kirim tautan" (versi via fungsi service-role dari Task 5, token via `_shared/tautan.ts`, URL dasar dari setting atau env `APP_BASE_URL`; pakai URL publish Lovable yang ada di `ALLOWED_ORIGINS`/`DEFAULT_ORIGIN` di `_shared/http.ts`), membuat pesan `tautan_sopir` (`pod_upload_links.saluran` diisi), lalu memproses semua pesan `antre` dan fallback.
- `sopir` OTP: ganti tulis outbox langsung dengan lapisan pesan (simulasi untuk resi contoh seperti sekarang; mode langsung lewat adapter; resi bukan contoh dalam mode simulasi tetap 503 `pengiriman_belum_tersedia`). Uji Tahap 2 harus tetap lulus.
- Jadwal: migrasi mengaktifkan `pg_cron` dan `pg_net`, menyimpan `PENJADWAL_SECRET` di Supabase Vault (nilai dimasukkan lewat perintah, bukan ditulis di file migrasi), dan `cron.schedule('uniair-penjadwal', '*/5 * * * *', ...)` yang memanggil `net.http_post` ke `https://gnqzneoetfwjdekwobgk.supabase.co/functions/v1/penjadwal` dengan header dari Vault. Secret Edge Function `PENJADWAL_SECRET` di-set dengan nilai yang sama (lihat aturan rahasia).

**Uji `src/test/db/tahap4-pengirim.db.test.ts`:** panggil `penjadwal` tanpa/dengan secret salah: 401; dengan secret benar (dibaca dari secret? tidak bisa dari klien. Gunakan: simpan nilai yang sama di `.env.local` sebagai `PENJADWAL_SECRET` saat membuatnya, tanpa mencetaknya) memproses resi uji contoh: tautan otomatis terkirim tepat satu kali dengan token yang bisa dibuka `sopir?aksi=buka`; pesan simulasi `terkirim`; panggilan kedua tidak menggandakan; fallback SMS dibuat tepat satu kali untuk pesan WhatsApp uji yang tertahan lebih dari 10 menit (sisipkan baris uji lewat service role); adapter whatsapp tanpa kredensial menghasilkan `gagal` "penyedia belum dikonfigurasi". Cek `cron.job` berisi jadwal `*/5 * * * *` (query read-only).

**Selesai bila task:** fungsi di-deploy, cron terdaftar, semua uji lulus termasuk regresi.

## Task 7: Tahap 4 halaman Pengaturan, Templat, Tugas, Kotak keluar simulasi, dan laporan Tahap 4

**File:** `src/routes/_app/pengaturan.tsx`, `src/routes/_app/tugas.tsx`, `src/routes/_app/kotak-keluar.tsx`, komponen di `src/components/pengaturan/`, banner mode simulasi di `src/routes/_app.tsx`, `scripts/uji-layar/tahap4.mjs`, `docs/laporan/04-tahap4.md`.

**Yang dibangun:**
- Pengaturan (admin): ubah semua nilai setting (7 hari, 10 menit, 2 jam, 24 jam, 48 jam, 2 dan 3 hari kerja, `billing_requires_original`, `mode_pesan` dengan penjelasan dan konfirmasi), kelola hari libur (tambah/hapus, urut tanggal).
- Templat pesan (supervisor_cs dan admin): ubah isi per kode, dengan daftar placeholder yang tersedia dan pratinjau dengan data contoh.
- Tugas (semua staf): tugas terbuka untuk saya/peran saya, tautan ke resi di Trucking & POD, filter terbuka/selesai, badge jumlah di nav.
- Kotak keluar simulasi (admin saja): pesan saluran `simulasi` untuk resi contoh, dengan isi, status, waktu.
- Banner jelas di semua halaman staf selama `mode_pesan = simulasi`: "Mode simulasi: pesan tidak dikirim ke sopir sungguhan."
- Uji layar headless: admin ubah satu setting lalu kembalikan; tambah dan hapus hari libur; supervisor ubah templat lalu kembalikan; cs melihat tugas `cs_24j` dari resi uji (jalankan `penjadwal_tick` via service role dengan arrival mundur); banner tampil; tanpa galat konsol.
- Laporan `docs/laporan/04-tahap4.md`: "Selesai bila" = uji waktu dimundurkan menghasilkan setiap pengingat tepat satu kali (bukti Task 5 dan 6), plus semua hasil uji lain, advisor keamanan, dan risiko (penyedia WA/SMS belum ada, templat WA perlu persetujuan Meta, hari libur belum diisi).

## Task 8: Tahap 5 Laporan POD

**File:** migrasi `20261210050000_tahap5_laporan.sql`, `src/routes/_app/laporan.tsx`, komponen `src/components/laporan/`, `src/lib/laporan.ts` (+ unit test), `src/test/db/tahap5.db.test.ts`.

**Yang dibangun:**
- RPC `laporan_pod(_dari date, _sampai date, _cs_id uuid default null, _vendor_id uuid default null) returns jsonb` (`security invoker` atau definer yang menghormati `can_see_shipment`; cs hanya data miliknya; vendor_koordinator hanya vendornya; periode berdasarkan tanggal arrival WIB):
  - Persentase POD DITERIMA dalam 24 jam sejak arrival (pembilang, pembagi).
  - Rata-rata jam arrival -> diunggah (versi pertama) dan diunggah (versi yang diterima) -> diterima, beserta jumlah data.
  - Jumlah penolakan per alasan; jumlah pengecualian cap (diajukan, disetujui, ditolak).
  - Persentase kertas asli diterima dalam 3 hari kerja (batas = `private.original_deadline`), pembilang dan pembagi.
  - Antrean terbuka per CS (menunggu verifikasi, ditolak menunggu unggah ulang, belum diunggah).
- Halaman "Laporan POD" (admin, supervisor_cs, cs, admin_trucking; vendor_koordinator hanya vendornya): filter periode (default 30 hari terakhir), CS, vendor; kartu metrik; setiap persentase menampilkan pembagi ("12 dari 15"); pembagi nol menampilkan "belum ada data"; tabel antrean per CS; unduh CSV (pakai pola `src/lib/csv.ts`, BOM untuk Excel, pemisah koma) berisi metrik dan baris per resi dalam periode.
- Uji DB: angka dari skenario resi uji yang diketahui (hitung manual di uji) termasuk pembagi nol; isolasi cs A/B dan vendor.

## Task 9: Tahap 5 pengujian lengkap, pemeriksaan keamanan, laporan akhir

**File:** `src/test/db/tahap5-keamanan.db.test.ts` (atau tambahan pada file yang ada), `scripts/uji-layar/tahap5.mjs`, `docs/laporan/05-tahap5.md`.

**Yang dibangun:**
- Pastikan ada uji otomatis (baru atau yang sudah ada, petakan) untuk setiap butir spec Tahap 5: hak akses antar CS dan antar vendor (tambah vendor kedua bila belum diuji); tautan kedaluwarsa, dicabut, versi lama; batas OTP; unggah ganda; menerima POD tanpa cap; pengaju menyetujui pengecualiannya sendiri; hitungan hari kerja melewati akhir pekan dan hari libur (uji SQL `private.add_workdays`/`original_deadline` lewat wrapper service-role atau lewat efek yang teramati).
- Pemeriksaan keamanan, dengan bukti perintah dan hasil:
  - Semua tabel `public` RLS aktif (`select relname, relrowsecurity from pg_class ...`), tidak ada grant tulis ke `anon`/`authenticated` pada tabel.
  - `supabase db advisors --remote --type security` dan `--type performance`; jelaskan tiap temuan.
  - Grep repo: tidak ada kunci/rahasia di kode dan frontend (selain publishable key yang memang publik), `.env.local` di-ignore.
  - Grep: halaman sopir (`src/lib/sopir`, `src/components/sopir`, `src/routes/p.*`) tidak mengimpor klien Supabase.
  - Edge Function publik (`sopir`, `penjadwal`) menolak tanpa token/secret.
- Uji layar Tahap 5: halaman Laporan POD dengan filter dan unduh CSV.
- Jalankan seluruh suite (`bun run test`, `bun run test:db`, semua `scripts/uji-layar/*.mjs`), catat jumlah lulus/gagal per suite.
- Laporan akhir `docs/laporan/05-tahap5.md`: format standar, plus tabel status kelima "Selesai bila" (Tahap 1-5) dengan bukti, daftar uji per butir spec Tahap 5 dengan status lulus/gagal/belum dibuat, hasil pemeriksaan keamanan, dan setiap placeholder Context yang masih terbuka (penyedia WA/SMS, hari libur, retensi dan teks UU PDP, keputusan finance `billing_requires_original`, cakupan pilot, perangkat uji lapangan) serta fitur yang belum dibuat atau belum diuji.
