// Uji keamanan Tahap 5 lewat API sungguhan, untuk butir spec yang belum punya uji di Tahap 1-4:
// - hak akses antar vendor dengan koordinator vendor kedua (akun dan vendor sementara);
// - batas OTP yang belum diuji: kode berlaku 5 menit, sesi 24 jam untuk satu resi;
// - Edge Function publik dan staf menolak tanpa token, sesi, rahasia, atau JWT;
// - skema `net` (pg_net, berisi antrean permintaan cron) tidak terjangkau lewat Data API.
// Resi uji RS-CONTOH-UJI-T5K-* (is_sample) didaftarkan di penjadwal_kecuali_uji agar cron tidak
// menyentuhnya. Akun, vendor, dan sopir sementara dibuat dengan service role dan dihapus di afterAll.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import type { Laporan } from "@/lib/laporan";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;
const FN = `${url}/functions/v1`;

type Client = SupabaseClient<Database>;
type Akun = { client: Client; id: string; jwt: string };
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

async function login(email: string, sandi = password): Promise<Akun> {
  const client = createClient<Database>(url, anonKey, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password: sandi });
  if (error) throw new Error(`Login ${email} gagal: ${error.message}`);
  return { client, id: data.user.id, jwt: data.session.access_token };
}

const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T5K-${STAMP}-`;
const VENDOR_KEDUA = `Vendor Uji T5K ${STAMP}`;
const EMAIL_KEDUA = `vendor.uji-t5k-${STAMP}@example.com`;
// +62800 bukan prefiks seluler sungguhan; 7 digit terakhir waktu agar unik.
const HP_KEDUA = [1, 2].map((n) => `+6280${n}${String(STAMP).slice(-7)}`);
const JAM = 3600_000;

let admin: Akun, csA: Akun, vendorSatu: Akun, vendorKedua: Akun;
let vendorSatuId: string, vendorKeduaId: string, sopirVendorSatu: string, sopirUniair: string;
let userKedua: string | null = null;
const sopirKedua: string[] = [];
const ids: Record<string, string> = {};

/** Tanggal WIB (YYYY-MM-DD) n hari dari sekarang. */
const tanggalWib = (n = 0) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(
    new Date(Date.now() + n * 24 * JAM),
  );

async function resi(
  key: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]>,
): Promise<string> {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: `PT Uji Keamanan ${key}`,
      alamat: "Jl. Uji Keamanan 5",
      jumlah_koli: 1,
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
  return data.id;
}

const idVendor = async (nama: string) =>
  (await service.from("vendors").select("id").eq("nama", nama).single()).data!.id;
const idSopir = async (hp: string) =>
  (await service.from("drivers").select("id").eq("hp", hp).single()).data!.id;
const idProfil = async (email: string) =>
  (await service.from("profiles").select("id").eq("email", email).single()).data!.id;

/** no_resi uji (tanpa PREFIX) yang terlihat oleh klien pada tabel/view. */
async function resiTerlihat(c: Client, sumber: "shipments" | "antrean_pod"): Promise<string[]> {
  const { data, error } =
    sumber === "shipments"
      ? await c.from("shipments").select("no_resi").like("no_resi", `${PREFIX}%`)
      : await c.from("antrean_pod").select("no_resi").like("no_resi", `${PREFIX}%`);
  if (error) throw error;
  return (data ?? []).map((r) => (r.no_resi ?? "").slice(PREFIX.length)).sort();
}

type Jawaban = { status: number; body: Record<string, unknown> };

async function panggil(
  fungsi: string,
  init: { body?: unknown; headers?: Record<string, string>; query?: string } = {},
): Promise<Jawaban> {
  const res = await fetch(`${FN}/${fungsi}${init.query ?? ""}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey, ...init.headers },
    body: init.body === undefined ? null : JSON.stringify(init.body),
  });
  const teks = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(teks) as Record<string, unknown>;
  } catch {
    body = { teks };
  }
  return { status: res.status, body };
}

const sopir = (aksi: string, body: unknown) => panggil("sopir", { query: `?aksi=${aksi}`, body });

async function otpTerakhir(shipmentId: string): Promise<string> {
  const { data, error } = await service
    .from("messages_outbox")
    .select("isi")
    .eq("shipment_id", shipmentId)
    .eq("templat", "otp")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (error) throw error;
  return /: (\d{6})\./.exec(data.isi)![1]!;
}

