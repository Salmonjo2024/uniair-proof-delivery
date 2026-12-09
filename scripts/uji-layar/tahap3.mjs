// Uji layar "Selesai bila" Tahap 3 (headless, desktop 1440x900): aksi verifikasi di panel
// "Trucking & POD". Membuat resi uji sementara (RS-CONTOH-UJI-T3AKSI-*) dengan POD lewat Edge
// Function `sopir` (seperti sopir sungguhan), lalu menghapusnya (resi dulu, baru storage).
// Env dibaca saat jalan; tidak ada rahasia di file ini.
// Jalankan: APP_DIR=. PW_CORE=<playwright-core> PW_EXE=<chrome-headless-shell> OUT_DIR=<folder> node scripts/uji-layar/tahap3.mjs
import { createRequire } from "node:module";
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
const PREFIX = `RS-CONTOH-UJI-T3AKSI-${Date.now()}-`;
const HP_TEMP = "+628000000095";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
};
const jamLalu = (j) => new Date(Date.now() - j * 3600_000).toISOString();
const ids = {};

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

// Batas OTP per IP dipakai bersama seluruh uji: potret sebelum, kembalikan hanya baris yang berubah.
const snapshotOtp = async () =>
  new Map(
    (
      (await service.from("rate_limits").select("kunci,jendela,jumlah").like("kunci", "otp_ip:%"))
        .data ?? []
    ).map((r) => [`${r.kunci}|${r.jendela}`, r]),
  );
const otpSebelum = await snapshotOtp();

