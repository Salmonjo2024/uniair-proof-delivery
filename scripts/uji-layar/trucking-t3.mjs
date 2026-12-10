// Uji layar Tahap 3 Task 3 (headless): halaman Trucking & POD, panel detail, tampilan vendor.
// Membuat resi uji sementara (RS-CONTOH-UJI-T3UI-*), POD lewat Edge Function `sopir`, lalu
// menghapusnya (resi dulu, baru storage). Env dibaca saat jalan; tidak ada rahasia di file ini.
// Jalankan: APP_DIR=. PW_CORE=<playwright-core> PW_EXE=<chrome-headless-shell> OUT_DIR=<folder> node scripts/uji-layar/trucking-t3.mjs
import { createRequire } from "node:module";
import { pastikanDbUji } from "../penjaga-db.mjs";
const require = createRequire(process.env.APP_DIR + "/package.json");
const { chromium } = require(process.env.PW_CORE);
const { createClient } = require("@supabase/supabase-js");

const BASE = "http://localhost:8081";
const OUT = process.env.OUT_DIR;
const URL_ = process.env.VITE_SUPABASE_URL;
const ANON = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const FN = `${URL_}/functions/v1`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
// Basis data bersama: berhenti bila sudah ada resi bukan contoh (kecuali UJI_DB_BERSAMA=izinkan).
await pastikanDbUji(service);
const PREFIX = `RS-CONTOH-UJI-T3UI-${Date.now()}-`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const jamLalu = (j) => new Date(Date.now() - j * 3600_000).toISOString();
const ids = {};
const fotoMuat = (page) =>
  page.waitForFunction(
    () => {
      const i = document.querySelector('img[alt^="Foto POD"]');
      return !!i && i.complete && i.naturalWidth > 0;
    },
    null,
    { timeout: 30000 },
  );

