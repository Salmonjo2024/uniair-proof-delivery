// Uji Tahap 4 (Task 6) lewat Edge Function sungguhan: penjadwal (rahasia, tautan otomatis, pengirim,
// cadangan SMS), OTP lewat lapisan pesan, dan job cron. Juga perbaikan akhir: pesan tautan per
// (tautan, versi) termasuk tautan staf dan terbitkan ulang, pesan versi lama tidak terkirim, OTP saluran
// sungguhan tidak pernah dikirim dari antrean, whatsapp/sms tidak diambil selama mode bukan langsung,
// dan RLS Kotak keluar (admin hanya melihat simulasi resi contoh). Panggilan penjadwal adalah putaran global
// (semua resi, mode global simulasi): hanya resi uji milik berkas ini (RS-CONTOH-UJI-T4K-*) yang
// diperiksa. Job cron yang berjalan bersamaan menghasilkan keadaan akhir yang sama (idempoten).
// Setting global mode_pesan/penyedia_siap tidak pernah diubah. Rahasia penjadwal dibaca dari
// PENJADWAL_SECRET di .env.local (nilai yang sama dengan secret Edge Function dan Vault).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;
const rahasia = process.env["PENJADWAL_SECRET"] ?? "";
const FN = `${url}/functions/v1`;

type Client = SupabaseClient<Database>;
type Outbox = Database["public"]["Tables"]["messages_outbox"]["Row"];
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

type Jawaban = { status: number; body: Record<string, unknown> };

async function penjadwal(authorization?: string): Promise<Jawaban> {
  const res = await fetch(`${FN}/penjadwal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorization !== undefined ? { Authorization: authorization } : {}),
    },
    body: "{}",
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function sopir(aksi: string, body: unknown): Promise<Jawaban> {
  const res = await fetch(`${FN}/sopir?aksi=${aksi}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T4K-${STAMP}-`;
// Resi di bawah awalan ini didaftarkan di penjadwal_kecuali_uji: putaran global melewatinya.
const PREFIX_LINDUNG = `${PREFIX}X-`;
const HP = "+628000000001";
const PENYEDIA_BELUM = "penyedia belum dikonfigurasi";
const kunci = (n: string) => `uji-t4k:${STAMP}:${n}`;
const menitLalu = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const menitNanti = (m: number) => menitLalu(-m);

const ids: Record<string, string> = {};
let driverId = "";
let admin: Client;

async function buatResi(
  key: string,
  noResi: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]> = {},
) {
  const { data: cs } = await service
    .from("profiles")
    .select("id")
    .eq("email", "cs.a.contoh@example.com")
    .single();
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: noResi,
      customer: "PT Uji Pengirim",
      alamat: "Jl. Uji Pengirim 4",
      jumlah_koli: 1,
      driver_id: driverId,
      cs_id: cs!.id,
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
}

async function sisip(
  nama: string,
  key: string,
  saluran: "simulasi" | "whatsapp" | "sms",
  extra: Partial<Database["public"]["Tables"]["messages_outbox"]["Insert"]> = {},
) {
  const { error } = await service.from("messages_outbox").insert({
    shipment_id: ids[key]!,
    penerima: HP,
    saluran,
    templat: "ingat_unggah",
    isi: `Uji T4K ${nama}`,
    idempotency_key: kunci(nama),
    kejadian: kunci(nama),
    ...extra,
  });
  if (error) throw error;
}

async function baris(idempotencyKey: string): Promise<Outbox[]> {
  const { data, error } = await service
    .from("messages_outbox")
    .select("*")
    .eq("idempotency_key", idempotencyKey);
  if (error) throw error;
  return data;
}

async function tautanAktif(key: string): Promise<{ id: string; versi: number }> {
  const { data, error } = await service
    .from("pod_upload_links")
    .select("id, versi")
    .eq("shipment_id", ids[key]!)
    .eq("status", "aktif")
    .single();
  if (error) throw error;
  return data;
}

function tokenDari(isi: string, versi: number): string {
  const cocok = new RegExp(
    `https://uniair-proof-delivery\\.lovable\\.app/p/([A-Za-z0-9_-]+\\.${versi}\\.[A-Za-z0-9_-]+) `,
  ).exec(isi);
  if (!cocok) throw new Error(`tidak ada token versi ${versi} di isi pesan`);
  return cocok[1]!;
}

