// Uji layar Tahap 5 (headless): halaman Laporan POD dan halaman sopir tanpa akses database.
// - Saringan periode, CS, dan vendor; kartu "x dari y" dan "belum ada data"; antrean kosong.
// - Unduhan CSV: BOM, nama file, isi blok metrik dan baris resi, netralisasi rumus.
// - Cakupan peran: cs (HP 390x844, tanpa saringan CS), koordinator vendor (tanpa saringan, tanpa
//   nama CS), supervisor (saringan CS). Tanpa geser horizontal dan tanpa galat konsol.
// - Halaman sopir /p/<token>: hanya memanggil Edge Function sopir, tidak pernah /rest atau /storage.
// Basis data dipakai bersama data sungguhan, jadi skrip ini:
// - membuat resi uji RS-CONTOH-UJI-T5UI-<waktu>-* (is_sample) di periode lampau 7-11 April 2025 dengan
//   vendor sementara (hanya resi uji yang memakainya, sehingga angkanya mutlak), terdaftar di
//   penjadwal_kecuali_uji, lalu menghapus semuanya di finally;
// - tidak mengubah setting global apa pun;
// - memotret baris rate_limits pod_staf milik akun contoh yang dipakai dan mengembalikannya.
// Env dibaca saat jalan; tidak ada rahasia di file ini.
// Jalankan: APP_DIR=$PWD PW_CORE=<playwright-core> PW_EXE=<chrome-headless-shell> OUT_DIR=<folder> node scripts/uji-layar/tahap5.mjs
import { createRequire } from "node:module";
import { pastikanDbUji } from "../penjaga-db.mjs";
import fs from "node:fs";
const require = createRequire(process.env.APP_DIR + "/package.json");
const { chromium } = require(process.env.PW_CORE);
const { createClient } = require("@supabase/supabase-js");