const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXE });
let driverTempId = null;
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
    .select("id,hp,vendor_id")
    .in("hp", ["+628000000001", "+628000000003"]);
  const drvUniair = drivers.find((d) => d.hp === "+628000000001");
  const drvVendor = drivers.find((d) => d.hp === "+628000000003");
  const admin = await login("admin.contoh@example.com");
  const csA = await login("cs.a.contoh@example.com");
  const sup = await login("supervisor.contoh@example.com");

  // Sopir uji kedua untuk vendor yang sama: bahan pilihan "Ganti sopir" koordinator vendor.
  const drv = await service
    .from("drivers")
    .insert({ nama: "Sopir Uji T3 Aksi", hp: HP_TEMP, vendor_id: drvVendor.vendor_id, aktif: true })
    .select("id")
    .single();
  if (drv.error) throw drv.error;
  driverTempId = drv.data.id;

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
        customer: "PT Uji Layar Aksi",
        alamat: "Jl. Pelabuhan 9, Jakarta",
        jumlah_koli: 4,
        driver_id: drvUniair.id,
        cs_id: cs.id,
        arrival_at: jamLalu(5),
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
  async function kirim(key, { cap = true } = {}) {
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
    if ((await unggah(sesi[key], kiriman, 1, jpeg1)) !== 200) throw new Error("unggah gagal");
    const r = await sopir("kirim", {
      sesi: sesi[key],
      kiriman,
      nama_penerima: "Siti Penerima",
      cap_ok: cap,
      cap_tidak_tersedia: !cap,
      ...(cap ? {} : { alasan_tanpa_cap: "Cap dibawa kantor pusat customer" }),
      halaman: [{ halaman: 1, sumber: "kamera", peringatan: [] }],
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
  const dbResi = async (key) =>
    (
      await service
        .from("shipments")
        .select("photo_status,original_status,driver_id")
        .eq("id", ids[key])
        .single()
    ).data;
  const LENGKAP = {
    resi_cocok: true,
    ttd_nama: true,
    cap: true,
    koli_catatan: true,
    halaman_terbaca: true,
  };

  // X: POD tanpa cap (alur utama pengecualian). Y: pengecualian diajukan supervisor sendiri.
  // Z: tolak. V: resi vendor. W: belum diunggah (unggah atas nama sopir).
  await resi("X");
  const podX = await kirim("X", { cap: false });
  await resi("Y");
  const podY = await kirim("Y", { cap: false });
  await resi("Z");
  await kirim("Z");
  await resi("V", { driver_id: drvVendor.id, vendor_id: drvVendor.vendor_id });
  await resi("W");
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
  const buka = async (page, key) => {
    await page.goto(`${BASE}/trucking?resi=${ids[key]}`);
    await page.locator('[data-slot="aksi-pod"]').waitFor({ timeout: 30000 });
    await page.getByRole("img", { name: /Foto POD halaman 1/ }).waitFor({ timeout: 30000 });
  };
  const cekbox = (page, huruf) =>
    page.getByRole("checkbox", { name: new RegExp(`^\\(${huruf}\\)`) });
  const terimaBtn = (page) => page.getByRole("button", { name: "Terima POD" });
  const dialog = (page, nama) => page.getByRole("dialog", { name: nama });
  const viewport = { width: 1440, height: 900 };

  // =====================================================================================
  // 1. CS A: POD tanpa cap tidak bisa diterima (layar dan API langsung)
  // =====================================================================================
  const ctxA = await browser.newContext({ viewport, locale: "id-ID" });
  const A = await masuk(ctxA, "cs.a.contoh@example.com");
  await buka(A.page, "X");
  check("cs A: tombol Terima POD ada tapi nonaktif di awal", await terimaBtn(A.page).isDisabled());
  for (const h of ["a", "b", "d", "e"]) await cekbox(A.page, h).click();
  check(
    "(c) belum tercentang dan tanpa pengecualian: Terima POD tetap nonaktif",
    await terimaBtn(A.page).isDisabled(),
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-verifikasi.png` });

  // Memaksa: centang (c) lalu terima. Tombol aktif, tetapi server menolak dan galatnya tampil.
  await cekbox(A.page, "c").click();
  check("semua tercentang: tombol aktif", await terimaBtn(A.page).isEnabled());
  await terimaBtn(A.page).click();
  await A.page
    .getByRole("alert")
    .filter({ hasText: /hanya bisa diterima dengan pengecualian cap/ })
    .waitFor({ timeout: 20000 });
  check(
    "server menolak POD tanpa cap walau dicentang; galat server tampil",
    (await dbResi("X")).photo_status === "MENUNGGU_VERIFIKASI",
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-galat-server.png` });
  await cekbox(A.page, "c").click();

  // API langsung (tanpa layar)
  const langsung1 = await csA.client.rpc("terima_pod", { _pod_id: podX, _checklist: LENGKAP });
  const langsung2 = await csA.client.rpc("terima_pod", {
    _pod_id: podX,
    _checklist: { ...LENGKAP, cap: false },
  });
  check(
    "API langsung: terima_pod tanpa pengecualian ditolak (cap true dan cap false)",
    !!langsung1.error && !!langsung2.error && (await dbResi("X")).photo_status !== "DITERIMA",
    `${langsung1.error?.message ?? "OK?!"} | ${langsung2.error?.message ?? "OK?!"}`,
  );

  // =====================================================================================
  // 2. CS A mengajukan pengecualian; supervisor menyetujui; CS A menerima
  // =====================================================================================
  await A.page.getByRole("button", { name: "Ajukan pengecualian cap" }).click();
  const dAjukan = dialog(A.page, /Ajukan pengecualian cap/);
  await dAjukan.getByRole("button", { name: "Ajukan", exact: true }).click();
  check(
    "ajukan tanpa isi: validasi alasan dan foto, tidak memanggil server",
    (await dAjukan.getByText("Isi alasan pengecualian cap.").count()) === 1 &&
      (await service.from("stamp_exceptions").select("id").eq("pod_id", podX)).data.length === 0,
  );
  await dAjukan
    .getByLabel("Alasan")
    .fill("Customer tidak punya cap, ada surat keterangan pengganti");
  await dAjukan.getByLabel("Foto bukti pengganti").setInputFiles({
    name: "bukti.jpg",
    mimeType: "image/jpeg",
    buffer: jpeg2,
  });
  await dAjukan.getByRole("img", { name: "Pratinjau bukti pengganti" }).waitFor({ timeout: 20000 });
  await A.page.screenshot({ path: `${OUT}/t4-cs-ajukan-dialog.png` });
  await dAjukan.getByRole("button", { name: "Ajukan", exact: true }).click();
  await A.page.getByText("Pengecualian cap diajukan ke supervisor.").first().waitFor();
  const { data: exs } = await service
    .from("stamp_exceptions")
    .select("id,status,bukti_path,diajukan_oleh")
    .eq("pod_id", podX);
  check(
    "pengecualian tercatat diajukan dengan bukti di storage",
    exs.length === 1 && exs[0].status === "diajukan" && !!exs[0].bukti_path,
  );
  await A.page
    .getByRole("region", { name: "Pengecualian cap" })
    .getByText("Menunggu keputusan supervisor_cs.")
    .waitFor();
  check(
    "pengaju (cs A) tidak melihat tombol Setujui",
    (await A.page.getByRole("button", { name: "Setujui" }).count()) === 0,
  );
  check("Terima POD masih nonaktif sebelum disetujui", await terimaBtn(A.page).isDisabled());
  await A.page.screenshot({ path: `${OUT}/t4-cs-menunggu-supervisor.png` });
  const antreanLabel = await (async () => {
    await A.page.goto(`${BASE}/trucking`);
    await A.page.locator(`[data-resi="${PREFIX}X"]`).waitFor({ timeout: 30000 });
    return A.page
      .locator(`[data-resi="${PREFIX}X"]`)
      .getByText("Pengecualian cap: menunggu supervisor")
      .count();
  })();
  check("antrean menandai resi: pengecualian cap menunggu supervisor", antreanLabel === 1);
  await A.page.locator('[data-ringkasan="pengecualian"]').click();
  const barisFilter = await A.page
    .locator("tbody tr[data-resi]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-resi")));
  check(
    "kartu Pengecualian cap menyaring antrean (X dan Y masuk, Z tidak)",
    barisFilter.includes(`${PREFIX}X`) &&
      barisFilter.includes(`${PREFIX}Y`) &&
      !barisFilter.includes(`${PREFIX}Z`),
    barisFilter.filter((r) => r.startsWith(PREFIX)).join(","),
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-antrean-pengecualian.png` });

  // Supervisor menyetujui
  const ctxS = await browser.newContext({ viewport, locale: "id-ID" });
  const S = await masuk(ctxS, "supervisor.contoh@example.com");
  await buka(S.page, "X");
  check(
    "supervisor melihat Setujui dan Tolak untuk pengajuan cs A",
    (await S.page.getByRole("button", { name: "Setujui" }).count()) === 1 &&
      (await S.page
        .getByRole("region", { name: "Pengecualian cap" })
        .getByRole("button", { name: "Tolak" })
        .count()) === 1,
  );
  await S.page.getByRole("button", { name: "Lihat bukti pengganti" }).first().click();
  await S.page
    .getByRole("img", { name: "Bukti pengganti cap" })
    .first()
    .waitFor({ timeout: 20000 });
  await S.page.screenshot({ path: `${OUT}/t4-supervisor-putuskan.png` });
  await S.page.getByRole("button", { name: "Setujui" }).click();
  const dSetuju = dialog(S.page, "Setujui pengecualian cap");
  await dSetuju.getByLabel(/Catatan/).fill("Surat keterangan pengganti sah");
  await dSetuju.getByRole("button", { name: "Setujui", exact: true }).click();
  await S.page.getByText("Pengecualian cap disetujui.").first().waitFor();
  const { data: exs2 } = await service
    .from("stamp_exceptions")
    .select("status,diputuskan_oleh,diajukan_oleh")
    .eq("pod_id", podX)
    .single();
  check(
    "supervisor lain menyetujui: status disetujui, diputuskan oleh orang yang berbeda dari pengaju",
    exs2.status === "disetujui" &&
      exs2.diputuskan_oleh &&
      exs2.diputuskan_oleh !== exs2.diajukan_oleh,
  );
  await S.page.screenshot({ path: `${OUT}/t4-supervisor-disetujui.png` });

  // CS A menerima
  await buka(A.page, "X");
  await A.page.getByText(/Cap diganti pengecualian yang disetujui/i).waitFor({ timeout: 20000 });
  check(
    "teks 'Cap diganti pengecualian yang disetujui <supervisor>' tampil",
    /disetujui Supervisor/.test(await A.page.locator('[data-cek="cap-diganti"]').innerText()),
    await A.page.locator('[data-cek="cap-diganti"]').innerText(),
  );
  check("poin (c) tidak bisa dicentang lagi", (await cekbox(A.page, "c").count()) === 0);
  for (const h of ["a", "b", "d", "e"]) await cekbox(A.page, h).click();
  check(
    "setelah disetujui dan poin lain tercentang: Terima POD aktif",
    await terimaBtn(A.page).isEnabled(),
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-siap-terima.png` });
  await terimaBtn(A.page).click();
  await A.page.getByText("POD diterima.").first().waitFor();
  const dX = await dbResi("X");
  check("terima berhasil: photo_status DITERIMA", dX.photo_status === "DITERIMA");
  const { data: revX } = await service
    .from("pod_reviews")
    .select("keputusan,checklist,exception_id")
    .eq("pod_id", podX)
    .single();
  check(
    "review tercatat dengan cap=false dan exception_id terisi",
    revX.keputusan === "terima" && revX.checklist.cap === false && !!revX.exception_id,
  );
  await A.page
    .locator('section[aria-label="Ringkasan resi"]')
    .getByText("Foto: Diterima")
    .waitFor({ timeout: 20000 });
  check("badge status foto berubah menjadi Diterima", true);

  // Tandai asli diterima
  await A.page.getByRole("button", { name: "Tandai asli diterima" }).click();
  const dAsli = dialog(A.page, "Tandai kertas asli diterima");
  const nilaiWaktu = await dAsli.getByLabel(/Tanggal dan jam diterima/).inputValue();
  const wibSekarang = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Jakarta",
    dateStyle: "short",
  }).format(new Date());
  check(
    "tanggal-jam default = sekarang (WIB)",
    nilaiWaktu.startsWith(wibSekarang),
    `${nilaiWaktu} vs ${wibSekarang}`,
  );
  check(
    "penerima terisi nama pengguna sebagai default",
    (await dAsli.getByLabel("Penerima di kantor").inputValue()).length > 0,
  );
  await dAsli.getByRole("button", { name: "Simpan" }).click();
  check(
    "tanpa centang 'Cocok dengan foto' ditolak di layar dan belum tercatat",
    (await dAsli.getByText(/Centang "Cocok dengan foto"/).count()) === 1 &&
      (await dbResi("X")).original_status === "BELUM_DITERIMA",
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-asli-dialog.png` });
  await dAsli.getByLabel("Cocok dengan foto POD").click();
  await dAsli.getByRole("button", { name: "Simpan" }).click();
  await A.page.getByText("Kertas asli dicatat diterima kantor.").first().waitFor();
  await A.page
    .locator('section[aria-label="Ringkasan resi"]')
    .getByText("Siap kirim tagihan")
    .waitFor({ timeout: 20000 });
  const dX2 = await dbResi("X");
  const { data: view } = await service
    .from("antrean_pod")
    .select("siap_tagih")
    .eq("id", ids.X)
    .single();
  check(
    "kertas asli tercatat dan label 'Siap kirim tagihan' muncul (view siap_tagih = true)",
    dX2.original_status === "DITERIMA_KANTOR" && view.siap_tagih === true,
  );
  check(
    "tombol Tandai asli hilang setelah tercatat",
    (await A.page.getByRole("button", { name: "Tandai asli diterima" }).count()) === 0,
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-selesai-siap-tagih.png` });

  // =====================================================================================
  // 3. Pengaju tidak boleh menyetujui pengajuannya sendiri (supervisor mengajukan sendiri)
  // =====================================================================================
  await buka(S.page, "Y");
  await S.page.getByRole("button", { name: "Ajukan pengecualian cap" }).click();
  const dAj2 = dialog(S.page, /Ajukan pengecualian cap/);
  await dAj2.getByLabel("Alasan").fill("Pengajuan oleh supervisor sendiri (uji)");
  await dAj2.getByLabel("Foto bukti pengganti").setInputFiles({
    name: "bukti.jpg",
    mimeType: "image/jpeg",
    buffer: jpeg2,
  });
  await dAj2.getByRole("img", { name: "Pratinjau bukti pengganti" }).waitFor({ timeout: 20000 });
  await dAj2.getByRole("button", { name: "Ajukan", exact: true }).click();
  await S.page.getByText("Pengecualian cap diajukan ke supervisor.").first().waitFor();
  await S.page.getByText(/Anda yang mengajukan pengecualian ini/).waitFor({ timeout: 20000 });
  check(
    "pengaju yang juga supervisor tidak melihat tombol Setujui atau Tolak untuk pengajuannya",
    (await S.page.getByRole("button", { name: "Setujui" }).count()) === 0 &&
      (await S.page
        .getByRole("region", { name: "Pengecualian cap" })
        .getByRole("button", { name: "Tolak" })
        .count()) === 0,
  );
  await S.page.screenshot({ path: `${OUT}/t4-supervisor-pengaju-sendiri.png` });
  const { data: exY } = await service
    .from("stamp_exceptions")
    .select("id")
    .eq("pod_id", podY)
    .single();
  const sendiri = await sup.client.rpc("putuskan_pengecualian_cap", {
    _exception_id: exY.id,
    _setuju: true,
    _catatan: "uji",
  });
  check(
    "API langsung: pengaju menyetujui pengajuannya sendiri ditolak server",
    !!sendiri.error && /tidak boleh memutuskan/.test(sendiri.error.message),
    sendiri.error?.message ?? "OK?!",
  );
  check(
    "POD Y tetap tidak bisa diterima (API)",
    !!(
      await csA.client.rpc("terima_pod", { _pod_id: podY, _checklist: { ...LENGKAP, cap: false } })
    ).error,
  );

  // =====================================================================================
  // 4. Alur tolak pada resi lain
  // =====================================================================================
  await buka(A.page, "Z");
  await A.page.getByRole("button", { name: "Tolak", exact: true }).click();
  const dTolak = dialog(A.page, /Tolak POD versi 1/);
  await A.page.screenshot({ path: `${OUT}/t4-cs-tolak-dialog.png` });
  check(
    "dialog tolak menjelaskan sopir akan diminta unggah ulang",
    (await dTolak.getByText(/Sopir akan diminta mengunggah ulang POD/).count()) === 1,
  );
  await dTolak.getByRole("button", { name: "Tolak POD" }).click();
  check(
    "tolak tanpa alasan: validasi, belum ditolak",
    (await dTolak.getByText("Pilih alasan penolakan.").count()) === 1 &&
      (await dbResi("Z")).photo_status === "MENUNGGU_VERIFIKASI",
  );
  await dTolak.getByLabel("Alasan penolakan").selectOption("lainnya");
  await dTolak.getByRole("button", { name: "Tolak POD" }).click();
  check(
    "alasan 'Lainnya' tanpa catatan: validasi, belum ditolak",
    (await dTolak.getByText("Alasan lainnya wajib disertai catatan.").count()) === 1 &&
      (await dbResi("Z")).photo_status === "MENUNGGU_VERIFIKASI",
  );
  await dTolak.getByLabel(/Catatan/).fill("Foto terpotong di bagian bawah, mohon ulangi");
  await dTolak.getByRole("button", { name: "Tolak POD" }).click();
  await A.page.getByText("POD ditolak. Sopir diminta mengunggah ulang.").first().waitFor();
  const { data: podZ1 } = await service
    .from("pods")
    .select("id")
    .eq("shipment_id", ids.Z)
    .eq("versi", 1)
    .single();
  const { data: tolakRev } = await service
    .from("pod_reviews")
    .select("keputusan,alasan_tolak,catatan")
    .eq("pod_id", podZ1.id)
    .single();
  check(
    "tolak berhasil: photo_status DITOLAK, alasan lainnya + catatan tercatat",
    (await dbResi("Z")).photo_status === "DITOLAK" &&
      tolakRev.keputusan === "tolak" &&
      tolakRev.alasan_tolak === "lainnya" &&
      tolakRev.catatan.startsWith("Foto terpotong"),
  );
  await A.page.locator('section[aria-label="Ringkasan resi"]').getByText("Foto: Ditolak").waitFor();
  check(
    "setelah ditolak tombol Terima POD hilang (menunggu unggah ulang sopir)",
    (await terimaBtn(A.page).count()) === 0,
  );
  await A.page.screenshot({ path: `${OUT}/t4-cs-setelah-tolak.png` });
  await kirim("Z");
  await buka(A.page, "Z");
  await A.page.getByRole("button", { name: /Versi 2/ }).waitFor();
  check(
    "sopir unggah ulang: versi 2 menunggu verifikasi dan Terima POD tersedia lagi",
    (await dbResi("Z")).photo_status === "MENUNGGU_VERIFIKASI" &&
      (await terimaBtn(A.page).count()) === 1,
  );
  // Satu-satunya galat jaringan yang wajar: penolakan 400 dari terima_pod yang sengaja dipaksa di atas
  // (Chrome mencatat respons 4xx sebagai "Failed to load resource"). Selain itu harus nol.
  const wajar = A.errors.filter((e) =>
    /Failed to load resource: the server responded with a status of 400/.test(e),
  );
  const lain = A.errors.filter((e) => !wajar.includes(e));
  check(
    "tanpa galat konsol selain 1 penolakan 400 yang sengaja dipaksa (cs A)",
    lain.length === 0 && wajar.length === 1,
    `${lain.slice(0, 3).join(" | ")} (400 sengaja: ${wajar.length})`,
  );
  await ctxA.close();
  check("tanpa galat konsol (supervisor)", S.errors.length === 0, S.errors.slice(0, 3).join(" | "));
  await ctxS.close();

  // =====================================================================================
  // 5. Admin trucking: unggah atas nama sopir
  // =====================================================================================
  const ctxT = await browser.newContext({ viewport, locale: "id-ID" });
  const T = await masuk(ctxT, "trucking.contoh@example.com");
  await T.page.goto(`${BASE}/trucking?resi=${ids.W}`);
  await T.page.locator('[data-slot="aksi-pod"]').waitFor({ timeout: 30000 });
  check(
    "admin trucking: tidak ada Terima POD atau pengecualian; ada Unggah atas nama sopir",
    (await terimaBtn(T.page).count()) === 0 &&
      (await T.page.getByRole("button", { name: "Ajukan pengecualian cap" }).count()) === 0 &&
      (await T.page.getByRole("button", { name: "Unggah atas nama sopir" }).count()) === 1,
  );
  await T.page.getByRole("button", { name: "Unggah atas nama sopir" }).click();
  const dUp = dialog(T.page, "Unggah POD atas nama sopir");
  await dUp.getByRole("button", { name: "Kirim POD" }).click();
  check(
    "kirim tanpa foto: validasi, tidak ada POD",
    (await dUp.getByText("Pilih minimal satu foto.").count()) === 1 &&
      (await service.from("pods").select("id").eq("shipment_id", ids.W)).data.length === 0,
  );
  await dUp.getByLabel(/Foto POD/).setInputFiles([
    { name: "h1.jpg", mimeType: "image/jpeg", buffer: jpeg1 },
    { name: "h2.jpg", mimeType: "image/jpeg", buffer: jpeg2 },
  ]);
  await dUp.getByRole("img", { name: "Halaman 2" }).waitFor({ timeout: 30000 });
  await dUp.getByLabel("Nama penerima (di customer)").fill("Budi Penerima");
  await T.page.screenshot({ path: `${OUT}/t4-trucking-unggah-dialog.png` });
  await dUp.getByRole("button", { name: "Kirim POD" }).click();
  await T.page
    .getByText("POD diunggah atas nama sopir. Menunggu verifikasi.")
    .first()
    .waitFor({ timeout: 60000 });
  const { data: podW } = await service
    .from("pods")
    .select("id,sumber,uploaded_by,link_id,status,pod_files(sumber,halaman)")
    .eq("shipment_id", ids.W)
    .single();
  check(
    "POD atas nama sopir tercatat: sumber atas_nama_sopir, 2 halaman, tanpa tautan",
    podW.sumber === "atas_nama_sopir" &&
      podW.link_id === null &&
      !!podW.uploaded_by &&
      podW.pod_files.length === 2 &&
      podW.pod_files.every((f) => f.sumber === "atas_nama_sopir") &&
      (await dbResi("W")).photo_status === "MENUNGGU_VERIFIKASI",
  );
  await T.page
    .locator('section[aria-label="Ringkasan resi"]')
    .getByText("Foto: Menunggu verifikasi")
    .waitFor({ timeout: 20000 });
  await T.page
    .getByText(/Diunggah staf atas nama sopir/)
    .first()
    .waitFor({ timeout: 20000 });
  await T.page.screenshot({ path: `${OUT}/t4-trucking-setelah-unggah.png` });
  check(
    "tanpa galat konsol (admin trucking)",
    T.errors.length === 0,
    T.errors.slice(0, 3).join(" | "),
  );
  await ctxT.close();

  // =====================================================================================
  // 6. Vendor: hanya status dan ganti sopir
  // =====================================================================================
  const ctxV = await browser.newContext({ viewport, locale: "id-ID" });
  const V = await masuk(ctxV, "vendor.contoh@example.com");
  const panggilFoto = [];
  V.page.on("request", (r) => /pod-staf/.test(r.url()) && panggilFoto.push(r.url()));
  await V.page.goto(`${BASE}/trucking?resi=${ids.V}`);
  await V.page.getByRole("button", { name: "Ganti sopir" }).waitFor({ timeout: 30000 });
  const tombolVendor = await V.page.locator('[data-slot="aksi-pod"] button').allInnerTexts();
  check(
    "vendor hanya melihat tombol Ganti sopir (tanpa terima, tolak, asli, tautan, unggah)",
    tombolVendor.length === 1 && tombolVendor[0].trim() === "Ganti sopir",
    tombolVendor.join(" | "),
  );
  await V.page.getByRole("button", { name: "Ganti sopir" }).click();
  const dGanti = dialog(V.page, /Ganti sopir/);
  const pilihan = await dGanti.getByLabel("Sopir pengganti").locator("option").allInnerTexts();
  await dGanti
    .locator("option", { hasText: "Sopir Uji T3 Aksi" })
    .waitFor({ state: "attached", timeout: 20000 });
  const pilihan2 = await dGanti.getByLabel("Sopir pengganti").locator("option").allInnerTexts();
  // Yang diharapkan dihitung dari basis data bersama: semua sopir aktif vendor ini selain sopir
  // resi saat ini (data buatan tangan di vendor yang sama ikut terhitung).
  const { data: sopirVendor } = await service
    .from("drivers")
    .select("nama")
    .eq("vendor_id", drvVendor.vendor_id)
    .eq("aktif", true)
    .neq("id", drvVendor.id);
  const namaPilihan = pilihan2
    .filter((t) => !/Pilih sopir|Memuat/.test(t))
    .map((t) => t.replace(/ \(.*\)$/, ""))
    .sort();
  check(
    "pilihan hanya sopir vendor sendiri (bukan Uniair atau vendor lain, bukan sopir saat ini)",
    JSON.stringify(namaPilihan) === JSON.stringify((sopirVendor ?? []).map((d) => d.nama).sort()) &&
      namaPilihan.includes("Sopir Uji T3 Aksi") &&
      !pilihan2.some((t) => /Sopir Uniair|Sopir Vendor/.test(t)),
    pilihan.concat(["||"], pilihan2).join(" | "),
  );
  check(
    "peringatan tautan lama dicabut tampil",
    (await dGanti.getByText(/Tautan lama dicabut dan sesi sopir lama berakhir/).count()) === 1,
  );
  await V.page.screenshot({ path: `${OUT}/t4-vendor-ganti-sopir.png` });
  await dGanti.getByRole("button", { name: "Ganti sopir", exact: true }).click();
  check(
    "ganti sopir tanpa memilih: validasi",
    (await dGanti.getByText("Pilih sopir pengganti.").count()) === 1 &&
      (await dbResi("V")).driver_id === drvVendor.id,
  );
  await dGanti
    .getByLabel("Sopir pengganti")
    .selectOption({ label: pilihan2.find((t) => /Sopir Uji T3 Aksi/.test(t)) });
  await dGanti.getByRole("button", { name: "Ganti sopir", exact: true }).click();
  await V.page.getByText("Sopir diganti. Tautan lama dicabut.").first().waitFor();
  check("sopir resi vendor berganti di database", (await dbResi("V")).driver_id === driverTempId);
  await V.page.getByText("Sopir Uji T3 Aksi").first().waitFor({ timeout: 20000 });
  await dGanti.waitFor({ state: "hidden" });
  check(
    "tidak ada panggilan pod-staf dari vendor",
    panggilFoto.length === 0,
    panggilFoto.join(","),
  );
  await V.page.screenshot({ path: `${OUT}/t4-vendor-setelah-ganti.png` });
  check("tanpa galat konsol (vendor)", V.errors.length === 0, V.errors.slice(0, 3).join(" | "));
  await ctxV.close();
} finally {
  await browser.close();
  // Hapus resi dulu (cascade ke pods/pod_files/pengecualian), baru objek storage: trigger melarang
  // menghapus foto yang sudah tercatat selama barisnya masih ada.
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
  await service.from("drivers").delete().eq("hp", HP_TEMP);
  const { count } = await service
    .from("shipments")
    .select("id", { count: "exact", head: true })
    .like("no_resi", `${PREFIX}%`);
  const { count: sisaSopir } = await service
    .from("drivers")
    .select("id", { count: "exact", head: true })
    .eq("hp", HP_TEMP);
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
  console.log(`pembersihan: ${count} resi uji tersisa, ${sisaSopir} sopir uji tersisa`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} lulus`);
process.exit(failed ? 1 : 0);