async function semuaPesan(): Promise<string[]> {
  const { data, error } = await service
    .from("messages_outbox")
    .select("idempotency_key, status, upaya")
    .in("shipment_id", Object.values(ids));
  if (error) throw error;
  return data.map((m) => `${m.idempotency_key}|${m.status}|${m.upaya}`).sort();
}

beforeAll(async () => {
  const { data: drv } = await service.from("drivers").select("id").eq("hp", HP).single();
  driverId = drv!.id;
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX_LINDUNG });
  if (kecuali.error) throw kecuali.error;
  await service.from("rate_limits").delete().like("kunci", "otp_ip:%");

  const login = createClient<Database>(url, anonKey, opts);
  const { error } = await login.auth.signInWithPassword({
    email: "admin.contoh@example.com",
    password,
  });
  if (error) throw error;
  admin = login;

  await buatResi("tautan", `${PREFIX}tautan`, { no_ti: "TI-UJI-T4K" });
  await buatResi("asli", `${PREFIX}asli`, { is_sample: false });
  await buatResi("lindung", `${PREFIX_LINDUNG}lindung`, { no_ti: "TI-UJI-T4K" });
  await buatResi("staf", `${PREFIX}staf`, { no_ti: "TI-UJI-T4K" });
  // Staf membuka dialog tautan ("Tampilkan tautan") sebelum putaran penjadwal pertama.
  const { error: stafErr } = await admin.rpc("terbitkan_tautan_sopir", {
    _shipment_id: ids["staf"]!,
  });
  if (stafErr) throw stafErr;

  // WhatsApp yang belum terkirim lebih dari 10 menit dan jatuh tempo: mendapat SMS cadangan dan
  // dipensiunkan (tidak pernah dikirim lewat WhatsApp lagi).
  await sisip("wa-tertahan", "asli", "whatsapp", {
    created_at: menitLalu(11),
    next_attempt_at: menitLalu(0.1),
  });
  // WhatsApp lama yang sedang diklaim pengirim lain (sewa belum habis): tidak disentuh cadangan.
  await sisip("wa-sedang", "asli", "whatsapp", {
    created_at: menitLalu(11),
    next_attempt_at: menitNanti(60),
  });
  // WhatsApp baru yang jatuh tempo: mode efektif simulasi, jadi tidak diambil pengirim (tetap antre).
  await sisip("wa-baru", "asli", "whatsapp", { next_attempt_at: menitLalu(0.1) });
  // WhatsApp yang sudah gagal: langsung mendapat SMS cadangan (yang juga tetap antre).
  await sisip("wa-gagal", "asli", "whatsapp", {
    status: "gagal",
    error: "uji",
    next_attempt_at: null,
  });
  // OTP saluran sungguhan di antrean (jalur segera terhenti): kode tidak disimpan, jadi tidak pernah
  // dikirim dari antrean dan tidak dicadangkan SMS dari antrean.
  await sisip("otp-sms", "asli", "sms", {
    templat: "otp",
    isi: "Kode Uniair POD untuk resi X: {kode}. Berlaku 5 menit.",
    next_attempt_at: menitLalu(0.1),
  });
  await sisip("otp-wa", "asli", "whatsapp", {
    templat: "otp",
    isi: "Kode Uniair POD untuk resi X: {kode}. Berlaku 5 menit.",
    status: "gagal",
    error: "uji",
    next_attempt_at: null,
  });
  // Baris putaran uji (next_attempt_at = infinity): tidak boleh dikirim, ditandai, atau dicadangkan.
  await sisip("wa-uji", "asli", "whatsapp", {
    created_at: menitLalu(11),
    next_attempt_at: "infinity",
  });
  await sisip("sim-uji", "tautan", "simulasi", { next_attempt_at: "infinity" });
  // Simulasi untuk resi bukan contoh: adapter simulasi menolak.
  await sisip("sim-asli", "asli", "simulasi", { next_attempt_at: menitLalu(0.1) });
  // Resi yang dikecualikan: pesan siap kirim tetap antre.
  await sisip("sim-lindung", "lindung", "simulasi", { next_attempt_at: menitLalu(0.1) });
});

afterAll(async () => {
  // Outbox dihapus sebelum resi (shipment_id menjadi null saat resi dihapus).
  for (const id of Object.values(ids)) {
    await service.from("messages_outbox").delete().eq("shipment_id", id);
  }
  await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX_LINDUNG);
});