const BASE = "http://localhost:8081";
const OUT = process.env.OUT_DIR;
const URL_ = process.env.VITE_SUPABASE_URL;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
// Basis data bersama: berhenti bila sudah ada resi bukan contoh (kecuali UJI_DB_BERSAMA=izinkan).
await pastikanDbUji(service);
const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T5UI-${STAMP}-`;
const VENDOR = `Vendor Uji T5UI ${STAMP}`;
const VENDOR_KOSONG = `Vendor Uji T5UI ${STAMP} Kosong`;
const HP = `+62803${String(STAMP).slice(-7)}`;
const DARI = "2025-04-07";
const SAMPAI = "2025-04-11";
const FILE = `laporan-pod-${DARI}-sd-${SAMPAI}.csv`;
const RUMUS = '=HYPERLINK("http://contoh.invalid","klik")';
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
/** "YYYY-MM-DD HH:MM" WIB ke ISO. */
const wib = (s) => new Date(`${s.replace(" ", "T")}:00+07:00`).toISOString();
const jamDari = (iso, j) => new Date(Date.parse(iso) + j * 3600_000).toISOString();

async function profilId(email) {
  const { data, error } = await service.from("profiles").select("id").eq("email", email).single();
  if (error) throw error;
  return data.id;
}
async function must(label, p) {
  const { data, error } = await p;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

const akun = {
  admin: "admin.contoh@example.com",
  spv: "supervisor.contoh@example.com",
  cs: "cs.a.contoh@example.com",
  csB: "cs.b.contoh@example.com",
  vendor: "vendor.contoh@example.com",
};
const uid = {};
for (const [k, e] of Object.entries(akun)) uid[k] = await profilId(e);
const kunciLimit = Object.values(uid).map((id) => `pod_staf:${id}`);
const snapshotLimit = async () => {
  const { data, error } = await service
    .from("rate_limits")
    .select("kunci,jendela,jumlah")
    .in("kunci", kunciLimit);
  if (error) throw new Error(`rate_limits: ${error.message}`);
  return new Map(data.map((r) => [`${r.kunci}|${r.jendela}`, r]));
};
const limitAwal = await snapshotLimit();

const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXE });
let aktif = null; // halaman terakhir, untuk tangkapan layar saat galat

async function masuk(email, viewport) {
  const ctx = await browser.newContext({ viewport, locale: "id-ID", acceptDownloads: true });
  const page = await ctx.newPage();
  aktif = page;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(process.env.SEED_PASSWORD);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(/\/resi/, { timeout: 60000 });
  return { ctx, page, errors };
}
const tanpaGeser = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Buka Laporan lewat menu, lalu tunggu kartu pertama. */
async function bukaLaporan(page) {
  await page.getByRole("link", { name: "Laporan" }).first().click();
  await page.waitForURL(/\/laporan/);
  await page.locator('[data-metrik="pod_24j"]').waitFor({ timeout: 30000 });
}

/** Tunggu ringkasan "<n> resi tiba pada DARI s.d. SAMPAI." (tanpa "Memperbarui"), kembalikan n. */
async function tungguRingkasan(page, dari = DARI, sampai = SAMPAI) {
  const h = await page.waitForFunction(
    ([d, s]) => {
      const re = new RegExp(`^(\\d+) resi tiba pada ${d} s\\.d\\. ${s}\\.$`);
      for (const p of document.querySelectorAll("main p")) {
        const m = re.exec((p.textContent ?? "").trim());
        // Objek, bukan angka: 0 bernilai falsy dan membuat waitForFunction terus menunggu.
        if (m) return { n: Number(m[1]) };
      }
      return null;
    },
    [dari, sampai],
    { timeout: 30000 },
  );
  return (await h.jsonValue()).n;
}

async function aturPeriode(page, dari = DARI, sampai = SAMPAI) {
  await page.locator("#laporan-dari").fill(dari);
  await page.locator("#laporan-sampai").fill(sampai);
}

async function kartu(page) {
  const hasil = {};
  for (const id of ["pod_24j", "jam_arrival_unggah", "jam_unggah_diterima", "asli_3_hari_kerja"]) {
    const k = page.locator(`[data-metrik="${id}"]`);
    hasil[id] = [
      (await k.locator("[data-nilai]").innerText()).trim(),
      (await k.locator("[data-detail]").innerText()).trim(),
    ];
  }
  return hasil;
}

/** Klik Unduh CSV, simpan ke OUT_DIR, kembalikan { nama, buf, teks }. */
async function unduh(page, label) {
  const tombol = page.getByRole("button", { name: "Unduh CSV" });
  await tombol.waitFor();
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll("button")].find(
        (b) => b.textContent?.includes("Unduh CSV") && b.disabled,
      ),
  );
  const [dl] = await Promise.all([page.waitForEvent("download"), tombol.click()]);
  const path = `${OUT}/t5-${label}.csv`;
  await dl.saveAs(path);
  const buf = fs.readFileSync(path);
  return { nama: dl.suggestedFilename(), buf, teks: buf.subarray(3).toString("utf8") };
}

/** Pengurai CSV sederhana (RFC 4180: kutip ganda, "" di dalam kutip, CRLF). */
function uraiCsv(teks) {
  const rows = [];
  let row = [];
  let sel = "";
  let kutip = false;
  for (let i = 0; i < teks.length; i++) {
    const ch = teks[i];
    if (kutip) {
      if (ch === '"' && teks[i + 1] === '"') ((sel += '"'), i++);
      else if (ch === '"') kutip = false;
      else sel += ch;
    } else if (ch === '"') kutip = true;
    else if (ch === ",") (row.push(sel), (sel = ""));
    else if (ch === "\r") continue;
    else if (ch === "\n") (row.push(sel), rows.push(row), (row = []), (sel = ""));
    else sel += ch;
  }
  row.push(sel);
  rows.push(row);
  return rows;
}

/** Baris CSV per resi uji: kunci tanpa PREFIX -> sel. */
function barisUji(teks) {
  const peta = {};
  for (const r of uraiCsv(teks)) if (r[0].startsWith(PREFIX)) peta[r[0].slice(PREFIX.length)] = r;
  return peta;
}

let vendorId = null;
let vendorKosongId = null;
let sopirId = null;
try {
  // Batas kertas asli di bawah dihitung tanpa hari libur 7-20 April 2025.
  const { count: libur } = await service
    .from("holidays")
    .select("tanggal", { count: "exact", head: true })
    .gte("tanggal", "2025-04-07")
    .lte("tanggal", "2025-04-20");
  if (libur !== 0)
    throw new Error("Ada hari libur 7-20 April 2025; angka uji perlu dihitung ulang");
  // ---- Data uji, periode Senin 7 s.d. Jumat 11 April 2025 WIB, vendor sementara.
  await must("kecuali", service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX }));
  vendorId = (
    await must("vendor", service.from("vendors").insert({ nama: VENDOR }).select("id").single())
  ).id;
  vendorKosongId = (
    await must(
      "vendor kosong",
      service.from("vendors").insert({ nama: VENDOR_KOSONG }).select("id").single(),
    )
  ).id;
  sopirId = (
    await must(
      "sopir",
      service
        .from("drivers")
        .insert({ nama: "Sopir Uji T5UI", hp: HP, vendor_id: vendorId })
        .select("id")
        .single(),
    )
  ).id;
  const resi = async (key, cs, customer, arrival, extra = {}) =>
    (
      await must(
        `resi ${key}`,
        service
          .from("shipments")
          .insert({
            no_resi: PREFIX + key,
            customer,
            alamat: "Jl. Uji Laporan Layar 5",
            jumlah_koli: 1,
            cs_id: cs,
            driver_id: sopirId,
            vendor_id: vendorId,
            arrival_at: arrival,
            is_sample: true,
            ...extra,
          })
          .select("id")
          .single(),
      )
    ).id;
  const pod = async (sid, uploaded, status) =>
    (
      await must(
        "pod",
        service
          .from("pods")
          .insert({
            shipment_id: sid,
            versi: 1,
            client_submission_id: crypto.randomUUID(),
            nama_penerima: "Penerima Uji Layar",
            sumber: "kamera",
            uploaded_at: uploaded,
            status,
          })
          .select("id")
          .single(),
      )
    ).id;
  const CHECKLIST = {
    resi_cocok: true,
    ttd_nama: true,
    cap: true,
    koli_catatan: true,
    halaman_terbaca: true,
  };
  // X1 (cs A): tiba Senin 10:00, unggah +2 jam, diterima +3 jam (dalam 24 jam), asli Selasa.
  const a1 = wib("2025-04-07 10:00");
  const x1 = await resi("X1", uid.cs, RUMUS, a1, {
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  const p1 = await pod(x1, jamDari(a1, 2), "DITERIMA");
  await must(
    "terima X1",
    service.from("pod_reviews").insert({
      pod_id: p1,
      reviewer_id: uid.cs,
      keputusan: "terima",
      checklist: CHECKLIST,
      created_at: jamDari(a1, 5),
    }),
  );
  await must(
    "asli X1",
    service.from("pod_originals").insert({
      shipment_id: x1,
      diterima_at: wib("2025-04-08 15:00"),
      penerima: "Resepsionis Uji Layar",
      cocok_dengan_foto: true,
      dicatat_oleh: uid.cs,
    }),
  );
  // X2 (cs B): tiba Selasa, belum diunggah. X3 (cs B): tiba Rabu, unggah +4 jam, ditolak buram.
  await resi("X2", uid.csB, "+62 Customer Uji", wib("2025-04-08 09:00"));
  // X4 (cs A, vendor contoh Satu): untuk cakupan koordinator vendor Satu; tidak masuk saringan
  // vendor uji di atas.
  const vendorSatu = (
    await must(
      "vendor Satu",
      service.from("vendors").select("id").eq("nama", "PT Contoh Angkut Satu").single(),
    )
  ).id;
  const sopirSatu = (
    await must(
      "sopir Satu",
      service.from("drivers").select("id").eq("hp", "+628000000003").single(),
    )
  ).id;
  await resi("X4", uid.cs, "PT Customer Uji Vendor Satu", wib("2025-04-10 09:00"), {
    driver_id: sopirSatu,
    vendor_id: vendorSatu,
  });
  const a3 = wib("2025-04-09 08:00");
  const x3 = await resi("X3", uid.csB, "@Customer Uji", a3, { photo_status: "DITOLAK" });
  const p3 = await pod(x3, jamDari(a3, 4), "DITOLAK");
  await must(
    "tolak X3",
    service.from("pod_reviews").insert({
      pod_id: p3,
      reviewer_id: uid.csB,
      keputusan: "tolak",
      alasan_tolak: "buram",
      created_at: jamDari(a3, 6),
    }),
  );
  console.log("data uji dibuat");

  // =========================================================== Admin (desktop)
  const a = await masuk(akun.admin, { width: 1440, height: 900 });
  await bukaLaporan(a.page);
  check(
    "admin: saringan periode, CS, dan vendor tampil",
    (await a.page.locator("#laporan-dari").count()) === 1 &&
      (await a.page.locator("#laporan-sampai").count()) === 1 &&
      (await a.page.locator("#laporan-cs").count()) === 1 &&
      (await a.page.locator("#laporan-vendor").count()) === 1,
  );
  await aturPeriode(a.page);
  await a.page.locator("#laporan-vendor").selectOption({ label: VENDOR });
  const nAdmin = await tungguRingkasan(a.page);
  const kAdmin = await kartu(a.page);
  // 24 jam: X1 ya, X2 dan X3 tidak (sudah lewat) = 1 dari 3. Arrival->unggah: X1 2, X3 4 = 3 jam
  // dari 2. Unggah->diterima: X1 3 jam dari 1. Asli 3 hari kerja: X1 ya, X2/X3 lewat = 1 dari 3.
  check(
    "admin + vendor uji: 3 resi, kartu menampilkan persen dan pembagi",
    nAdmin === 3 &&
      JSON.stringify(kAdmin) ===
        JSON.stringify({
          pod_24j: ["33,3%", "1 dari 3"],
          jam_arrival_unggah: ["3 jam", "dari 2 resi"],
          jam_unggah_diterima: ["3 jam", "dari 1 resi"],
          asli_3_hari_kerja: ["33,3%", "1 dari 3"],
        }),
    JSON.stringify({ nAdmin, kAdmin }),
  );
  const tolak = (await a.page.locator('[data-metrik="penolakan"]').innerText()).replace(
    /\s+/g,
    " ",
  );
  check(
    "penolakan per alasan: Foto buram 1, total 1",
    /Foto buram 1/.test(tolak) && /Total penolakan 1/.test(tolak),
    tolak,
  );
  const antrean = await a.page.locator("[data-antrean-cs]").allInnerTexts();
  check(
    "antrean saat ini (vendor uji): satu baris CS B, ditolak 1, belum diunggah 1",
    antrean.length === 1 && /CS B Contoh\s+0\s+1\s+1\s+2/.test(antrean[0]),
    JSON.stringify(antrean),
  );
  await a.page.screenshot({ path: `${OUT}/t5-admin-vendor-uji.png`, fullPage: true });

  const csvAdmin = await unduh(a.page, "admin");
  const bom = [...csvAdmin.buf.subarray(0, 3)];
  check(
    "CSV: BOM UTF-8 dan nama file",
    bom[0] === 0xef && bom[1] === 0xbb && bom[2] === 0xbf && csvAdmin.nama === FILE,
    JSON.stringify({ bom, nama: csvAdmin.nama }),
  );
  const t = csvAdmin.teks;
  const baris = t.split(/\r?\n/);
  check(
    "CSV: blok metrik memuat periode, saringan, jumlah, dan rasio dengan pembagi",
    baris.includes(`Periode arrival (WIB),${DARI} s.d. ${SAMPAI}`) &&
      baris.includes(`Saringan vendor,${VENDOR}`) &&
      baris.includes("Jumlah resi,3") &&
      baris.some((l) => /^POD diterima dalam 24 jam sejak arrival,33\.3%,1,3$/.test(l)) &&
      baris.includes("Penolakan: Foto buram,1"),
    baris.slice(0, 8).join(" | "),
  );
  const sel = uraiCsv(t).flat();
  const bu = barisUji(t);
  check(
    "CSV: rumus di sel teks dinetralkan dengan awalan ' (tidak ada sel yang diawali = + @)",
    bu.X1?.[1] === `'${RUMUS}` &&
      bu.X2?.[1] === "'+62 Customer Uji" &&
      bu.X3?.[1] === "'@Customer Uji" &&
      !sel.some((v) => /^[=+@\t]/.test(v)),
    JSON.stringify([bu.X1?.[1], bu.X2?.[1], bu.X3?.[1]]),
  );
  // Kolom: no_resi, customer, cs, vendor, arrival, status foto, unggah pertama, diterima, jam
  // arrival->unggah, jam unggah->diterima, 24 jam, jumlah tolak, status asli, batas asli, asli
  // diterima, asli dalam 3 hari kerja. Batas asli: Senin -> Kamis, Selasa -> Jumat, Rabu -> Senin.
  const harap = {
    X1: [
      "CS A Contoh",
      VENDOR,
      "2025-04-07 10:00",
      "Diterima",
      "2025-04-07 12:00",
      "2025-04-07 15:00",
      "2",
      "3",
      "ya",
      "0",
      "Diterima kantor",
      "2025-04-10 23:59",
      "2025-04-08 15:00",
      "ya",
    ],
    X2: [
      "CS B Contoh",
      VENDOR,
      "2025-04-08 09:00",
      "Belum diunggah",
      "",
      "",
      "",
      "",
      "tidak",
      "0",
      "Belum di kantor",
      "2025-04-11 23:59",
      "",
      "tidak",
    ],
    X3: [
      "CS B Contoh",
      VENDOR,
      "2025-04-09 08:00",
      "Ditolak",
      "2025-04-09 12:00",
      "",
      "4",
      "",
      "tidak",
      "1",
      "Belum di kantor",
      "2025-04-14 23:59",
      "",
      "tidak",
    ],
  };
  check(
    "CSV: satu baris per resi uji dengan nilai yang dihitung manual",
    Object.keys(bu).sort().join() === "X1,X2,X3" &&
      Object.entries(harap).every(([k, v]) => JSON.stringify(bu[k].slice(2)) === JSON.stringify(v)),
    JSON.stringify(Object.fromEntries(Object.entries(bu).map(([k, v]) => [k, v.slice(2)]))),
  );

  // Pembagi nol: vendor tanpa resi.
  await a.page.locator("#laporan-vendor").selectOption({ label: VENDOR_KOSONG });
  const nKosong = await tungguRingkasan(a.page);
  const kKosong = await kartu(a.page);
  const kosongTeks = await a.page
    .locator("#judul-antrean-cs")
    .locator("..")
    .locator("..")
    .innerText();
  check(
    "pembagi nol: keempat kartu 'belum ada data', antrean kosong 'saat ini'",
    nKosong === 0 &&
      JSON.stringify(kKosong) ===
        JSON.stringify({
          pod_24j: ["belum ada data", "0 dari 0"],
          jam_arrival_unggah: ["belum ada data", "0 resi"],
          jam_unggah_diterima: ["belum ada data", "0 resi"],
          asli_3_hari_kerja: ["belum ada data", "0 dari 0"],
        }) &&
      kosongTeks.includes("Tidak ada antrean terbuka saat ini.") &&
      !kosongTeks.includes("pada periode ini"),
    JSON.stringify({ nKosong, kKosong }),
  );
  await a.page.screenshot({ path: `${OUT}/t5-admin-kosong.png`, fullPage: true });

  // Periode terbalik: pesan galat, tombol unduh nonaktif.
  await a.page.locator("#laporan-dari").fill("2025-04-20");
  const alert = (await a.page.getByRole("alert").first().innerText()).trim();
  check(
    "periode terbalik: pesan galat dan Unduh CSV nonaktif",
    alert === "Tanggal awal periode tidak boleh setelah tanggal akhir" &&
      (await a.page.getByRole("button", { name: "Unduh CSV" }).isDisabled()),
    alert,
  );
  check("admin: tanpa geser horizontal (1440)", await tanpaGeser(a.page));
  check("admin: tanpa galat konsol", a.errors.length === 0, a.errors.join(" | "));
  await a.ctx.close();

  // =========================================================== Supervisor (desktop): saringan CS
  const s = await masuk(akun.spv, { width: 1440, height: 900 });
  await bukaLaporan(s.page);
  await aturPeriode(s.page);
  await s.page.locator("#laporan-vendor").selectOption({ label: VENDOR });
  await s.page.locator("#laporan-cs").selectOption({ label: "CS B Contoh" });
  await s.page.waitForTimeout(300);
  const nSpv = await tungguRingkasan(s.page);
  const kSpv = await kartu(s.page);
  check(
    "supervisor + CS B + vendor uji: 2 resi, 0 dari 2 dalam 24 jam",
    nSpv === 2 && kSpv.pod_24j[0] === "0%" && kSpv.pod_24j[1] === "0 dari 2",
    JSON.stringify({ nSpv, kSpv }),
  );
  const csvSpv = await unduh(s.page, "supervisor");
  check(
    "CSV supervisor: saringan CS tercatat, hanya X2 dan X3",
    csvSpv.teks.includes("Saringan CS,CS B Contoh") &&
      Object.keys(barisUji(csvSpv.teks)).sort().join() === "X2,X3",
    Object.keys(barisUji(csvSpv.teks)).join(),
  );
  check("supervisor: tanpa galat konsol", s.errors.length === 0, s.errors.join(" | "));
  await s.ctx.close();

  // =========================================================== CS A (HP 390x844)
  const c = await masuk(akun.cs, { width: 390, height: 844 });
  await c.page.goto(`${BASE}/laporan`);
  await c.page.locator('[data-metrik="pod_24j"]').waitFor({ timeout: 30000 });
  check(
    "cs: tanpa saringan CS, dengan saringan vendor",
    (await c.page.locator("#laporan-cs").count()) === 0 &&
      (await c.page.locator("#laporan-vendor").count()) === 1,
  );
  await aturPeriode(c.page);
  await c.page.locator("#laporan-vendor").selectOption({ label: VENDOR });
  const nCs = await tungguRingkasan(c.page);
  const kCs = await kartu(c.page);
  check(
    "cs A + vendor uji: hanya resinya (1 resi, 1 dari 1)",
    nCs === 1 && kCs.pod_24j[1] === "1 dari 1" && kCs.asli_3_hari_kerja[1] === "1 dari 1",
    JSON.stringify({ nCs, kCs }),
  );
  check(
    "cs A: antrean vendor uji kosong ('saat ini')",
    (await c.page.getByText("Tidak ada antrean terbuka saat ini.").count()) === 1,
  );
  const csvCs = await unduh(c.page, "cs-a");
  check(
    "CSV cs A: hanya X1, tanpa resi cs B",
    Object.keys(barisUji(csvCs.teks)).join() === "X1" && !csvCs.teks.includes("CS B Contoh"),
    Object.keys(barisUji(csvCs.teks)).join(),
  );
  check("cs A (390): tanpa geser horizontal", await tanpaGeser(c.page));
  await c.page.screenshot({ path: `${OUT}/t5-cs-a-hp.png`, fullPage: true });
  check("cs A: tanpa galat konsol", c.errors.length === 0, c.errors.join(" | "));
  await c.ctx.close();

  // =========================================================== Koordinator vendor (desktop dan HP)
  const vClient = createClient(URL_, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, opts);
  await must(
    "login vendor (RPC)",
    vClient.auth.signInWithPassword({ email: akun.vendor, password: process.env.SEED_PASSWORD }),
  );
  const rpcVendor = await must(
    "laporan_pod vendor",
    vClient.rpc("laporan_pod", { _dari: DARI, _sampai: SAMPAI }),
  );
  for (const [label, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["hp", { width: 390, height: 844 }],
  ]) {
    const v = await masuk(akun.vendor, viewport);
    await v.page.goto(`${BASE}/laporan`);
    await v.page.locator('[data-metrik="pod_24j"]').waitFor({ timeout: 30000 });
    check(
      `vendor (${label}): tanpa saringan CS dan vendor, keterangan 'Resi vendor Anda'`,
      (await v.page.locator("#laporan-cs").count()) === 0 &&
        (await v.page.locator("#laporan-vendor").count()) === 0 &&
        (await v.page.getByText("Resi vendor Anda", { exact: false }).count()) >= 1,
    );
    await aturPeriode(v.page);
    const nV = await tungguRingkasan(v.page);
    check(
      `vendor (${label}): jumlah resi sama dengan RPC laporan_pod vendor`,
      nV >= 1 && nV === rpcVendor.jumlah_resi,
      JSON.stringify({ nV, rpc: rpcVendor.jumlah_resi }),
    );
    const csvV = await unduh(v.page, `vendor-${label}`);
    check(
      `CSV vendor (${label}): hanya resi uji vendornya (X4), kolom CS kosong, tanpa nama CS`,
      Object.keys(barisUji(csvV.teks)).join() === "X4" &&
        barisUji(csvV.teks).X4[2] === "" &&
        !/CS [AB] Contoh/.test(csvV.teks) &&
        csvV.teks.includes("Saringan vendor,Vendor saya"),
      Object.keys(barisUji(csvV.teks)).join(),
    );
    const antreanV = await v.page.locator("[data-antrean-cs]").allInnerTexts();
    check(
      `vendor (${label}): antrean satu baris 'Semua CS' tanpa nama CS`,
      antreanV.length === 1 &&
        antreanV[0].includes("Semua CS") &&
        !/CS [AB] Contoh/.test(antreanV[0]),
      JSON.stringify(antreanV),
    );
    check(`vendor (${label}): tanpa geser horizontal`, await tanpaGeser(v.page));
    await v.page.screenshot({ path: `${OUT}/t5-vendor-${label}.png`, fullPage: true });
    check(`vendor (${label}): tanpa galat konsol`, v.errors.length === 0, v.errors.join(" | "));
    await v.ctx.close();
  }
  await vClient.auth.signOut();

  // =========================================================== Halaman sopir: tanpa akses DB/storage
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID" });
  const pp = await pctx.newPage();
  const permintaan = [];
  pp.on("request", (r) => {
    if (r.url().startsWith(URL_)) permintaan.push(new URL(r.url()).pathname);
  });
  await pp.goto(`${BASE}/p/AAAAAAAAAAAAAAAAAAAAAA.1.AAAAAAAAAAAAAAAAAAAAAA`);
  await pp.getByRole("heading", { name: "Tautan tidak berlaku" }).waitFor({ timeout: 30000 });
  check(
    "halaman sopir hanya memanggil Edge Function sopir (tanpa /rest, /storage, /auth)",
    permintaan.length > 0 &&
      permintaan.every((p) => p === "/functions/v1/sopir") &&
      !permintaan.some((p) => /\/(rest|storage|auth)\/v1/.test(p)),
    JSON.stringify(permintaan),
  );
  await pctx.close();
} catch (e) {
  let isi = "";
  if (aktif && !aktif.isClosed()) {
    await aktif.screenshot({ path: `${OUT}/t5-galat.png`, fullPage: true }).catch(() => {});
    isi = (
      await aktif
        .locator("main")
        .innerText()
        .catch(() => "")
    ).slice(0, 400);
  }
  check("skrip berjalan tanpa galat", false, `${e instanceof Error ? e.stack : e} | ${isi}`);
} finally {
  await browser.close();
  const galat = [];
  const r = await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  if (r.error) galat.push(`resi: ${r.error.message}`);
  if (sopirId) {
    const d = await service.from("drivers").delete().eq("id", sopirId);
    if (d.error) galat.push(`sopir: ${d.error.message}`);
  }
  for (const id of [vendorId, vendorKosongId].filter(Boolean)) {
    const v = await service.from("vendors").delete().eq("id", id);
    if (v.error) galat.push(`vendor: ${v.error.message}`);
  }
  if (!r.error) await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
  // rate_limits pod_staf akun contoh: baris baru dihapus, jumlah yang berubah dikembalikan, lalu
  // diperiksa ulang (setiap baris yang tersisa harus sama persis dengan potret awal).
  let limitSelisih = null;
  try {
    const limitAkhir = await snapshotLimit();
    for (const [k, row] of limitAkhir) {
      const awal = limitAwal.get(k);
      let hasil = null;
      if (!awal)
        hasil = await service
          .from("rate_limits")
          .delete()
          .eq("kunci", row.kunci)
          .eq("jendela", row.jendela);
      else if (awal.jumlah !== row.jumlah)
        hasil = await service
          .from("rate_limits")
          .update({ jumlah: awal.jumlah })
          .eq("kunci", row.kunci)
          .eq("jendela", row.jendela);
      if (hasil?.error) galat.push(`rate_limits ${k}: ${hasil.error.message}`);
    }
    const limitCek = await snapshotLimit();
    limitSelisih = [...limitCek]
      .filter(([k, row]) => limitAwal.get(k)?.jumlah !== row.jumlah)
      .map(([k]) => k);
  } catch (e) {
    galat.push(e instanceof Error ? e.message : String(e));
  }
  const { count: resiSisa } = await service
    .from("shipments")
    .select("id", { count: "exact", head: true })
    .like("no_resi", `${PREFIX}%`);
  const { count: vendorSisa } = await service
    .from("vendors")
    .select("id", { count: "exact", head: true })
    .like("nama", `Vendor Uji T5UI ${STAMP}%`);
  const { count: kecualiSisa } = await service
    .from("penjadwal_kecuali_uji")
    .select("awalan", { count: "exact", head: true })
    .eq("awalan", PREFIX);
  check(
    "pemulihan: resi, sopir, vendor uji, pengecualian cron, rate_limits",
    galat.length === 0 &&
      resiSisa === 0 &&
      vendorSisa === 0 &&
      kecualiSisa === 0 &&
      Array.isArray(limitSelisih) &&
      limitSelisih.length === 0,
    JSON.stringify({ galat, resiSisa, vendorSisa, kecualiSisa, limitSelisih }),
  );
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} lulus`);
process.exit(failed ? 1 : 0);
