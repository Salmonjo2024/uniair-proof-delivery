// Uji layar Tahap 4 (headless): Pengaturan, Hari libur, Templat pesan, Tugas, Kotak keluar simulasi,
// dan pita mode simulasi. Basis data dipakai bersama data sungguhan, jadi skrip ini:
// - tidak pernah mengubah mode_pesan / penyedia_siap (dialog mode hanya dibuka lalu dibatalkan);
// - memotret setting, templat, dan hari libur yang diubahnya, lalu mengembalikannya (juga di finally);
// - membuat resi uji RS-CONTOH-UJI-T4UI-<waktu>-*, is_sample, terdaftar di penjadwal_kecuali_uji
//   agar cron sungguhan tidak menyentuhnya, lalu menghapusnya;
// - menjalankan penjadwal_tick lewat service role hanya untuk resi uji itu (_hanya);
// - memotret baris rate_limits milik akun contoh yang dipakai dan mengembalikan yang berubah.
// Env dibaca saat jalan; tidak ada rahasia di file ini.
// Jalankan: APP_DIR=$PWD PW_CORE=<playwright-core> PW_EXE=<chrome-headless-shell> OUT_DIR=<folder> node scripts/uji-layar/tahap4.mjs
import { createRequire } from "node:module";
import { pastikanDbUji } from "../penjaga-db.mjs";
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
const PREFIX = `RS-CONTOH-UJI-T4UI-${Date.now()}-`;
const BANNER = "Mode simulasi: pesan tidak dikirim ke sopir sungguhan.";
const SETTING = "remind_upload_hours";
const TEMPLAT = "ingat_asli";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const jamLalu = (j) => new Date(Date.now() - j * 3600_000).toISOString();

async function bacaSetting(key) {
  const { data, error } = await service
    .from("settings")
    .select("key,value,updated_at,updated_by")
    .eq("key", key)
    .single();
  if (error) throw error;
  return data;
}
async function bacaTemplat(kode) {
  const { data, error } = await service
    .from("message_templates")
    .select("kode,isi,updated_at,updated_by")
    .eq("kode", kode)
    .single();
  if (error) throw error;
  return data;
}
async function profilId(email) {
  const { data, error } = await service.from("profiles").select("id").eq("email", email).single();
  if (error) throw error;
  return data.id;
}

// ---- Potret keadaan awal (dikembalikan di finally)
const globalAwal = Object.fromEntries(
  (
    (
      await service
        .from("settings")
        .select("key,value")
        .in("key", ["mode_pesan", "penyedia_siap", "pesan_langsung_sejak"])
    ).data ?? []
  ).map((r) => [r.key, JSON.stringify(r.value)]),
);
const settingAwal = await bacaSetting(SETTING);
const billingAwal = await bacaSetting("billing_requires_original");
const templatAwal = await bacaTemplat(TEMPLAT);
const nilaiAwal = Number(settingAwal.value);
const nilaiUji = nilaiAwal < 720 ? nilaiAwal + 1 : nilaiAwal - 1; // lebih lama = lebih sedikit pengingat
// Tanggal libur uji: jauh di depan, tidak ada di daftar, hari kerja.
let LIBUR = null;
for (let d = new Date(Date.UTC(2031, 0, 2)); !LIBUR; d.setUTCDate(d.getUTCDate() + 1)) {
  const t = d.toISOString().slice(0, 10);
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
  const { count } = await service
    .from("holidays")
    .select("tanggal", { count: "exact", head: true })
    .eq("tanggal", t);
  if (count === 0) LIBUR = t;
}
// LIBUR terbukti tidak ada sebelum skrip, jadi finally selalu menghapusnya (juga bila tambah
// berhasil di server tetapi layar gagal menunggu).