async function login(email) {
  const c = createClient(URL_, ANON, opts);
  const { data, error } = await c.auth.signInWithPassword({
    email,
    password: process.env.SEED_PASSWORD,
  });
  if (error) throw error;
  return { client: c, jwt: data.session.access_token };
}
async function sopir(aksi, body) {
  const r = await fetch(`${FN}/sopir?aksi=${aksi}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: ANON },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
async function unggah(sesi, kiriman, halaman, bytes) {
  const r = await fetch(`${FN}/sopir?aksi=unggah`, {
    method: "POST",
    headers: {
      "Content-Type": "image/jpeg",
      apikey: ANON,
      "x-sesi": sesi,
      "x-kiriman": kiriman,
      "x-halaman": String(halaman),
    },
    body: bytes,
  });
  return r.status;
}

// Batas OTP per IP (60/jam) dipakai bersama seluruh uji. Skrip ini tidak menghapus baris milik
// orang lain: ia memotret baris otp_ip:% sebelum jalan dan, di akhir, mengembalikan hanya baris
// yang berubah karena panggilan kirim_otp miliknya sendiri.
const snapshotOtp = async () =>
  new Map(
    (
      (await service.from("rate_limits").select("kunci,jendela,jumlah").like("kunci", "otp_ip:%"))
        .data ?? []
    ).map((r) => [`${r.kunci}|${r.jendela}`, r]),
  );
const otpSebelum = await snapshotOtp();

const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXE });
try {
  // Penjadwal cron sungguhan (tiap 5 menit) tidak menyentuh resi uji ini selama skrip berjalan.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  const { data: cs } = await service
    .from("profiles")
    .select("id")
    .eq("email", "cs.a.contoh@example.com")
    .single();
  const { data: drivers } = await service
    .from("drivers")
    .select("id,hp")
    .in("hp", ["+628000000001", "+628000000003"]);
  const drvUniair = drivers.find((d) => d.hp === "+628000000001").id;
  const drvVendor = drivers.find((d) => d.hp === "+628000000003").id;
  const { data: vend } = await service
    .from("drivers")
    .select("vendor_id")
    .eq("id", drvVendor)
    .single();
  const admin = await login("admin.contoh@example.com");
  const csA = await login("cs.a.contoh@example.com");

  // Foto dokumen uji (JPEG nyata) dari halaman HTML.
  const gen = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await gen.setContent(`<body style="margin:40px;font:28px/1.6 serif;background:#fff">
    <h1>SURAT JALAN / POD</h1><p>Penerima: Siti Penerima</p>${"<p>Barang diterima dalam keadaan baik, jumlah koli sesuai.</p>".repeat(9)}
    <div style="border:4px solid #c00;border-radius:50%;width:220px;height:220px;color:#c00;display:grid;place-items:center">CAP PT UJI</div></body>`);
  const jpeg1 = await gen.screenshot({ type: "jpeg", quality: 85 });
  const jpeg2 = await gen.screenshot({
    type: "jpeg",
    quality: 85,
    clip: { x: 0, y: 400, width: 900, height: 700 },
  });
  await gen.close();

  async function resi(key, extra) {
    const { data, error } = await service
      .from("shipments")
      .insert({
        no_resi: PREFIX + key,
        customer: "PT Uji Layar Trucking",
        alamat: "Jl. Pelabuhan 9, Jakarta",
        jumlah_koli: 4,
        driver_id: drvUniair,
        cs_id: cs.id,
        is_sample: true,
        ...extra,
      })
      .select("id")
      .single();
    if (error) throw error;
    ids[key] = data.id;
    return data.id;
  }
  const sesi = {};
  async function kirim(key, { halaman = 1, cap = true, lokasi = null, catatan = null } = {}) {
    const id = ids[key];
    if (!sesi[key]) {
      const tr = await fetch(`${FN}/tautan-sopir`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: ANON,
          Authorization: `Bearer ${admin.jwt}`,
          Origin: BASE,
        },
        body: JSON.stringify({ shipment_id: id }),
      });
      const token = String((await tr.json()).url).split("/p/")[1];
      const ko = await sopir("kirim_otp", { token });
      if (ko.status !== 200)
        throw new Error("kirim_otp " + ko.status + " " + JSON.stringify(ko.body));
      const { data: m } = await service
        .from("messages_outbox")
        .select("isi")
        .eq("shipment_id", id)
        .eq("templat", "otp")
        .order("created_at", { ascending: false })
        .limit(1)
        .single();
      const r = await sopir("cek_otp", { token, kode: /: (\d{6})\./.exec(m.isi)[1] });
      sesi[key] = r.body.sesi;
    }
    const kiriman = crypto.randomUUID();
    const hal = [];
    for (let i = 1; i <= halaman; i++) {
      if ((await unggah(sesi[key], kiriman, i, i === 1 ? jpeg1 : jpeg2)) !== 200)
        throw new Error("unggah gagal");
      hal.push({
        halaman: i,
        sumber: i === 1 ? "kamera" : "galeri",
        peringatan: i === 2 ? ["buram"] : [],
      });
    }
    const r = await sopir("kirim", {
      sesi: sesi[key],
      kiriman,
      nama_penerima: "Siti Penerima",
      cap_ok: cap,
      cap_tidak_tersedia: !cap,
      ...(cap ? {} : { alasan_tanpa_cap: "Cap dibawa kantor pusat customer" }),
      ...(catatan ? { catatan } : {}),
      ...(lokasi ? { lokasi } : {}),
      halaman: hal,
    });
    if (r.status !== 200) throw new Error("kirim gagal " + JSON.stringify(r.body));
    const { data } = await service
      .from("pods")
      .select("id")
      .eq("shipment_id", id)
      .eq("versi", r.body.versi)
      .single();
    return data.id;
  }

  // A: belum diunggah > 24 jam (urgensi tertinggi)
  await resi("A", { arrival_at: jamLalu(30) });
  // B: menunggu verifikasi, 2 halaman, lokasi + catatan, sopir vendor
  await resi("B", { arrival_at: jamLalu(5), driver_id: drvVendor, vendor_id: vend.vendor_id });
  await kirim("B", {
    halaman: 2,
    lokasi: { lat: -6.10456, lng: 106.88012, akurasi: 18 },
    catatan: "Diterima satpam, penerima sedang keluar",
  });
  // C: v1 tanpa cap -> pengecualian diajukan -> tolak (pengecualian ditutup sistem) -> v2 menunggu
  await resi("C", { arrival_at: jamLalu(60) });
  const c1 = await kirim("C", { cap: false });
  const bukti = `${ids.C}/pengecualian/${crypto.randomUUID()}.jpg`;
  const up = await service.storage
    .from("pod-photos")
    .upload(bukti, jpeg2, { contentType: "image/jpeg" });
  if (up.error) throw up.error;
  const aj = await csA.client.rpc("ajukan_pengecualian_cap", {
    _pod_id: c1,
    _alasan: "Customer tidak punya cap, ada surat pengganti",
    _bukti_path: bukti,
  });
  if (aj.error) throw aj.error;
  const tl = await csA.client.rpc("tolak_pod", {
    _pod_id: c1,
    _alasan: "tanpa_cap",
    _catatan: "Mohon foto ulang dengan cap",
  });
  if (tl.error) throw tl.error;
  await kirim("C", { halaman: 1 });
  // D: ditolak menunggu unggah ulang
  await resi("D", { arrival_at: jamLalu(10) });
  const d1 = await kirim("D");
  const t2 = await csA.client.rpc("tolak_pod", { _pod_id: d1, _alasan: "buram", _catatan: null });
  if (t2.error) throw t2.error;
  // E: diterima hari ini, kertas asli lewat batas (tiba 12 hari lalu)
  await resi("E", { arrival_at: jamLalu(2) });
  const e1 = await kirim("E");
  const te = await csA.client.rpc("terima_pod", {
    _pod_id: e1,
    _checklist: {
      resi_cocok: true,
      ttd_nama: true,
      cap: true,
      koli_catatan: true,
      halaman_terbaca: true,
    },
  });
  if (te.error) throw te.error;
  await service
    .from("shipments")
    .update({ arrival_at: jamLalu(24 * 12) })
    .eq("id", ids.E);
  // F: belum tiba
  await resi("F", { arrival_at: null });
  console.log("data uji dibuat");

  async function masuk(context, email) {
    const page = await context.newPage();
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

  // ---- Desktop: CS A
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
  const { page, errors } = await masuk(ctx, "cs.a.contoh@example.com");
  await page.getByRole("link", { name: "Trucking & POD" }).first().waitFor();
  check(
    "nav memuat Trucking & POD untuk cs",
    (await page.getByRole("link", { name: "Trucking & POD" }).count()) >= 1,
  );
  await page.getByRole("link", { name: "Trucking & POD" }).first().click();
  await page.waitForURL(/\/trucking/);
  await page.getByText(/resi dalam antrean/).waitFor({ timeout: 30000 });
  await page.locator(`[data-resi="${PREFIX}A"]`).waitFor({ timeout: 30000 });
  const urutan = await page
    .locator("tbody tr[data-resi]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-resi")));
  const mine = urutan.filter((r) => r.startsWith(PREFIX)).map((r) => r.slice(-1));
  // A=500, B/C=400 (C tiba lebih lama dulu), D=200, E=300(asli lewat) -> A,C,B,E,D lalu F
  check("urutan antrean menurut urgensi", mine.join("") === "ACBEDF", mine.join(""));
  await page.screenshot({ path: `${OUT}/t3-desktop-antrean.png` });

  await page.locator('[data-ringkasan="menunggu"]').click();
  const menunggu = await page
    .locator("tbody tr[data-resi]")
    .evaluateAll((els) =>
      els.map((e) => e.getAttribute("data-resi")).filter((r) => r.startsWith("RS-CONTOH-UJI-T3UI")),
    );
  check(
    "klik kartu menunggu verifikasi menyaring antrean",
    menunggu.length === 2,
    menunggu.join(","),
  );
  await page.locator('[data-ringkasan="menunggu"]').click();

  await page
    .locator(`[data-resi="${PREFIX}C"]`)
    .getByRole("button", { name: /Buka detail/ })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("img", { name: /Foto POD halaman 1/ })
    .waitFor({ timeout: 30000 });
  check("URL memuat id resi terpilih", /resi=/.test(page.url()));
  await page.getByRole("button", { name: /Versi 1/ }).click();
  await page.getByText("Ditutup sistem").first().waitFor();
  await fotoMuat(page);
  await page.screenshot({ path: `${OUT}/t3-desktop-panel-versi1.png` });
  check(
    "panel versi 1 menampilkan keputusan tolak dan pengecualian Ditutup sistem",
    (await page.getByText("Ditutup sistem").count()) >= 1 &&
      (await page.getByText("Alasan: Tanpa cap").count()) === 1,
  );
  await page.getByRole("button", { name: /Lihat bukti pengganti/ }).click();
  await page.getByRole("img", { name: "Bukti pengganti cap" }).waitFor({ timeout: 20000 });
  await page.getByRole("button", { name: /Versi 2/ }).click();

  // zoom / putar di panel B
  await page.keyboard.press("Escape");
  await page
    .locator(`[data-resi="${PREFIX}B"]`)
    .getByRole("button", { name: /Buka detail/ })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("img", { name: /Foto POD halaman 1/ })
    .waitFor({ timeout: 30000 });
  const imgW = async () =>
    (await page.getByRole("img", { name: /Foto POD halaman/ }).boundingBox()).width;
  const w0 = await imgW();
  await page.getByRole("button", { name: "Perbesar" }).click();
  const w1 = await imgW();
  check(
    "tombol Perbesar menambah lebar foto",
    w1 > w0 * 1.3,
    `${Math.round(w0)} -> ${Math.round(w1)}`,
  );
  await page.getByRole("button", { name: "Perkecil" }).click();
  const box0 = await page.getByRole("img", { name: /Foto POD halaman/ }).boundingBox();
  await page.getByRole("button", { name: "Putar 90 derajat" }).click();
  const box1 = await page.getByRole("img", { name: /Foto POD halaman/ }).boundingBox();
  check(
    "tombol putar menukar lebar dan tinggi",
    Math.abs(box1.width - box0.height) < 3 && Math.abs(box1.height - box0.width) < 3,
    `${Math.round(box0.width)}x${Math.round(box0.height)} -> ${Math.round(box1.width)}x${Math.round(box1.height)}`,
  );
  await page.getByRole("button", { name: "Putar 90 derajat" }).click();
  await page.getByRole("button", { name: "Halaman 2" }).click();
  await page.getByRole("img", { name: "Foto POD halaman 2" }).waitFor();
  await page.getByRole("button", { name: "Halaman 1" }).click();
  await page.getByRole("img", { name: "Foto POD halaman 1" }).waitFor();
  const vp = page.getByTestId("viewport-foto");
  await vp.hover();
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(300);
  check(
    "roda mouse memperbesar",
    (await imgW()) > w0 * 1.3,
    `${Math.round(w0)} -> ${Math.round(await imgW())}`,
  );
  await page.getByRole("button", { name: "Setel ulang" }).click();
  await fotoMuat(page);
  await page.screenshot({ path: `${OUT}/t3-desktop-panel.png` });
  check(
    "lokasi dan catatan sopir tampil",
    (await page.getByText(/-6\.10456, 106\.88012/).count()) === 1 &&
      (await page.getByText(/Diterima satpam/).count()) === 1,
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("tutup panel menghapus resi dari URL", !/resi=/.test(page.url()));

  // CS A hanya melihat resi sendiri; data contoh lain milik cs B tidak muncul
  const jumlahBaris = await page.locator("tbody tr[data-resi]").count();
  check("antrean memuat resi uji dan data contoh milik cs", jumlahBaris >= 6, String(jumlahBaris));
  check("tanpa galat konsol (desktop cs)", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();

  // ---- Mobile: CS A
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: "id-ID",
  });
  const m = await masuk(mctx, "cs.a.contoh@example.com");
  await m.page.goto(`${BASE}/trucking`);
  await m.page.locator(`li[data-resi="${PREFIX}A"]`).waitFor({ timeout: 30000 });
  await m.page.screenshot({ path: `${OUT}/t3-mobile-antrean.png` });
  await m.page
    .locator(`li[data-resi="${PREFIX}B"]`)
    .getByRole("button", { name: "Buka detail" })
    .click();
  await m.page
    .getByRole("dialog")
    .getByRole("img", { name: /Foto POD halaman 1/ })
    .waitFor({ timeout: 30000 });
  await fotoMuat(m.page);
  await m.page.screenshot({ path: `${OUT}/t3-mobile-panel.png` });
  await m.page.getByRole("dialog").evaluate((el) => el.scrollBy(0, 4000));
  const overflowX = await m.page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  check("mobile tanpa gulir horizontal", !overflowX);
  check("tanpa galat konsol (mobile cs)", m.errors.length === 0, m.errors.slice(0, 3).join(" | "));
  await mctx.close();

  // ---- Vendor: hanya status, tanpa foto dan tanpa panggilan foto
  const vctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "id-ID",
  });
  const v = await masuk(vctx, "vendor.contoh@example.com");
  const panggilFoto = [];
  v.page.on("request", (r) => /pod-staf/.test(r.url()) && panggilFoto.push(r.url()));
  await v.page.goto(`${BASE}/trucking`);
  await v.page.locator(`[data-resi="${PREFIX}B"]`).waitFor({ timeout: 30000 });
  check(
    "vendor hanya melihat resi vendornya",
    (await v.page.locator(`[data-resi="${PREFIX}A"]`).count()) === 0,
  );
  check(
    "kartu diterima hari ini disembunyikan untuk vendor",
    (await v.page.locator('[data-ringkasan="hari_ini"]').count()) === 0,
  );
  await v.page
    .locator(`[data-resi="${PREFIX}B"]`)
    .getByRole("button", { name: /Buka detail/ })
    .click();
  await v.page.getByText(/Koordinator vendor hanya melihat status/).waitFor();
  await v.page.waitForTimeout(800);
  check("vendor tidak memanggil pod-staf", panggilFoto.length === 0, panggilFoto.join(","));
  check(
    "vendor tidak melihat foto",
    (await v.page.getByRole("img", { name: /Foto POD/ }).count()) === 0,
  );
  await v.page.screenshot({ path: `${OUT}/t3-desktop-vendor.png` });
  check("tanpa galat konsol (vendor)", v.errors.length === 0, v.errors.slice(0, 3).join(" | "));
  await vctx.close();
} finally {
  await browser.close();
  // Hapus resi dulu (cascade ke pods/pod_files), baru objek storage: trigger melarang menghapus foto tercatat.
  const { data: list } = await service.from("shipments").select("id").like("no_resi", `${PREFIX}%`);
  const sids = (list ?? []).map((s) => s.id);
  if (sids.length) {
    await service.from("messages_outbox").delete().in("shipment_id", sids);
    await service.from("shipments").delete().in("id", sids);
  }
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
  async function hapus(prefix) {
    const { data } = await service.storage.from("pod-photos").list(prefix, { limit: 100 });
    for (const it of data ?? []) {
      const p = `${prefix}/${it.name}`;
      if (it.id === null) await hapus(p);
      else await service.storage.from("pod-photos").remove([p]);
    }
  }
  for (const id of sids) await hapus(id);
  const { count } = await service
    .from("shipments")
    .select("id", { count: "exact", head: true })
    .like("no_resi", `${PREFIX}%`);
  // Kembalikan hitungan rate limit OTP ke kondisi sebelum skrip (hanya baris yang berubah).
  const otpSesudah = await snapshotOtp();
  for (const [k, r] of otpSesudah) {
    const awal = otpSebelum.get(k);
    if (!awal)
      await service.from("rate_limits").delete().eq("kunci", r.kunci).eq("jendela", r.jendela);
    else if (awal.jumlah !== r.jumlah)
      await service
        .from("rate_limits")
        .update({ jumlah: awal.jumlah })
        .eq("kunci", r.kunci)
        .eq("jendela", r.jendela);
  }
  console.log(`pembersihan: ${count} resi uji tersisa`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} lulus`);
process.exit(failed ? 1 : 0);