describe("Penjadwal: rahasia", () => {
  it("rahasia penjadwal tersedia untuk uji", () => {
    expect(rahasia.length).toBeGreaterThanOrEqual(32);
  });

  it("tanpa header, rahasia salah, atau tanpa skema Bearer: 401", async () => {
    for (const auth of [undefined, "Bearer salah", `Bearer ${rahasia}x`, rahasia, "Bearer "]) {
      const r = await penjadwal(auth);
      expect(r.status).toBe(401);
      expect(r.body).toEqual({ error: "Tidak diizinkan" });
    }
  });

  it("selain POST ditolak", async () => {
    const res = await fetch(`${FN}/penjadwal`, {
      headers: { Authorization: `Bearer ${rahasia}` },
    });
    expect(res.status).toBe(405);
    await res.body?.cancel();
  });
});

describe("Cadangan SMS: WhatsApp yang belum lewat batas", () => {
  it("WhatsApp antre yang lebih muda dari wa_fallback_minutes tidak mendapat SMS", async () => {
    await sisip("wa-muda", "asli", "whatsapp", {
      created_at: menitLalu(2),
      next_attempt_at: menitLalu(0.1),
    });
    const { error } = await service.rpc("pengirim_cadangan_sms");
    expect(error).toBeNull();
    expect(await baris(`${kunci("wa-muda")}:sms`)).toEqual([]);
    expect((await baris(kunci("wa-muda")))[0]).toMatchObject({
      status: "antre",
      upaya: 0,
      error: null,
    });
  });
});