const ids = {};
const akun = {
  admin: "admin.contoh@example.com",
  spv: "supervisor.contoh@example.com",
  cs: "cs.a.contoh@example.com",
  vendor: "vendor.contoh@example.com",
};
const uid = {};
for (const [k, e] of Object.entries(akun)) uid[k] = await profilId(e);
const kunciLimit = Object.values(uid).map((id) => `pod_staf:${id}`);
const snapshotLimit = async () =>
  new Map(
    (
      (await service.from("rate_limits").select("kunci,jendela,jumlah").in("kunci", kunciLimit))
        .data ?? []
    ).map((r) => [`${r.kunci}|${r.jendela}`, r]),
  );
const limitAwal = await snapshotLimit();

const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXE });

async function masuk(ctx, email) {
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${BASE}/masuk`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Kata sandi").fill(process.env.SEED_PASSWORD);
  await page.getByRole("button", { name: "Masuk" }).click();
  await page.waitForURL(/\/resi/, { timeout: 60000 });
  return { page, errors };
}
const tanpaGeser = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Pita simulasi tampil, di bawah menu (tidak menutupinya), dan judul halaman di bawah pita. */
async function cekBanner(page, label) {
  const banner = page.locator('[data-banner="simulasi"]');
  await banner.waitFor({ timeout: 30000 });
  const teks = (await banner.textContent())?.trim();
  const b = await banner.boundingBox();
  const nav = await page
    .locator('header nav[aria-label="Menu utama"]:visible')
    .first()
    .boundingBox();
  const h1 = await page.locator("main h1").first().boundingBox();
  check(
    `pita simulasi tampil dan terbaca (${label})`,
    teks === BANNER &&
      !!b &&
      !!nav &&
      b.y >= nav.y + nav.height - 1 &&
      !!h1 &&
      h1.y >= b.y + b.height,
    JSON.stringify({ teks, b, nav, h1 }),
  );
}

try {
  // ---- Data uji: resi contoh sudah tiba 26 jam lalu, POD belum diterima, milik CS A.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  const { data: s, error: sErr } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + "A",
      customer: "PT Uji Layar Tugas",
      alamat: "Jl. Uji Tugas 4, Jakarta",
      jumlah_koli: 2,
      cs_id: uid.cs,
      is_sample: true,
      arrival_at: jamLalu(26),
    })
    .select("id")
    .single();
  if (sErr) throw sErr;
  ids.A = s.id;
  const tick1 = await service.rpc("penjadwal_tick", { _hanya: [ids.A] });
  if (tick1.error) throw tick1.error;
  check(
    "penjadwal_tick (service role, _hanya) membuat 1 tugas cs_24j",
    tick1.data.tugas.cs_24j === 1,
    JSON.stringify(tick1.data.tugas),
  );
  const tick2 = await service.rpc("penjadwal_tick", { _hanya: [ids.A] });
  check(
    "putaran kedua tidak membuat tugas atau pesan baru",
    Object.values(tick2.data.tugas).every((n) => n === 0) &&
      Object.values(tick2.data.pesan).every((n) => n === 0),
    JSON.stringify(tick2.data),
  );
  console.log("data uji dibuat");

  // =========================================================== Admin (desktop)
  const actx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "id-ID",
  });
  const a = await masuk(actx, akun.admin);
  await cekBanner(a.page, "admin, Data Resi");
  for (const nama of ["Tugas", "Kotak keluar", "Pengaturan"]) {
    check(
      `nav admin memuat ${nama}`,
      (await a.page.getByRole("link", { name: new RegExp(`^${nama}`) }).count()) >= 1,
    );
  }
  await a.page.getByRole("link", { name: "Pengaturan" }).first().click();
  await a.page.waitForURL(/\/pengaturan/);
  await a.page.locator(`[data-setting="${SETTING}"] input`).waitFor({ timeout: 30000 });
  await cekBanner(a.page, "admin, Pengaturan");
  check(
    "judul Pengaturan memakai PageHeader putih",
    await a.page.locator("main h1.text-white", { hasText: "Pengaturan" }).isVisible(),
  );
  for (const k of [
    "link_valid_days",
    "wa_fallback_minutes",
    "remind_upload_hours",
    "cs_task_hours",
    "escalate_hours",
    "original_remind_workdays",
    "original_task_workdays",
    "billing_requires_original",
  ]) {
    check(`isian ${k} tampil`, (await a.page.locator(`[data-setting="${k}"]`).count()) === 1);
  }

  // Ubah satu setting lalu kembalikan.
  const baris = a.page.locator(`[data-setting="${SETTING}"]`);
  const input = baris.locator("input");
  check(`nilai awal ${SETTING} = ${nilaiAwal}`, (await input.inputValue()) === String(nilaiAwal));
  await input.fill("0");
  check("validasi rentang tampil di layar", await baris.getByRole("alert").isVisible());
  check(
    "Simpan mati saat isian tidak valid",
    await baris.getByRole("button", { name: "Simpan" }).isDisabled(),
  );
  await input.fill(String(nilaiUji));
  await baris.getByRole("button", { name: "Simpan" }).click();
  await a.page
    .getByText(/disimpan: /)
    .first()
    .waitFor({ timeout: 15000 });
  const s1 = await bacaSetting(SETTING);
  check(
    `admin mengubah ${SETTING} menjadi ${nilaiUji} (tersimpan di server)`,
    Number(s1.value) === nilaiUji && s1.updated_by === uid.admin,
  );
  await a.page.screenshot({ path: `${OUT}/t4-pengaturan-diubah.png`, fullPage: true });
  await input.fill(String(nilaiAwal));
  await baris.getByRole("button", { name: "Simpan" }).click();
  let s2 = await bacaSetting(SETTING);
  for (let i = 0; i < 30 && Number(s2.value) !== nilaiAwal; i++) {
    await a.page.waitForTimeout(500);
    s2 = await bacaSetting(SETTING);
  }
  check(`admin mengembalikan ${SETTING} ke ${nilaiAwal}`, Number(s2.value) === nilaiAwal);

  // Mode pesan: buka konfirmasi, periksa penjelasan, batalkan. Tidak pernah dikonfirmasi.
  await a.page.getByRole("button", { name: /Aktifkan mode langsung/ }).click();
  const dialog = a.page.getByRole("alertdialog");
  await dialog.waitFor();
  const isiDialog = await dialog.textContent();
  check(
    "konfirmasi mode langsung menjelaskan akibatnya",
    /nomor HP sopir/.test(isiDialog) && /belum dikonfigurasi/.test(isiDialog),
    isiDialog?.slice(0, 120),
  );
  check(
    "tombol konfirmasi mati selama penyedia belum siap",
    await dialog.getByRole("button", { name: "Ya, aktifkan" }).isDisabled(),
  );
  await a.page.waitForTimeout(400); // animasi dialog selesai
  await a.page.screenshot({ path: `${OUT}/t4-mode-konfirmasi.png` });
  await dialog.getByRole("button", { name: "Batal" }).click();
  await dialog.waitFor({ state: "detached" });
  const globalSesudahDialog = Object.fromEntries(
    (
      (
        await service
          .from("settings")
          .select("key,value")
          .in("key", ["mode_pesan", "penyedia_siap", "pesan_langsung_sejak"])
      ).data ?? []
    ).map((r) => [r.key, JSON.stringify(r.value)]),
  );
  check(
    "mode_pesan, penyedia_siap, pesan_langsung_sejak tidak berubah",
    JSON.stringify(globalSesudahDialog) === JSON.stringify(globalAwal),
    JSON.stringify(globalSesudahDialog),
  );
  check(
    "status mode saat ini = Simulasi",
    await a.page.getByText("Mode saat ini: Simulasi").isVisible(),
  );

  // Tagihan: sakelar membuka konfirmasi; Batal tidak mengubah apa pun.
  const sakelar = a.page.locator("#setel-billing");
  const awalCek = (await sakelar.getAttribute("aria-checked")) === "true";
  await sakelar.click();
  const dTagih = a.page.getByRole("alertdialog");
  await dTagih.waitFor();
  check(
    "sakelar tagihan meminta konfirmasi dengan penjelasan",
    /Siap kirim tagihan/.test(await dTagih.textContent()),
  );
  await dTagih.getByRole("button", { name: "Batal" }).click();
  await dTagih.waitFor({ state: "detached" });
  const billingSesudah = await bacaSetting("billing_requires_original");
  check(
    "Batal pada konfirmasi tagihan tidak mengubah setting",
    JSON.stringify(billingSesudah) === JSON.stringify(billingAwal) &&
      ((await sakelar.getAttribute("aria-checked")) === "true") === awalCek,
  );

  // Hari libur: tambah lalu hapus.
  await a.page.getByRole("tab", { name: "Hari libur" }).click();
  await a.page.waitForURL(/bagian=libur/);
  await a.page.getByLabel("Tanggal").fill(LIBUR);
  await a.page.getByLabel("Keterangan (opsional)").fill("Uji layar T4");
  await a.page.getByRole("button", { name: "Tambah" }).click();
  await a.page.locator(`[data-libur="${LIBUR}"]`).waitFor({ timeout: 15000 });
  const { data: l1 } = await service
    .from("holidays")
    .select("tanggal,keterangan")
    .eq("tanggal", LIBUR);
  check(
    `admin menambah hari libur ${LIBUR}`,
    l1?.length === 1 && l1[0].keterangan === "Uji layar T4",
  );
  const tanggalList = await a.page
    .locator("[data-libur]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-libur")));
  check(
    "daftar hari libur urut tanggal",
    tanggalList.join() === [...tanggalList].sort().join(),
    tanggalList.join(),
  );
  await a.page.screenshot({ path: `${OUT}/t4-hari-libur.png`, fullPage: true });
  await a.page
    .locator(`[data-libur="${LIBUR}"]`)
    .getByRole("button", { name: /Hapus hari libur/ })
    .click();
  await a.page.getByRole("alertdialog").getByRole("button", { name: "Hapus" }).click();
  await a.page.locator(`[data-libur="${LIBUR}"]`).waitFor({ state: "detached", timeout: 15000 });
  const { data: l2 } = await service.from("holidays").select("tanggal").eq("tanggal", LIBUR);
  check(`admin menghapus hari libur ${LIBUR}`, l2?.length === 0);

  // Kotak keluar simulasi.
  await a.page.getByRole("link", { name: "Kotak keluar" }).first().click();
  await a.page.waitForURL(/\/kotak-keluar/);
  await a.page.getByRole("heading", { name: "Kotak keluar simulasi" }).waitFor();
  await a.page.waitForFunction(() => !document.querySelector('[aria-label="Memuat"]'), null, {
    timeout: 30000,
  });
  const jumlahPesan = await a.page.locator("[data-pesan]").count();
  const { count: jumlahDb } = await service
    .from("messages_outbox")
    .select("id, shipments!messages_outbox_shipment_id_fkey!inner(is_sample)", {
      count: "exact",
      head: true,
    })
    .eq("saluran", "simulasi")
    .eq("shipments.is_sample", true);
  check(
    "kotak keluar menampilkan semua pesan simulasi resi contoh",
    jumlahPesan === Math.min(jumlahDb ?? -1, 500),
    `${jumlahPesan} vs ${jumlahDb}`,
  );
  if (jumlahPesan > 0) {
    const pertama = await a.page.locator("[data-pesan]").first().textContent();
    check(
      "baris pesan memuat isi, status, dan waktu",
      /\[SIMULASI\]/.test(pertama) &&
        /(Antre|Terkirim|Gagal)/.test(pertama) &&
        /Dibuat .*WIB/.test(pertama),
    );
  }
  await cekBanner(a.page, "admin, Kotak keluar");
  await a.page.screenshot({ path: `${OUT}/t4-kotak-keluar.png` });
  check(
    "tanpa galat konsol (admin desktop)",
    a.errors.length === 0,
    a.errors.slice(0, 3).join(" | "),
  );
  await actx.close();

  // =========================================================== Supervisor: templat
  const sctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "id-ID",
  });
  const sp = await masuk(sctx, akun.spv);
  await sp.page.getByRole("link", { name: "Pengaturan" }).first().waitFor({ timeout: 30000 });
  check(
    "nav supervisor memuat Pengaturan, tanpa Kotak keluar",
    (await sp.page.getByRole("link", { name: "Pengaturan" }).count()) >= 1 &&
      (await sp.page.getByRole("link", { name: "Kotak keluar" }).count()) === 0,
  );
  await sp.page.getByRole("link", { name: "Pengaturan" }).first().click();
  await sp.page.waitForURL(/\/pengaturan/);
  await sp.page
    .getByRole("heading", { name: "Templat pesan", level: 1 })
    .waitFor({ timeout: 30000 });
  check(
    "supervisor hanya melihat templat (tanpa batas waktu dan hari libur)",
    (await sp.page.locator("[data-setting]").count()) === 0 &&
      (await sp.page.getByRole("tab").count()) === 0,
  );
  await cekBanner(sp.page, "supervisor, Templat");
  const kartu = sp.page.locator(`[data-templat="${TEMPLAT}"]`);
  await kartu.waitFor({ timeout: 30000 });
  const area = kartu.locator("textarea");
  check("templat menampilkan isi tersimpan", (await area.inputValue()) === templatAwal.isi);
  check(
    "daftar placeholder tampil",
    (await kartu.getByRole("button", { name: /Sisipkan \{batas\}/ }).count()) === 1,
  );
  const pratinjau0 = await kartu.locator("[data-pratinjau]").textContent();
  check(
    "pratinjau memakai data contoh",
    pratinjau0.includes("RS-CONTOH-001") &&
      !pratinjau0.includes("{no_resi}") &&
      pratinjau0.startsWith("[SIMULASI] "),
    pratinjau0,
  );
  await area.fill(templatAwal.isi + " {kode}");
  check(
    "placeholder asing ditolak di layar",
    (await kartu.getByRole("alert").textContent())?.includes("{kode}") &&
      (await kartu.getByRole("button", { name: "Simpan" }).isDisabled()),
  );
  const tambahan = " Terima kasih.";
  await area.fill(templatAwal.isi + tambahan);
  check(
    "pratinjau mengikuti isian",
    (await kartu.locator("[data-pratinjau]").textContent()).endsWith("Terima kasih."),
  );
  await kartu.getByRole("button", { name: "Simpan" }).click();
  await sp.page
    .getByText(/Templat .* disimpan/)
    .first()
    .waitFor({ timeout: 15000 });
  const t1 = await bacaTemplat(TEMPLAT);
  check(
    "supervisor mengubah templat (tersimpan di server)",
    t1.isi === templatAwal.isi + tambahan && t1.updated_by === uid.spv,
  );
  await sp.page.screenshot({ path: `${OUT}/t4-templat.png`, fullPage: true });
  // Kartu dimuat ulang dengan isi baru; kembalikan isi lama lewat layar.
  await sp.page.waitForFunction(
    ([sel, v]) => document.querySelector(sel)?.value === v,
    [`[data-templat="${TEMPLAT}"] textarea`, templatAwal.isi + tambahan],
    { timeout: 15000 },
  );
  await kartu.locator("textarea").fill(templatAwal.isi);
  await kartu.getByRole("button", { name: "Simpan" }).click();
  let t2 = await bacaTemplat(TEMPLAT);
  for (let i = 0; i < 30 && t2.isi !== templatAwal.isi; i++) {
    await sp.page.waitForTimeout(500);
    t2 = await bacaTemplat(TEMPLAT);
  }
  check("supervisor mengembalikan templat", t2.isi === templatAwal.isi);
  check(
    "tanpa galat konsol (supervisor)",
    sp.errors.length === 0,
    sp.errors.slice(0, 3).join(" | "),
  );
  await sctx.close();

  // =========================================================== CS A: tugas cs_24j
  const cctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "id-ID",
  });
  const c = await masuk(cctx, akun.cs);
  await cekBanner(c.page, "cs, Data Resi");
  check(
    "nav cs tanpa Pengaturan dan Kotak keluar",
    (await c.page.getByRole("link", { name: "Pengaturan" }).count()) === 0 &&
      (await c.page.getByRole("link", { name: "Kotak keluar" }).count()) === 0,
  );
  const tautanTugas = c.page.getByRole("link", { name: /^Tugas/ }).first();
  await c.page.locator("[data-badge-tugas]").first().waitFor({ timeout: 30000 });
  // Himpunan yang sama dengan jumlahTugasSaya: ditugaskan ke cs A, atau ke perannya tanpa pengguna.
  const { data: peranCs } = await service.from("user_roles").select("role").eq("user_id", uid.cs);
  const { data: tugasTerbuka } = await service
    .from("tasks")
    .select("assigned_user,assigned_role")
    .eq("status", "terbuka");
  const tugasCsDb = (tugasTerbuka ?? []).filter((t) =>
    t.assigned_user
      ? t.assigned_user === uid.cs
      : !!t.assigned_role && (peranCs ?? []).some((r) => r.role === t.assigned_role),
  ).length;
  const badge = (await c.page.locator("[data-badge-tugas]").first().textContent())?.replace(
    /\D/g,
    "",
  );
  check(
    "badge nav = jumlah tugas terbuka untuk cs A",
    Number(badge) === tugasCsDb && tugasCsDb >= 1,
    `${badge} vs ${tugasCsDb}`,
  );
  await tautanTugas.click();
  await c.page.waitForURL(/\/tugas/);
  const barisTugas = c.page.locator('[data-tugas="cs_24j"]', { hasText: PREFIX + "A" });
  await barisTugas.waitFor({ timeout: 30000 });
  check("cs melihat tugas cs_24j dari resi uji", await barisTugas.isVisible());
  check(
    "tugas berlabel dan berstatus teks",
    /POD belum diterima/.test(await barisTugas.textContent()) &&
      /Terbuka/.test(await barisTugas.textContent()),
  );
  check("tugas untuk cs ditampilkan sebagai Saya", /Saya/.test(await barisTugas.textContent()));
  await cekBanner(c.page, "cs, Tugas");
  await c.page.screenshot({ path: `${OUT}/t4-tugas-cs.png` });
  await barisTugas.getByRole("link", { name: /Buka resi/ }).click();
  await c.page.waitForURL(
    (u) => u.pathname === "/trucking" && u.searchParams.get("resi") === ids.A,
    { timeout: 15000 },
  );
  await c.page.locator(`[role="dialog"] [data-resi="${PREFIX}A"]`).waitFor({ timeout: 30000 });
  check("tautan tugas membuka resi di Trucking & POD", true);
  await c.page.keyboard.press("Escape");
  await c.page.goto(`${BASE}/tugas?status=selesai`);
  await c.page.waitForFunction(() => !document.querySelector('[aria-label="Memuat"]'), null, {
    timeout: 30000,
  });
  check(
    "filter Selesai tidak memuat tugas terbuka resi uji",
    (await c.page.locator("[data-tugas]", { hasText: PREFIX + "A" }).count()) === 0,
  );
  await c.page.goto(`${BASE}/kotak-keluar`);
  await c.page.getByText("Halaman ini hanya untuk admin.").waitFor({ timeout: 15000 });
  check("cs membuka Kotak keluar: hanya untuk admin", true);
  check("tanpa galat konsol (cs desktop)", c.errors.length === 0, c.errors.slice(0, 3).join(" | "));
  await cctx.close();

  // =========================================================== Koordinator vendor
  const vctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "id-ID",
  });
  const v = await masuk(vctx, akun.vendor);
  await cekBanner(v.page, "vendor, Data Resi");
  await v.page
    .getByRole("link", { name: /^Tugas/ })
    .first()
    .click();
  await v.page.waitForURL(/\/tugas/);
  await v.page.locator("main h1", { hasText: "Tugas" }).waitFor();
  await cekBanner(v.page, "vendor, Tugas");
  check(
    "nav vendor tanpa Pengaturan dan Kotak keluar",
    (await v.page.getByRole("link", { name: "Pengaturan" }).count()) === 0 &&
      (await v.page.getByRole("link", { name: "Kotak keluar" }).count()) === 0,
  );
  check("tanpa galat konsol (vendor)", v.errors.length === 0, v.errors.slice(0, 3).join(" | "));
  await vctx.close();

  // =========================================================== Lebar 768, 1024, 1280
  // Menu, nama pengguna, dan tombol keluar tidak bertumpuk; tanpa geser ke samping; pita di bawah
  // menu yang tampil dan di atas judul.
  for (const email of [akun.admin, akun.spv, akun.cs, akun.vendor]) {
    const wctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: "id-ID",
    });
    const w = await masuk(wctx, email);
    for (const lebar of [768, 1024, 1280]) {
      await w.page.setViewportSize({ width: lebar, height: 800 });
      await w.page.goto(`${BASE}/tugas`);
      await w.page.locator("main h1").first().waitFor({ timeout: 30000 });
      await w.page
        .getByRole("link", { name: /^Tugas/ })
        .first()
        .waitFor();
      const label = `${email.split(".")[0]} ${lebar}px`;
      const tumpuk = await w.page.evaluate(() => {
        const row = document.querySelector("header > div");
        const kotak = [...row.children]
          .filter((c) => getComputedStyle(c).display !== "none")
          .map((c) => c.getBoundingClientRect());
        for (let i = 1; i < kotak.length; i++)
          if (kotak[i].left < kotak[i - 1].right - 1) return true;
        return row.scrollWidth > row.clientWidth;
      });
      check(`header ${label}: menu dan nama pengguna tidak bertumpuk`, !tumpuk);
      check(`${label}: tanpa geser ke samping`, await tanpaGeser(w.page));
      await cekBanner(w.page, label);
    }
    check(
      `tanpa galat konsol (lebar ${email.split(".")[0]})`,
      w.errors.length === 0,
      w.errors.slice(0, 3).join(" | "),
    );
    await wctx.close();
  }

  // =========================================================== Mobile 390x844
  for (const [email, halaman] of [
    [akun.cs, ["/tugas", "/trucking"]],
    [akun.admin, ["/pengaturan", "/pengaturan?bagian=libur", "/kotak-keluar", "/tugas"]],
    [akun.spv, ["/pengaturan"]],
    [akun.vendor, ["/tugas"]],
  ]) {
    const mctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "id-ID",
      isMobile: true,
      hasTouch: true,
    });
    const m = await masuk(mctx, email);
    for (const h of halaman) {
      await m.page.goto(BASE + h);
      await m.page.locator("main h1").first().waitFor({ timeout: 30000 });
      await m.page.waitForFunction(() => !document.querySelector('[aria-label="Memuat"]'), null, {
        timeout: 30000,
      });
      await cekBanner(m.page, `mobile ${email.split(".")[0]} ${h}`);
      check(`mobile ${email.split(".")[0]} ${h}: tanpa geser ke samping`, await tanpaGeser(m.page));
      await m.page.screenshot({
        path: `${OUT}/t4-m-${email.split(".")[0]}${h.replace(/[/?=]/g, "_")}.png`,
      });
    }
    check(
      `tanpa galat konsol (mobile ${email.split(".")[0]})`,
      m.errors.length === 0,
      m.errors.slice(0, 3).join(" | "),
    );
    await mctx.close();
  }
} catch (e) {
  check("skrip selesai tanpa pengecualian", false, e?.stack ?? String(e));
} finally {
  await browser.close();
  // Kembalikan setting dan templat persis (nilai, updated_at, updated_by) bila berubah.
  const sAkhir = await bacaSetting(SETTING);
  if (JSON.stringify(sAkhir) !== JSON.stringify(settingAwal)) {
    await service
      .from("settings")
      .update({
        value: settingAwal.value,
        updated_at: settingAwal.updated_at,
        updated_by: settingAwal.updated_by,
      })
      .eq("key", SETTING);
  }
  const bAkhir = await bacaSetting("billing_requires_original");
  if (JSON.stringify(bAkhir) !== JSON.stringify(billingAwal)) {
    await service
      .from("settings")
      .update({
        value: billingAwal.value,
        updated_at: billingAwal.updated_at,
        updated_by: billingAwal.updated_by,
      })
      .eq("key", "billing_requires_original");
  }
  const tAkhir = await bacaTemplat(TEMPLAT);
  if (JSON.stringify(tAkhir) !== JSON.stringify(templatAwal)) {
    await service
      .from("message_templates")
      .update({
        isi: templatAwal.isi,
        updated_at: templatAwal.updated_at,
        updated_by: templatAwal.updated_by,
      })
      .eq("kode", TEMPLAT);
  }
  await service.from("holidays").delete().eq("tanggal", LIBUR);
  // Resi uji: outbox dulu (FK set null), lalu resi (tugas ikut terhapus), lalu pengecualian cron.
  const { data: list } = await service.from("shipments").select("id").like("no_resi", `${PREFIX}%`);
  const sids = (list ?? []).map((x) => x.id);
  if (sids.length) {
    await service.from("messages_outbox").delete().in("shipment_id", sids);
    await service.from("shipments").delete().in("id", sids);
  }
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
  // rate_limits: hanya baris akun contoh yang dipakai skrip ini.
  const limitAkhir = await snapshotLimit();
  for (const [k, r] of limitAkhir) {
    const awal = limitAwal.get(k);
    if (!awal)
      await service.from("rate_limits").delete().eq("kunci", r.kunci).eq("jendela", r.jendela);
    else if (awal.jumlah !== r.jumlah)
      await service
        .from("rate_limits")
        .update({ jumlah: awal.jumlah })
        .eq("kunci", r.kunci)
        .eq("jendela", r.jendela);
  }
  // Bukti pemulihan.
  const sCek = await bacaSetting(SETTING);
  const bCek = await bacaSetting("billing_requires_original");
  const tCek = await bacaTemplat(TEMPLAT);
  const { count: liburSisa } = await service
    .from("holidays")
    .select("tanggal", { count: "exact", head: true })
    .eq("tanggal", LIBUR);
  const { count: resiSisa } = await service
    .from("shipments")
    .select("id", { count: "exact", head: true })
    .like("no_resi", `${PREFIX}%`);
  const { count: kecualiSisa } = await service
    .from("penjadwal_kecuali_uji")
    .select("awalan", { count: "exact", head: true })
    .eq("awalan", PREFIX);
  const globalAkhir = Object.fromEntries(
    (
      (
        await service
          .from("settings")
          .select("key,value")
          .in("key", ["mode_pesan", "penyedia_siap", "pesan_langsung_sejak"])
      ).data ?? []
    ).map((r) => [r.key, JSON.stringify(r.value)]),
  );
  check(
    "pemulihan: setting, tagihan, templat, hari libur, mode global, resi uji",
    JSON.stringify(sCek) === JSON.stringify(settingAwal) &&
      JSON.stringify(bCek) === JSON.stringify(billingAwal) &&
      JSON.stringify(tCek) === JSON.stringify(templatAwal) &&
      liburSisa === 0 &&
      resiSisa === 0 &&
      kecualiSisa === 0 &&
      JSON.stringify(globalAkhir) === JSON.stringify(globalAwal),
    JSON.stringify({ setting: sCek.value, liburSisa, resiSisa, kecualiSisa, globalAkhir }),
  );
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} lulus`);
process.exit(failed ? 1 : 0);