beforeAll(async () => {
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  [admin, csA, vendorSatu] = await Promise.all([
    login("admin.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);
  vendorSatuId = await idVendor("PT Contoh Angkut Satu");
  sopirVendorSatu = await idSopir("+628000000003");
  sopirUniair = await idSopir("+628000000001");
  const csB = await idProfil("cs.b.contoh@example.com");

  // Vendor kedua sementara (bukan vendor contoh Dua): penjadwal hanya membuat tugas vendor untuk
  // resi bersopir vendor ini, dan semua resinya resi uji yang dikecualikan dari cron.
  const v = await service.from("vendors").insert({ nama: VENDOR_KEDUA }).select("id").single();
  if (v.error) throw v.error;
  vendorKeduaId = v.data.id;
  for (const [i, hp] of HP_KEDUA.entries()) {
    const d = await service
      .from("drivers")
      .insert({ nama: `Sopir Uji T5K ${i + 1}`, hp, vendor_id: vendorKeduaId })
      .select("id")
      .single();
    if (d.error) throw d.error;
    sopirKedua.push(d.data.id);
  }
  // Koordinator vendor kedua: sandi acak hanya di memori proses uji.
  const sandi = `${crypto.randomUUID()}Aa1!`;
  const u = await service.auth.admin.createUser({
    email: EMAIL_KEDUA,
    password: sandi,
    email_confirm: true,
    user_metadata: { nama: "Koordinator Vendor Uji T5K" },
  });
  if (u.error) throw u.error;
  userKedua = u.data.user.id;
  const p = await service
    .from("profiles")
    .update({ nama: "Koordinator Vendor Uji T5K", vendor_id: vendorKeduaId })
    .eq("id", userKedua);
  if (p.error) throw p.error;
  const r = await service
    .from("user_roles")
    .insert({ user_id: userKedua, role: "vendor_koordinator" });
  if (r.error) throw r.error;
  vendorKedua = await login(EMAIL_KEDUA, sandi);

  const tiba = new Date(Date.now() - 2 * JAM).toISOString();
  await resi("V1", {
    cs_id: csA.id,
    driver_id: sopirVendorSatu,
    vendor_id: vendorSatuId,
    arrival_at: tiba,
  });
  await resi("V2", {
    cs_id: csB,
    driver_id: sopirKedua[0]!,
    vendor_id: vendorKeduaId,
    arrival_at: tiba,
  });
  await resi("OTP", { cs_id: csA.id, driver_id: sopirUniair });
});

afterAll(async () => {
  const galat: string[] = [];
  // Outbox (OTP simulasi) dulu: FK set null saat resi dihapus.
  const sids = Object.values(ids);
  if (sids.length) {
    const o = await service.from("messages_outbox").delete().in("shipment_id", sids);
    if (o.error) galat.push(`outbox: ${o.error.message}`);
  }
  // Resi uji (tautan, OTP, sesi ikut terhapus lewat cascade).
  const s = await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  if (s.error) {
    console.error("Gagal menghapus resi uji T5K:", s.error.message);
    throw s.error;
  }
  if (userKedua) {
    const t = await service.from("tasks").delete().eq("assigned_user", userKedua);
    if (t.error) galat.push(`tugas: ${t.error.message}`);
    const l = await service.from("rate_limits").delete().like("kunci", `%${userKedua}%`);
    if (l.error) galat.push(`rate_limits: ${l.error.message}`);
    // profiles dan user_roles ikut terhapus (on delete cascade).
    const d = await service.auth.admin.deleteUser(userKedua);
    if (d.error) galat.push(`akun: ${d.error.message}`);
  }
  if (sopirKedua.length) {
    const d = await service.from("drivers").delete().in("id", sopirKedua);
    if (d.error) galat.push(`sopir: ${d.error.message}`);
  }
  const v = await service.from("vendors").delete().eq("nama", VENDOR_KEDUA);
  if (v.error) galat.push(`vendor: ${v.error.message}`);
  const k = await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
  if (k.error) galat.push(`penjadwal_kecuali_uji: ${k.error.message}`);
  if (galat.length) {
    console.error("Pembersihan uji T5K tidak lengkap:", galat.join("; "));
    throw new Error(galat.join("; "));
  }
});

describe("Hak akses antar vendor (koordinator vendor kedua)", () => {
  it("setiap koordinator hanya melihat resi vendornya, di tabel resi dan di antrean", async () => {
    for (const sumber of ["shipments", "antrean_pod"] as const) {
      expect(await resiTerlihat(vendorSatu.client, sumber)).toEqual(["V1"]);
      expect(await resiTerlihat(vendorKedua.client, sumber)).toEqual(["V2"]);
    }
    // Permintaan langsung per id resi vendor lain tidak mengembalikan apa pun.
    const { data } = await vendorKedua.client.from("shipments").select("id").eq("id", ids["V1"]!);
    expect(data).toEqual([]);
  });

  it("sopir, vendor, dan profil vendor lain tidak terbaca", async () => {
    const { data: d2 } = await vendorKedua.client.from("drivers").select("id");
    expect(d2!.map((d) => d.id).sort()).toEqual([...sopirKedua].sort());
    const { data: d1 } = await vendorSatu.client.from("drivers").select("id").in("id", sopirKedua);
    expect(d1).toEqual([]);
    const { data: v2 } = await vendorKedua.client.from("vendors").select("id");
    expect(v2).toEqual([{ id: vendorKeduaId }]);
    const { data: v1 } = await vendorSatu.client.from("vendors").select("id");
    expect(v1).toEqual([{ id: vendorSatuId }]);
    const { data: p2 } = await vendorKedua.client.from("profiles").select("email");
    expect(p2).toEqual([{ email: EMAIL_KEDUA }]);
  });

  it("ganti sopir: resi vendor lain dan sopir vendor lain ditolak; resi sendiri berhasil", async () => {
    const silang = [
      [vendorKedua, ids["V1"]!, sopirKedua[1]!, /tidak berhak/],
      [vendorSatu, ids["V2"]!, sopirVendorSatu, /tidak berhak/],
      [vendorKedua, ids["V2"]!, sopirVendorSatu, /vendor Anda/],
    ] as const;
    for (const [akun, resiId, sopirId, pesan] of silang) {
      const { error } = await akun.client.rpc("ganti_sopir", {
        _shipment_id: resiId,
        _driver_id: sopirId,
      });
      expect(error?.code).toBe("42501");
      expect(error?.message).toMatch(pesan);
    }
    const { data: tetap } = await service
      .from("shipments")
      .select("no_resi, driver_id")
      .in("id", [ids["V1"]!, ids["V2"]!])
      .order("no_resi");
    expect(tetap!.map((s) => s.driver_id)).toEqual([sopirVendorSatu, sopirKedua[0]]);
    // Kontrol positif: akun vendor kedua memang berfungsi untuk resinya sendiri.
    const ok = await vendorKedua.client.rpc("ganti_sopir", {
      _shipment_id: ids["V2"]!,
      _driver_id: sopirKedua[1]!,
    });
    expect(ok.error).toBeNull();
  });

  it("laporan_pod: koordinator vendor kedua hanya mendapat resinya; saringan vendor lain kosong", async () => {
    const periode = { _dari: tanggalWib(-2), _sampai: tanggalWib(0) };
    const { data, error } = await vendorKedua.client.rpc("laporan_pod", periode);
    expect(error).toBeNull();
    const l = data as unknown as Laporan;
    expect(l.cs_tersembunyi).toBe(true);
    expect(l.baris.map((b) => b.no_resi)).toEqual([PREFIX + "V2"]);
    expect(l.baris[0]!.cs_nama).toBeNull();
    const lain = await vendorKedua.client.rpc("laporan_pod", {
      ...periode,
      _vendor_id: vendorSatuId,
    });
    expect((lain.data as unknown as Laporan).jumlah_resi).toBe(0);
    const satu = await vendorSatu.client.rpc("laporan_pod", periode);
    const barisSatu = (satu.data as unknown as Laporan).baris.map((b) => b.no_resi);
    expect(barisSatu).toContain(PREFIX + "V1");
    expect(barisSatu).not.toContain(PREFIX + "V2");
  });
});

describe("Batas OTP dan sesi sopir", () => {
  let token: string;

  beforeAll(async () => {
    const r = await panggil("tautan-sopir", {
      headers: { Authorization: `Bearer ${admin.jwt}` },
      body: { shipment_id: ids["OTP"], ulang: false },
    });
    expect(r.status).toBe(200);
    token = String(r.body["url"]).split("/p/")[1]!;
  });

  it("kode OTP berlaku 5 menit; kode yang lewat waktu ditolak walau benar", async () => {
    const kirim = await sopir("kirim_otp", { token });
    expect(kirim.status).toBe(200);
    expect(kirim.body["berlaku_detik"]).toBe(300);
    const { data: c } = await service
      .from("otp_challenges")
      .select("id, created_at, expires_at, pod_upload_links!inner(shipment_id)")
      .eq("pod_upload_links.shipment_id", ids["OTP"]!)
      .is("consumed_at", null)
      .single();
    const umur = Date.parse(c!.expires_at) - Date.parse(c!.created_at);
    expect(Math.abs(umur - 300_000)).toBeLessThan(2_000);

    const kode = await otpTerakhir(ids["OTP"]!);
    const lewat = await service
      .from("otp_challenges")
      .update({ expires_at: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", c!.id);
    expect(lewat.error).toBeNull();
    const r = await sopir("cek_otp", { token, kode });
    expect(r.status).toBe(400);
    expect(r.body["kode"]).toBe("kode_kedaluwarsa");
    expect(r.body["sesi"]).toBeUndefined();
  });

  it("sesi berlaku 24 jam, hanya untuk satu resi, dan ditolak setelah lewat waktu", async () => {
    expect((await sopir("kirim_otp", { token })).status).toBe(200);
    const masuk = await sopir("cek_otp", { token, kode: await otpTerakhir(ids["OTP"]!) });
    expect(masuk.status).toBe(200);
    const sesi = String(masuk.body["sesi"]);
    const sisa = Date.parse(String(masuk.body["expires_at"])) - Date.now();
    expect(Math.abs(sisa - 24 * JAM)).toBeLessThan(5 * 60_000);

    const st = await sopir("status", { sesi });
    expect(st.status).toBe(200);
    expect((st.body["resi"] as Record<string, unknown>)["no_resi"]).toBe(PREFIX + "OTP");
    const { data: sesiDb } = await service
      .from("driver_sessions")
      .select("id, shipment_id")
      .eq("shipment_id", ids["OTP"]!);
    expect(sesiDb).toHaveLength(1);

    const habis = await service
      .from("driver_sessions")
      .update({ expires_at: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", sesiDb![0]!.id);
    expect(habis.error).toBeNull();
    const r = await sopir("status", { sesi });
    expect(r.status).toBe(401);
    expect(r.body["kode"]).toBe("sesi_habis");
    expect(r.body["resi"]).toBeUndefined();
  });
});

describe("Edge Function menolak tanpa token, sesi, rahasia, atau JWT", () => {
  it("sopir: tanpa token atau sesi tidak mendapat data resi", async () => {
    const tanpaToken = { kode: "tautan_tidak_berlaku" };
    for (const aksi of ["buka", "kirim_otp", "cek_otp"]) {
      const r = await sopir(aksi, {});
      expect(r.status).toBe(404);
      expect(r.body).toMatchObject(tanpaToken);
    }
    for (const aksi of ["status", "kirim"]) {
      const r = await sopir(aksi, {});
      expect(r.status).toBe(401);
      expect(r.body["kode"]).toBe("sesi_habis");
    }
    const unggah = await panggil("sopir", { query: "?aksi=unggah", body: {} });
    expect(unggah.status).toBe(401);
    for (const r of [unggah]) expect(r.body["resi"]).toBeUndefined();
  });

  it("penjadwal: tanpa Authorization atau dengan rahasia salah ditolak 401", async () => {
    for (const headers of [{}, { Authorization: "Bearer salah" }, { Authorization: anonKey }]) {
      const r = await panggil("penjadwal", { headers, body: {} });
      expect(r.status).toBe(401);
    }
  });

  it("fungsi staf tanpa JWT ditolak 401", async () => {
    for (const [fungsi, query] of [
      ["pod-staf", "?aksi=foto"],
      ["tautan-sopir", ""],
      ["admin-invite-user", ""],
    ] as const) {
      const r = await panggil(fungsi, { query, body: {} });
      expect(r.status).toBe(401);
    }
  });
});

describe("Skema net (pg_net) tidak terjangkau lewat Data API", () => {
  it("anon dan pengguna masuk mendapat PGRST106 untuk tabel dan fungsi net", async () => {
    for (const auth of [anonKey, csA.jwt]) {
      const headers = { apikey: anonKey, Authorization: `Bearer ${auth}` };
      for (const tabel of ["http_request_queue", "_http_response"]) {
        const res = await fetch(`${url}/rest/v1/${tabel}?select=id&limit=1`, {
          headers: { ...headers, "Accept-Profile": "net" },
        });
        expect(res.status).toBe(406);
        expect(((await res.json()) as { code: string }).code).toBe("PGRST106");
      }
      const rpc = await fetch(`${url}/rest/v1/rpc/http_post`, {
        method: "POST",
        headers: { ...headers, "Content-Profile": "net", "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.invalid" }),
      });
      expect(rpc.status).toBe(406);
    }
  });
});