describe("Penjadwal: putaran dengan rahasia benar", () => {
  let tautanKey = "";
  let token = "";
  let sebelumPutaranKedua: string[] = [];

  it("memproses putaran: tautan otomatis, pesan simulasi terkirim, cadangan SMS", async () => {
    const r = await penjadwal(`Bearer ${rahasia}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, mode_pesan: "simulasi" });
    expect(Object.keys(r.body).sort()).toEqual([
      "cadangan_sms",
      "kirim",
      "mode_pesan",
      "ok",
      "pesan",
      "tautan",
      "tugas",
      "tugas_ditutup",
    ]);
    const l = await tautanAktif("tautan");
    tautanKey = `tautan_sopir:${l.id}:1`;
  });

  it("tautan otomatis terkirim tepat satu kali (simulasi) dan bisa dibuka sopir", async () => {
    const pesan = await baris(tautanKey);
    expect(pesan).toHaveLength(1);
    const m = pesan[0]!;
    expect(m).toMatchObject({
      shipment_id: ids["tautan"],
      penerima: HP,
      saluran: "simulasi",
      templat: "tautan_sopir",
      status: "terkirim",
      kejadian: tautanKey,
      error: null,
      upaya: 1,
      link_versi: 1,
    });
    expect(m.sent_at).not.toBeNull();
    expect(m.isi.startsWith("[SIMULASI] Uniair POD:")).toBe(true);
    const cocok =
      /(https:\/\/uniair-proof-delivery\.lovable\.app)\/p\/([A-Za-z0-9_-]+\.1\.[A-Za-z0-9_-]+) /.exec(
        m.isi,
      );
    expect(cocok).not.toBeNull();
    token = cocok![2]!;

    const { data: links } = await service
      .from("pod_upload_links")
      .select("id, status, versi, created_by, saluran, driver_id, pesan_versi")
      .eq("shipment_id", ids["tautan"]!);
    expect(links).toEqual([
      {
        id: m.link_id,
        status: "aktif",
        versi: 1,
        created_by: null,
        saluran: "simulasi",
        driver_id: driverId,
        pesan_versi: 1,
      },
    ]);

    const buka = await sopir("buka", { token });
    expect(buka.status).toBe(200);
    expect(buka.body).toEqual({ ok: true, tujuan: "nomor berakhiran 0001" });
  });

  it("adapter simulasi menolak resi bukan contoh; baris putaran uji (infinity) tidak disentuh", async () => {
    expect((await baris(kunci("sim-asli")))[0]).toMatchObject({
      status: "gagal",
      error: "Simulasi hanya untuk resi contoh",
      sent_at: null,
      upaya: 1,
    });
    for (const n of ["sim-uji", "wa-uji"]) {
      expect((await baris(kunci(n)))[0]).toMatchObject({
        status: "antre",
        next_attempt_at: "infinity",
        upaya: 0,
        error: null,
        sent_at: null,
      });
    }
    expect(await baris(`${kunci("wa-uji")}:sms`)).toEqual([]);
  });

  it("tautan staf yang ditampilkan sebelum putaran tetap dikirim sekali (simulasi)", async () => {
    const l = await tautanAktif("staf");
    const pesan = await baris(`tautan_sopir:${l.id}:1`);
    expect(pesan).toHaveLength(1);
    expect(pesan[0]).toMatchObject({ status: "terkirim", link_id: l.id, link_versi: 1 });
    const buka = await sopir("buka", { token: tokenDari(pesan[0]!.isi, 1) });
    expect(buka.status).toBe(200);
  });

  it("mode simulasi: whatsapp/sms tidak diambil pengirim (tetap antre, tanpa upaya)", async () => {
    for (const n of ["wa-baru", "wa-muda"]) {
      expect((await baris(kunci(n)))[0]).toMatchObject({
        status: "antre",
        upaya: 0,
        error: null,
        sent_at: null,
      });
    }
    void PENYEDIA_BELUM; // adapter tanpa kredensial diuji di supabase/functions/_shared/pesan_test.ts
  });

  it("OTP saluran sungguhan tidak pernah dikirim dari antrean dan tidak dicadangkan SMS", async () => {
    expect((await baris(kunci("otp-sms")))[0]).toMatchObject({
      status: "gagal",
      error: "Kode OTP hanya dikirim langsung saat diminta",
      upaya: 0,
      sent_at: null,
      next_attempt_at: null,
    });
    expect(await baris(`${kunci("otp-wa")}:sms`)).toEqual([]);
  });

  it("cadangan SMS tepat satu untuk WhatsApp tertahan > 10 menit dan WhatsApp yang gagal", async () => {
    // WhatsApp yang digantikan SMS final: tidak bisa diklaim atau dikirim lagi.
    expect((await baris(kunci("wa-tertahan")))[0]).toMatchObject({
      status: "gagal",
      error: "Digantikan SMS",
      next_attempt_at: null,
      sent_at: null,
      upaya: 0,
    });
    expect((await baris(kunci("wa-sedang")))[0]).toMatchObject({ status: "antre", upaya: 0 });
    expect(await baris(`${kunci("wa-sedang")}:sms`)).toEqual([]);
    for (const n of ["wa-tertahan", "wa-gagal"]) {
      const sms = await baris(`${kunci(n)}:sms`);
      expect(sms).toHaveLength(1);
      // Mode simulasi: SMS cadangan dibuat tetapi tidak diambil pengirim (tetap antre).
      expect(sms[0]).toMatchObject({
        shipment_id: ids["asli"],
        penerima: HP,
        saluran: "sms",
        templat: "ingat_unggah",
        isi: `Uji T4K ${n}`,
        kejadian: kunci(n),
        status: "antre",
        upaya: 0,
        error: null,
      });
    }
    for (const n of ["wa-baru", "wa-muda"]) expect(await baris(`${kunci(n)}:sms`)).toEqual([]);
  });

  it("resi uji yang dikecualikan tidak disentuh putaran global", async () => {
    expect((await baris(kunci("sim-lindung")))[0]).toMatchObject({ status: "antre", upaya: 0 });
    expect(await baris(`tautan_sopir:${ids["lindung"]}:${driverId}`)).toEqual([]);
    const { data: links } = await service
      .from("pod_upload_links")
      .select("id")
      .eq("shipment_id", ids["lindung"]!);
    expect(links).toEqual([]);
    const { error } = await service.from("penjadwal_kecuali_uji").insert({ awalan: "RS-001" });
    expect(error?.code).toBe("23514");
  });

  it("panggilan kedua tidak menggandakan apa pun", async () => {
    sebelumPutaranKedua = await semuaPesan();
    const r = await penjadwal(`Bearer ${rahasia}`);
    expect(r.status).toBe(200);
    expect(await semuaPesan()).toEqual(sebelumPutaranKedua);
    expect(await baris(tautanKey)).toHaveLength(1);
    const { data: links } = await service
      .from("pod_upload_links")
      .select("versi")
      .eq("shipment_id", ids["tautan"]!);
    expect(links).toEqual([{ versi: 1 }]);
    for (const n of ["wa-tertahan", "wa-gagal"]) {
      expect(await baris(`${kunci(n)}:sms`)).toHaveLength(1);
    }
    for (const n of ["wa-sedang", "wa-baru", "wa-muda", "otp-wa"]) {
      expect(await baris(`${kunci(n)}:sms`)).toEqual([]);
    }
  });

  it("terbitkan ulang: pesan versi lama yang masih antre tidak terkirim, versi baru terkirim", async () => {
    const lama = await tautanAktif("staf");
    const pesanLama = (await baris(`tautan_sopir:${lama.id}:1`))[0]!;
    const tokenLama = tokenDari(pesanLama.isi, 1);
    const { data: ulang, error } = await admin.rpc("terbitkan_tautan_sopir", {
      _shipment_id: ids["staf"]!,
      _ulang: true,
    });
    expect(error).toBeNull();
    expect(ulang![0]!.versi).toBe(2);
    // Pesan versi 1 yang masih antre (mis. dibuat tepat sebelum terbitkan ulang).
    await sisip("tautan-basi", "staf", "simulasi", {
      templat: "tautan_sopir",
      isi: pesanLama.isi,
      link_id: lama.id,
      link_versi: 1,
      next_attempt_at: menitLalu(0.1),
    });
    const r = await penjadwal(`Bearer ${rahasia}`);
    expect(r.status).toBe(200);
    expect((await baris(kunci("tautan-basi")))[0]).toMatchObject({
      status: "gagal",
      error: "Tautan sudah diganti atau tidak berlaku",
      sent_at: null,
      upaya: 0,
    });
    const baru = await baris(`tautan_sopir:${lama.id}:2`);
    expect(baru).toHaveLength(1);
    expect(baru[0]).toMatchObject({ status: "terkirim", link_id: lama.id, link_versi: 2 });
    expect((await sopir("buka", { token: tokenDari(baru[0]!.isi, 2) })).status).toBe(200);
    expect((await sopir("buka", { token: tokenLama })).status).toBe(404);
    // Versi 1 tidak pernah diantre lagi.
    expect(await baris(`tautan_sopir:${lama.id}:1`)).toHaveLength(1);
  });

  it("RLS Kotak keluar: admin hanya melihat pesan simulasi resi contoh", async () => {
    const kunciTanpaResi = kunci("tanpa-resi");
    const { error: e } = await service.from("messages_outbox").insert({
      shipment_id: null,
      penerima: HP,
      saluran: "simulasi",
      templat: "ingat_unggah",
      isi: "Uji T4K tanpa resi",
      idempotency_key: kunciTanpaResi,
      next_attempt_at: "infinity",
    });
    expect(e).toBeNull();
    try {
      const { data: semua } = await service
        .from("messages_outbox")
        .select("id, saluran, shipment_id")
        .or(
          `shipment_id.in.(${Object.values(ids).join(",")}),idempotency_key.eq.${kunciTanpaResi}`,
        );
      const boleh = semua!
        .filter((m) => m.saluran === "simulasi" && m.shipment_id && m.shipment_id !== ids["asli"])
        .map((m) => m.id)
        .sort();
      // Ada baris whatsapp/sms, simulasi resi bukan contoh, dan baris tanpa resi yang harus tertutup.
      expect(semua!.length).toBeGreaterThan(boleh.length + 3);
      const { data: lihat, error } = await admin
        .from("messages_outbox")
        .select("id")
        .or(
          `shipment_id.in.(${Object.values(ids).join(",")}),idempotency_key.eq.${kunciTanpaResi}`,
        );
      expect(error).toBeNull();
      expect(lihat!.map((m) => m.id).sort()).toEqual(boleh);
      const { data: asli } = await admin
        .from("messages_outbox")
        .select("id")
        .eq("shipment_id", ids["asli"]!);
      expect(asli).toEqual([]);
    } finally {
      await service.from("messages_outbox").delete().eq("idempotency_key", kunciTanpaResi);
    }
  });

  it("percobaan ulang WhatsApp tidak melewati batas cadangan SMS", async () => {
    // Sewa 5 menit ke depan: pengirim dan cadangan tidak menyentuhnya sebelum ditandai.
    await sisip("wa-lewat", "asli", "whatsapp", {
      created_at: menitLalu(11),
      next_attempt_at: menitNanti(5),
      upaya: 1,
    });
    await sisip("wa-batas", "asli", "whatsapp", {
      created_at: menitLalu(7),
      next_attempt_at: menitNanti(5),
      upaya: 1,
    });
    for (const n of ["wa-lewat", "wa-batas"]) {
      const id = (await baris(kunci(n)))[0]!.id;
      const { error } = await service.rpc("pengirim_tandai", {
        _id: id,
        _ok: false,
        _error: "galat sementara",
        _ulang_detik: 300,
      });
      expect(error).toBeNull();
    }
    // Sudah lewat 10 menit: tidak dicoba ulang lewat WhatsApp (final, lalu dicadangkan SMS).
    expect((await baris(kunci("wa-lewat")))[0]).toMatchObject({
      status: "gagal",
      error: "galat sementara",
      next_attempt_at: null,
    });
    // Masih muda: dicoba ulang, paling lambat saat batas cadangan (created_at + 10 menit).
    const batas = (await baris(kunci("wa-batas")))[0]!;
    expect(batas).toMatchObject({ status: "antre", error: "galat sementara" });
    expect(Date.parse(batas.next_attempt_at!)).toBe(Date.parse(batas.created_at) + 10 * 60_000);
  });

  it("OTP resi contoh lewat lapisan pesan: simulasi terkirim, jawaban sopir tetap", async () => {
    const r = await sopir("kirim_otp", { token });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, tujuan: "nomor berakhiran 0001", berlaku_detik: 300 });
    const { data } = await service
      .from("messages_outbox")
      .select("*")
      .eq("shipment_id", ids["tautan"]!)
      .eq("templat", "otp");
    expect(data).toHaveLength(1);
    const m = data![0]!;
    expect(m).toMatchObject({
      saluran: "simulasi",
      status: "terkirim",
      penerima: HP,
      upaya: 1,
      error: null,
      next_attempt_at: null,
      kejadian: m.idempotency_key,
    });
    expect(m.idempotency_key).toMatch(/^otp:[0-9a-f-]{36}$/);
    expect(m.sent_at).not.toBeNull();
    expect(m.isi).toMatch(
      new RegExp(
        `^\\[SIMULASI\\] Kode Uniair POD untuk resi ${PREFIX}tautan: \\d{6}\\. Berlaku 5 menit\\.`,
      ),
    );
  });

  it("OTP resi bukan contoh pada mode simulasi: 503 pengiriman_belum_tersedia, tanpa pesan", async () => {
    const { data: jwt } = await admin.auth.getSession();
    const res = await fetch(`${FN}/tautan-sopir`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: anonKey,
        Authorization: `Bearer ${jwt.session!.access_token}`,
      },
      body: JSON.stringify({ shipment_id: ids["asli"] }),
    });
    expect(res.status).toBe(200);
    const tokenAsli = String(((await res.json()) as { url: string }).url).split("/p/")[1]!;
    const r = await sopir("kirim_otp", { token: tokenAsli });
    expect(r.status).toBe(503);
    expect(r.body).toEqual({
      kode: "pengiriman_belum_tersedia",
      error: "Pengiriman kode lewat WhatsApp/SMS belum tersedia. Hubungi CS Uniair.",
    });
    const { data } = await service
      .from("messages_outbox")
      .select("id")
      .eq("shipment_id", ids["asli"]!)
      .eq("templat", "otp")
      .like("idempotency_key", "otp:%"); // baris otp-sms/otp-wa sisipan uji memakai kunci uji-t4k:
    expect(data).toEqual([]);
  });
});

describe("Hak akses dan jadwal", () => {
  it("fungsi pengirim dan penjadwal tidak bisa dipanggil staf", async () => {
    const calls = [
      admin.rpc("pengirim_ambil", { _batas: 1 }),
      admin.rpc("pengirim_tandai", { _id: ids["tautan"]!, _ok: true }),
      admin.rpc("pengirim_cadangan_sms"),
      admin.rpc("penjadwal_jadwal"),
      admin.rpc("penjadwal_tick", {}),
    ];
    for (const r of await Promise.all(calls)) expect(r.error?.code).toBe("42501");
    const { error } = await admin.from("penjadwal_kecuali_uji").select("awalan");
    expect(error?.code).toBe("42501");
  });

  it("cron.job memuat jadwal */5 * * * * ke penjadwal dengan rahasia dari Vault", async () => {
    const { data, error } = await service.rpc("penjadwal_jadwal");
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const j = data![0]!;
    expect(j).toMatchObject({
      jobname: "uniair-penjadwal",
      schedule: "*/5 * * * *",
      active: true,
      rahasia_ada: true,
    });
    expect(j.command).toContain("https://gnqzneoetfwjdekwobgk.supabase.co/functions/v1/penjadwal");
    expect(j.command).toContain("vault.decrypted_secrets");
    expect(j.command).toContain("'penjadwal_secret'");
  });
});
