// Uji Tahap 2 lewat Edge Function sungguhan: tautan sopir, OTP, sesi, unggah, dan kiriman
// idempoten. Memakai resi uji sementara (RS-CONTOH-UJI-T2-*) yang dihapus di akhir.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;
const FN = `${url}/functions/v1`;

type Client = SupabaseClient<Database>;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

async function login(email: string): Promise<{ client: Client; jwt: string }> {
  const client = createClient<Database>(url, anonKey, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { client, jwt: data.session.access_token };
}

type Jawaban = { status: number; body: Record<string, unknown> };

async function sopir(aksi: string, body: unknown): Promise<Jawaban> {
  const res = await fetch(`${FN}/sopir?aksi=${aksi}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function unggah(
  sesi: string,
  kiriman: string,
  halaman: number,
  bytes: Uint8Array,
  type = "image/jpeg",
) {
  const res = await fetch(`${FN}/sopir?aksi=unggah`, {
    method: "POST",
    headers: {
      "Content-Type": type,
      apikey: anonKey,
      "x-sesi": sesi,
      "x-kiriman": kiriman,
      "x-halaman": String(halaman),
    },
    body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function tautan(jwt: string, shipmentId: string, ulang = false): Promise<Jawaban> {
  const res = await fetch(`${FN}/tautan-sopir`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify({ shipment_id: shipmentId, ulang }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const tokenDari = (u: unknown) => String(u).split("/p/")[1]!;

async function otpTerakhir(shipmentId: string): Promise<string> {
  const { data } = await service
    .from("messages_outbox")
    .select("isi")
    .eq("shipment_id", shipmentId)
    .eq("templat", "otp")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  return /: (\d{6})\./.exec(data!.isi)![1]!;
}

async function masuk(token: string, shipmentId: string): Promise<string> {
  expect((await sopir("kirim_otp", { token })).status).toBe(200);
  const r = await sopir("cek_otp", { token, kode: await otpTerakhir(shipmentId) });
  expect(r.status).toBe(200);
  return String(r.body["sesi"]);
}

// JPEG 1x1 minimal yang valid.
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

const STAMP = Date.now();
const resi = (n: string) => `RS-CONTOH-UJI-T2-${STAMP}-${n}`;
const ids: Record<string, string> = {};
let admin: { client: Client; jwt: string };
let csA: { client: Client; jwt: string };
let csB: { client: Client; jwt: string };
let vendor: { client: Client; jwt: string };

async function buatResi(
  key: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]> = {},
) {
  const { data: cs } = await service
    .from("profiles")
    .select("id")
    .eq("email", "cs.a.contoh@example.com")
    .single();
  const { data: drv } = await service
    .from("drivers")
    .select("id")
    .eq("hp", "+628000000001")
    .single();
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: resi(key),
      customer: "PT Uji Sopir",
      alamat: "Jl. Uji Sopir 2",
      jumlah_koli: 3,
      driver_id: drv!.id,
      cs_id: cs!.id,
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
  return data.id;
}

beforeAll(async () => {
  // Putaran cron sungguhan (penjadwal tiap 5 menit) tidak menyentuh resi uji ini selama uji berjalan.
  const kecuali = await service
    .from("penjadwal_kecuali_uji")
    .insert({ awalan: `RS-CONTOH-UJI-T2-${STAMP}-` });
  if (kecuali.error) throw kecuali.error;
  [admin, csA, csB, vendor] = await Promise.all([
    login("admin.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("cs.b.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);
  // Pembatas laju per IP dipakai bersama semua uji dari mesin ini.
  await service.from("rate_limits").delete().like("kunci", "otp_ip:%");
  for (const k of ["utama", "cabut", "kedaluwarsa", "versi", "otp", "lewat"]) await buatResi(k);
});

afterAll(async () => {
  // Outbox dihapus sebelum resi (shipment_id menjadi null saat resi dihapus).
  for (const id of Object.values(ids)) {
    await service.from("messages_outbox").delete().eq("shipment_id", id);
  }
  // Resi dihapus dulu (pods/pod_files ikut terhapus): foto yang masih tercatat dilindungi trigger
  // storage pod_photos_lindungi_tercatat dan tidak bisa dihapus.
  await service.from("shipments").delete().like("no_resi", `RS-CONTOH-UJI-T2-${STAMP}-%`);
  for (const id of Object.values(ids)) {
    const { data: files } = await service.storage.from("pod-photos").list(id);
    for (const folder of files ?? []) {
      const { data: inner } = await service.storage.from("pod-photos").list(`${id}/${folder.name}`);
      const paths = (inner ?? []).map((f) => `${id}/${folder.name}/${f.name}`);
      if (paths.length) await service.storage.from("pod-photos").remove(paths);
    }
  }
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", `RS-CONTOH-UJI-T2-${STAMP}-`);
});

describe("Selesai bila: tautan kedaluwarsa atau dicabut ditolak", () => {
  it("tautan aktif bisa dibuka; jawaban hanya menyebut nomor yang disamarkan", async () => {
    const t = await tautan(csA.jwt, ids["cabut"]!);
    expect(t.status).toBe(200);
    const r = await sopir("buka", { token: tokenDari(t.body["url"]) });
    expect(r).toEqual({ status: 200, body: { ok: true, tujuan: "nomor berakhiran 0001" } });
  });

  it("tautan yang dicabut ditolak, dan sesi yang sudah ada ikut berakhir", async () => {
    const token = tokenDari((await tautan(csA.jwt, ids["cabut"]!)).body["url"]);
    const sesi = await masuk(token, ids["cabut"]!);
    expect((await sopir("status", { sesi })).status).toBe(200);

    const { error } = await csA.client.rpc("cabut_tautan_sopir", { _shipment_id: ids["cabut"]! });
    expect(error).toBeNull();

    const r = await sopir("buka", { token });
    expect(r.status).toBe(404);
    expect(r.body["kode"]).toBe("tautan_tidak_berlaku");
    expect((await sopir("status", { sesi })).status).toBe(401);
    expect((await sopir("kirim_otp", { token })).status).toBe(404);
  });

  it("tautan lewat 7 hari setelah arrival ditolak", async () => {
    const token = tokenDari((await tautan(admin.jwt, ids["kedaluwarsa"]!)).body["url"]);
    expect((await sopir("buka", { token })).status).toBe(200);
    await service
      .from("shipments")
      .update({ arrival_at: new Date(Date.now() - 8 * 86400_000).toISOString() })
      .eq("id", ids["kedaluwarsa"]!);
    const r = await sopir("buka", { token });
    expect(r.status).toBe(404);
    expect(r.body["kode"]).toBe("tautan_tidak_berlaku");
  });

  it("tautan dengan expires_at lewat ditolak", async () => {
    const token = tokenDari((await tautan(admin.jwt, ids["lewat"]!)).body["url"]);
    await service
      .from("pod_upload_links")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("shipment_id", ids["lewat"]!)
      .eq("status", "aktif");
    expect((await sopir("buka", { token })).status).toBe(404);
  });

  it("terbitkan ulang menaikkan versi: token lama ditolak, token baru berlaku", async () => {
    const lama = tokenDari((await tautan(admin.jwt, ids["versi"]!)).body["url"]);
    const baru = await tautan(admin.jwt, ids["versi"]!, true);
    expect(baru.body["versi"]).toBe(2);
    expect((await sopir("buka", { token: lama })).status).toBe(404);
    expect((await sopir("buka", { token: tokenDari(baru.body["url"]) })).status).toBe(200);
  });

  it("token palsu atau rusak mendapat jawaban yang sama persis dengan tautan dicabut", async () => {
    const asli = tokenDari((await tautan(admin.jwt, ids["versi"]!)).body["url"]);
    const [id, versi, mac] = asli.split(".");
    // MAC diubah di karakter pertama (6 bit penuh dari byte pertama), jadi selalu berbeda dari MAC
    // asli. Mengganti dua karakter terakhir dengan "AA" sama dengan token asli bila byte terakhir MAC
    // kebetulan 0x00 (peluang 1/256), dan pernah membuat uji ini gagal palsu.
    const macPalsu = `${mac![0] === "A" ? "B" : "A"}${mac!.slice(1)}`;
    expect(macPalsu).not.toBe(mac);
    const palsu = [`${id}.${versi}.${macPalsu}`, `${id}.9.${mac}`, "abc", ""];
    const dicabut = await sopir("buka", {
      token: "AAAAAAAAAAAAAAAAAAAAAA.1.AAAAAAAAAAAAAAAAAAAAAA",
    });
    for (const token of palsu) expect(await sopir("buka", { token })).toEqual(dicabut);
  });
});

describe("OTP", () => {
  it("kode salah mengurangi sisa percobaan; 5 kali salah membuat kode hangus", async () => {
    const token = tokenDari((await tautan(admin.jwt, ids["otp"]!)).body["url"]);
    expect((await sopir("kirim_otp", { token })).status).toBe(200);
    const benar = await otpTerakhir(ids["otp"]!);
    const salah = benar === "000000" ? "111111" : "000000";
    const r1 = await sopir("cek_otp", { token, kode: salah });
    expect(r1.body).toMatchObject({ kode: "kode_salah", sisa: 4 });
    for (let i = 0; i < 3; i++) await sopir("cek_otp", { token, kode: salah });
    expect((await sopir("cek_otp", { token, kode: salah })).body["kode"]).toBe("terlalu_banyak");
    // Kode benar pun ditolak setelah kode hangus.
    expect((await sopir("cek_otp", { token, kode: benar })).body["kode"]).toBe("kode_kedaluwarsa");
  });

  it("maksimal 3 kirim kode per jam per tautan", async () => {
    const token = tokenDari((await tautan(admin.jwt, ids["otp"]!)).body["url"]);
    // Satu kode sudah dikirim pada uji sebelumnya.
    expect((await sopir("kirim_otp", { token })).status).toBe(200);
    expect((await sopir("kirim_otp", { token })).status).toBe(200);
    const r = await sopir("kirim_otp", { token });
    expect(r.status).toBe(429);
    expect(r.body["kode"]).toBe("batas_kirim");
  });

  it("OTP disimpan sebagai hash, bukan kode asli", async () => {
    const { data } = await service
      .from("otp_challenges")
      .select("code_hash, link_id, pod_upload_links!inner(shipment_id)")
      .eq("pod_upload_links.shipment_id", ids["otp"]!);
    const kode = await otpTerakhir(ids["otp"]!);
    expect(data!.length).toBeGreaterThan(0);
    for (const c of data!) expect(c.code_hash).not.toContain(kode);
  });
});

describe("Unggah dan kiriman POD", () => {
  let token: string;
  let sesi: string;
  const kiriman = crypto.randomUUID();

  beforeAll(async () => {
    token = tokenDari((await tautan(csA.jwt, ids["utama"]!)).body["url"]);
    sesi = await masuk(token, ids["utama"]!);
  });

  it("status hanya berisi data yang boleh dilihat sopir", async () => {
    const r = await sopir("status", { sesi });
    expect(Object.keys(r.body["resi"] as object).sort()).toEqual(
      [
        "alamat",
        "arrival_at",
        "boleh_unggah",
        "jumlah_koli",
        "kiriman_terakhir",
        "no_resi",
        "original_deadline",
        "original_diterima_at",
        "original_status",
        "penerima",
        "photo_status",
        "vendor",
      ].sort(),
    );
  });

  it("file yang bukan JPEG ditolak walau header mengaku JPEG", async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect((await unggah(sesi, kiriman, 1, png)).status).toBe(415);
    expect((await unggah(sesi, kiriman, 1, JPEG, "image/png")).status).toBe(415);
  });

  it("sesi palsu tidak bisa mengunggah", async () => {
    expect((await unggah("palsu", kiriman, 1, JPEG)).status).toBe(401);
  });

  it("kiriman tanpa cap dan tanpa alasan ditolak", async () => {
    expect((await unggah(sesi, kiriman, 1, JPEG)).status).toBe(200);
    const r = await sopir("kirim", {
      sesi,
      kiriman,
      nama_penerima: "Budi",
      cap_ok: false,
      cap_tidak_tersedia: false,
      halaman: [{ halaman: 1, sumber: "kamera" }],
    });
    expect(r.status).toBe(400);
  });

  it("kiriman yang sama dikirim berkali-kali (paralel dan berurutan) tersimpan tepat satu kali", async () => {
    expect((await unggah(sesi, kiriman, 2, JPEG)).status).toBe(200);
    const payload = {
      sesi,
      kiriman,
      nama_penerima: "Budi Penerima",
      catatan: "1 koli penyok",
      cap_ok: true,
      cap_tidak_tersedia: false,
      lokasi: { lat: -6.2, lng: 106.8, akurasi: 12 },
      halaman: [
        { halaman: 1, sumber: "kamera", peringatan: ["buram"] },
        { halaman: 2, sumber: "galeri" },
      ],
    };
    const hasil = await Promise.all([1, 2, 3].map(() => sopir("kirim", payload)));
    const ulang = await sopir("kirim", payload);
    for (const r of [...hasil, ulang]) expect(r.status).toBe(200);
    expect(hasil.filter((r) => r.body["ulang"] === false)).toHaveLength(1);
    expect(ulang.body["ulang"]).toBe(true);

    const { data: pods } = await service
      .from("pods")
      .select("id, versi, sumber, nama_penerima, link_id, pod_files(halaman, sumber, peringatan)")
      .eq("shipment_id", ids["utama"]!);
    expect(pods).toHaveLength(1);
    expect(pods![0]).toMatchObject({ versi: 1, sumber: "galeri", nama_penerima: "Budi Penerima" });
    expect(pods![0]!.pod_files.sort((a, b) => a.halaman - b.halaman)).toEqual([
      { halaman: 1, sumber: "kamera", peringatan: ["buram"] },
      { halaman: 2, sumber: "galeri", peringatan: [] },
    ]);
    const { data: s } = await service
      .from("shipments")
      .select("photo_status")
      .eq("id", ids["utama"]!)
      .single();
    expect(s!.photo_status).toBe("MENUNGGU_VERIFIKASI");
  });

  it("kiriman kedua saat masih menunggu verifikasi ditolak", async () => {
    const r = await unggah(sesi, crypto.randomUUID(), 1, JPEG);
    expect(r.status).toBe(409);
    expect(r.body["kode"]).toBe("sudah_terkirim");
  });

  it("audit log mencatat kiriman dengan tautan pelakunya", async () => {
    const { data: link } = await service
      .from("pod_upload_links")
      .select("id")
      .eq("shipment_id", ids["utama"]!)
      .eq("status", "aktif")
      .single();
    const { data } = await service
      .from("audit_logs")
      .select("aksi, entitas, actor_link_id")
      .eq("entitas", "pods")
      .eq("actor_link_id", link!.id);
    expect(data).toEqual([{ aksi: "insert", entitas: "pods", actor_link_id: link!.id }]);
  });
});

describe("Hak akses", () => {
  it("cs B tidak bisa menerbitkan tautan untuk resi cs A", async () => {
    expect((await tautan(csB.jwt, ids["utama"]!)).status).toBe(403);
    const { error } = await csB.client.rpc("cabut_tautan_sopir", { _shipment_id: ids["utama"]! });
    expect(error?.code).toBe("42501");
  });

  it("vendor_koordinator tidak bisa menerbitkan tautan", async () => {
    expect((await tautan(vendor.jwt, ids["utama"]!)).status).toBe(403);
  });

  it("tanpa login tidak bisa menerbitkan tautan", async () => {
    const res = await fetch(`${FN}/tautan-sopir`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: anonKey },
      body: JSON.stringify({ shipment_id: ids["utama"] }),
    });
    expect(res.status).toBe(401);
  });

  it("fungsi sopir_* tidak bisa dipanggil langsung oleh anon maupun staf", async () => {
    const anon = createClient<Database>(url, anonKey, opts);
    for (const c of [anon, admin.client]) {
      const { error } = await c.rpc("sopir_status", { _session_hash: "x" });
      expect(error?.code).toBe("42501");
    }
  });

  it("foto POD tidak bisa dibaca langsung dari storage oleh anon maupun staf", async () => {
    const { data: f } = await service
      .from("pod_files")
      .select("storage_path, pods!inner(shipment_id)")
      .eq("pods.shipment_id", ids["utama"]!)
      .limit(1)
      .single();
    const anon = createClient<Database>(url, anonKey, opts);
    for (const c of [anon, csA.client]) {
      const { data } = await c.storage.from("pod-photos").download(f!.storage_path);
      expect(data).toBeNull();
    }
  });

  it("tabel OTP dan sesi sopir tidak terbaca oleh staf", async () => {
    for (const t of ["otp_challenges", "driver_sessions"] as const) {
      const { data } = await admin.client.from(t).select("id").limit(1);
      expect(data ?? []).toEqual([]);
    }
  });
});
