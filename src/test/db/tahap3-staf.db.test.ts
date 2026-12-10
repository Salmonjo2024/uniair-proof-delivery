// Uji Tahap 3 Edge Function `pod-staf` lewat API Supabase sungguhan: foto POD lewat signed URL,
// bukti pengganti cap, unggah atas nama sopir, ditambah perbaikan review Task 1 (pengecualian
// ditutup saat POD ditolak, tautan_aktif dan expires_at, antrean_pod untuk service_role).
// POD sopir dibuat lewat Edge Function `sopir` seperti sopir sungguhan. Resi uji sementara
// (RS-CONTOH-UJI-T3S-*) beserta objek storage dan outbox dihapus di akhir.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;
const FN = `${url}/functions/v1`;

type Client = SupabaseClient<Database>;
type Akun = { client: Client; jwt: string; id: string };
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

async function login(email: string): Promise<Akun> {
  const client = createClient<Database>(url, anonKey, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { client, jwt: data.session.access_token, id: data.user.id };
}

type Jawaban = { status: number; body: Record<string, unknown> };

// JPEG 1x1 minimal yang valid.
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

// ---------------------------------------------------------------- pod-staf
async function stafJson(akun: Akun | null, aksi: string, body: unknown): Promise<Jawaban> {
  const res = await fetch(`${FN}/pod-staf?aksi=${aksi}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      ...(akun ? { Authorization: `Bearer ${akun.jwt}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function stafFile(
  akun: Akun,
  aksi: "bukti" | "unggah",
  headers: Record<string, string>,
  bytes: Uint8Array = JPEG,
  contentType = "image/jpeg",
): Promise<Jawaban> {
  const res = await fetch(`${FN}/pod-staf?aksi=${aksi}`, {
    method: "POST",
    headers: {
      "Content-Type": contentType,
      apikey: anonKey,
      Authorization: `Bearer ${akun.jwt}`,
      ...headers,
    },
    body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function unggahAtasNama(akun: Akun, key: string, kiriman: string, halaman: number) {
  return stafFile(akun, "unggah", {
    "x-shipment": ids[key]!,
    "x-kiriman": kiriman,
    "x-halaman": String(halaman),
  });
}

async function kirimAtasNama(akun: Akun, key: string, kiriman: string, extra: object = {}) {
  return stafJson(akun, "kirim", {
    shipment_id: ids[key],
    kiriman,
    nama_penerima: "Penerima Atas Nama",
    cap_ok: true,
    cap_tidak_tersedia: false,
    halaman: [{ halaman: 1 }],
    ...extra,
  });
}

// ---------------------------------------------------------------- sopir (membuat POD sungguhan)
async function sopir(aksi: string, body: unknown): Promise<Jawaban> {
  const res = await fetch(`${FN}/sopir?aksi=${aksi}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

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

// Sopir mengirim POD satu halaman: tautan (JWT admin), OTP dari outbox, unggah, kirim.
async function kirimPodSopir(key: string) {
  const id = ids[key]!;
  const t = await fetch(`${FN}/tautan-sopir`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${admin.jwt}`,
    },
    body: JSON.stringify({ shipment_id: id }),
  });
  const token = String(((await t.json()) as { url: string }).url).split("/p/")[1]!;
  expect((await sopir("kirim_otp", { token })).status).toBe(200);
  const masuk = await sopir("cek_otp", { token, kode: await otpTerakhir(id) });
  const sesi = String(masuk.body["sesi"]);
  const kiriman = crypto.randomUUID();
  const up = await fetch(`${FN}/sopir?aksi=unggah`, {
    method: "POST",
    headers: {
      "Content-Type": "image/jpeg",
      apikey: anonKey,
      "x-sesi": sesi,
      "x-kiriman": kiriman,
      "x-halaman": "1",
    },
    body: new Blob([JPEG as Uint8Array<ArrayBuffer>]),
  });
  expect(up.status).toBe(200);
  const r = await sopir("kirim", {
    sesi,
    kiriman,
    nama_penerima: "Penerima Uji",
    cap_ok: true,
    cap_tidak_tersedia: false,
    halaman: [{ halaman: 1, sumber: "kamera", peringatan: ["buram"] }],
  });
  expect(r.status).toBe(200);
  const { data } = await service
    .from("pods")
    .select("id")
    .eq("client_submission_id", kiriman)
    .single();
  podIds[key] = data!.id;
  kirimanSopir[key] = kiriman;
}

const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T3S-${STAMP}-`;
const ids: Record<string, string> = {};
const podIds: Record<string, string> = {};
const kirimanSopir: Record<string, string> = {};
let admin: Akun, csA: Akun, csB: Akun, trucking: Akun, vendor: Akun;
let driverUniair: string, driverVendor: string, vendorSatuId: string;
let buktiTercatat: string;

async function buatResi(
  key: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]> = {},
) {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: "PT Uji Staf POD",
      alamat: "Jl. Uji Staf 3",
      jumlah_koli: 1,
      driver_id: driverUniair,
      cs_id: csA.id,
      arrival_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
}

async function shipment(key: string) {
  const { data } = await service.from("shipments").select("*").eq("id", ids[key]!).single();
  return data!;
}

async function hapusFolder(prefix: string) {
  const { data } = await service.storage.from("pod-photos").list(prefix, { limit: 100 });
  for (const item of data ?? []) {
    const p = `${prefix}/${item.name}`;
    if (item.id === null) await hapusFolder(p);
    else await service.storage.from("pod-photos").remove([p]);
  }
}

async function unduhJpeg(signedUrl: unknown): Promise<Uint8Array> {
  const res = await fetch(String(signedUrl));
  expect(res.status).toBe(200);
  return new Uint8Array(await res.arrayBuffer());
}

beforeAll(async () => {
  // Putaran cron sungguhan (penjadwal tiap 5 menit) tidak menyentuh resi uji ini selama uji berjalan.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  [admin, csA, csB, trucking, vendor] = await Promise.all([
    login("admin.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("cs.b.contoh@example.com"),
    login("trucking.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);
  await service.from("rate_limits").delete().like("kunci", "otp_ip:%");

  const { data: v } = await service
    .from("vendors")
    .select("id")
    .eq("nama", "PT Contoh Angkut Satu")
    .single();
  vendorSatuId = v!.id;
  const { data: d } = await service
    .from("drivers")
    .select("id, hp")
    .in("hp", ["+628000000001", "+628000000003"]);
  driverUniair = d!.find((x) => x.hp === "+628000000001")!.id;
  driverVendor = d!.find((x) => x.hp === "+628000000003")!.id;

  await Promise.all([
    buatResi("foto", { driver_id: driverVendor, vendor_id: vendorSatuId }),
    buatResi("kosong"),
    buatResi("atasnama"),
    buatResi("pengecualian"),
  ]);
  await kirimPodSopir("foto");
  await kirimPodSopir("pengecualian");
});

afterAll(async () => {
  // Outbox dihapus sebelum resi (shipment_id menjadi null saat resi dihapus).
  for (const id of Object.values(ids)) {
    await service.from("messages_outbox").delete().eq("shipment_id", id);
  }
  // Resi dihapus dulu (pods/pod_files/stamp_exceptions ikut terhapus): foto yang masih tercatat
  // dilindungi trigger storage pod_photos_lindungi_tercatat dan tidak bisa dihapus.
  await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  for (const id of Object.values(ids)) {
    await hapusFolder(id);
  }
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
});

describe("pod-staf: akses dasar", () => {
  it("tanpa JWT ditolak 401 dan aksi tak dikenal ditolak 400", async () => {
    expect((await stafJson(null, "foto", { pod_id: podIds["foto"] })).status).toBe(401);
    expect((await stafJson(csA, "hapus", {})).status).toBe(400);
  });
});

describe("pod-staf?aksi=foto", () => {
  it("cs pemilik mendapat halaman POD dengan signed URL 300 detik yang mengembalikan JPEG", async () => {
    const r = await stafJson(csA, "foto", { pod_id: podIds["foto"] });
    expect(r.status).toBe(200);
    expect(r.body["expires_in"]).toBe(300);
    expect(r.body["shipment_id"]).toBe(ids["foto"]);
    const pods = r.body["pods"] as Record<string, unknown>[];
    expect(pods).toHaveLength(1);
    expect(pods[0]).toMatchObject({ id: podIds["foto"], versi: 1, sumber: "kamera" });
    const files = pods[0]!["files"] as Record<string, unknown>[];
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({
      halaman: 1,
      sumber: "kamera",
      peringatan: ["buram"],
      ukuran: JPEG.length,
    });
    expect(String(files[0]!["signed_url"])).toMatch(/\/storage\/v1\/object\/sign\/pod-photos\//);
    const isi = await unduhJpeg(files[0]!["signed_url"]);
    expect(Array.from(isi.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(isi.length).toBe(JPEG.length);
  });

  it("{shipment_id} mengembalikan riwayat versi; resi tanpa POD menghasilkan daftar kosong", async () => {
    const r = await stafJson(admin, "foto", { shipment_id: ids["foto"] });
    expect(r.status).toBe(200);
    expect((r.body["pods"] as unknown[]).length).toBe(1);
    const kosong = await stafJson(csA, "foto", { shipment_id: ids["kosong"] });
    expect(kosong.status).toBe(200);
    expect(kosong.body["pods"]).toEqual([]);
  });

  it("cs B dan vendor_koordinator (walau resi milik vendornya) ditolak", async () => {
    for (const a of [csB, vendor]) {
      expect((await stafJson(a, "foto", { pod_id: podIds["foto"] })).status).toBe(403);
      expect((await stafJson(a, "foto", { shipment_id: ids["foto"] })).status).toBe(403);
    }
    // Vendor memang boleh melihat resi ini (antrean), tetapi tidak fotonya.
    const { data } = await vendor.client.from("shipments").select("id").eq("id", ids["foto"]!);
    expect(data).toHaveLength(1);
  });

  it("unduh langsung dari storage oleh staf tetap ditolak", async () => {
    const { data: f } = await service
      .from("pod_files")
      .select("storage_path")
      .eq("pod_id", podIds["foto"]!)
      .single();
    for (const a of [admin, csA, trucking]) {
      const { data } = await a.client.storage.from("pod-photos").download(f!.storage_path);
      expect(data).toBeNull();
      const signed = await a.client.storage
        .from("pod-photos")
        .createSignedUrl(f!.storage_path, 300);
      expect(signed.data).toBeNull();
    }
  });
});

describe("pod-staf?aksi=bukti dan bukti_url", () => {
  let buktiPath: string;
  let exceptionId: string;

  it("bukti non-JPEG atau terlalu besar ditolak", async () => {
    const h = { "x-shipment": ids["pengecualian"]! };
    const png = await stafFile(csA, "bukti", h, PNG);
    expect(png.status).toBe(415);
    expect(png.body["error"]).toBe("Foto harus JPEG.");
    expect((await stafFile(csA, "bukti", h, JPEG, "image/png")).status).toBe(415);
    const besar = new Uint8Array(5 * 1024 * 1024 + 1);
    besar.set([0xff, 0xd8, 0xff]);
    expect((await stafFile(csA, "bukti", h, besar)).status).toBe(413);
    const { data } = await service.storage
      .from("pod-photos")
      .list(`${ids["pengecualian"]}/pengecualian`);
    expect(data ?? []).toEqual([]);
  });

  it("cs B, vendor, dan admin_trucking tidak bisa mengunggah bukti resi cs A", async () => {
    for (const a of [csB, vendor, trucking]) {
      const r = await stafFile(a, "bukti", { "x-shipment": ids["pengecualian"]! });
      expect(r.status).toBe(403);
    }
  });

  it("cs pemilik mengunggah bukti lalu mengajukan pengecualian dengan path itu", async () => {
    const r = await stafFile(csA, "bukti", { "x-shipment": ids["pengecualian"]! });
    expect(r.status).toBe(200);
    buktiPath = String(r.body["path"]);
    buktiTercatat = buktiPath;
    expect(buktiPath).toMatch(
      new RegExp(`^${ids["pengecualian"]}/pengecualian/[0-9a-f-]{36}\\.jpg$`),
    );
    const { data, error } = await csA.client.rpc("ajukan_pengecualian_cap", {
      _pod_id: podIds["pengecualian"]!,
      _alasan: "Customer tidak punya cap",
      _bukti_path: buktiPath,
    });
    expect(error).toBeNull();
    exceptionId = data!;
  });

  it("bukti_url memberi signed URL JPEG untuk staf yang berhak; cs B dan vendor ditolak", async () => {
    const r = await stafJson(csA, "bukti_url", { exception_id: exceptionId });
    expect(r.status).toBe(200);
    expect(r.body["expires_in"]).toBe(300);
    const isi = await unduhJpeg(r.body["signed_url"]);
    expect(Array.from(isi.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    for (const a of [csB, vendor]) {
      expect((await stafJson(a, "bukti_url", { exception_id: exceptionId })).status).toBe(403);
    }
  });

  it("POD ditolak menutup otomatis pengecualian yang masih diajukan (pengaju = penolak)", async () => {
    const { error } = await csA.client.rpc("tolak_pod", {
      _pod_id: podIds["pengecualian"]!,
      _alasan: "tanpa_cap",
      _catatan: "",
    });
    expect(error).toBeNull();
    const { data: e } = await service
      .from("stamp_exceptions")
      .select("status, diajukan_oleh, diputuskan_oleh, diputuskan_at, catatan_keputusan")
      .eq("id", exceptionId)
      .single();
    expect(e).toMatchObject({
      status: "ditolak",
      diajukan_oleh: csA.id,
      diputuskan_oleh: null,
      catatan_keputusan: "Ditutup otomatis: POD ditolak",
    });
    expect(e!.diputuskan_at).not.toBeNull();
    // Sudah ditutup: supervisor/admin tidak bisa memutuskannya lagi.
    const lagi = await admin.client.rpc("putuskan_pengecualian_cap", {
      _exception_id: exceptionId,
      _setuju: true,
      _catatan: "",
    });
    expect(lagi.error?.message).toMatch(/sudah diputuskan/);
  });
});

describe("pod-staf?aksi=unggah dan kirim atas nama sopir", () => {
  const kiriman = crypto.randomUUID();
  let podId: string;

  it("cs B dan vendor tidak bisa unggah atau kirim atas nama untuk resi cs A", async () => {
    const k = crypto.randomUUID();
    for (const a of [csB, vendor]) {
      expect((await unggahAtasNama(a, "atasnama", k, 1)).status).toBe(403);
      expect((await kirimAtasNama(a, "atasnama", k)).status).toBe(403);
    }
    const { data } = await service.storage.from("pod-photos").list(ids["atasnama"]!);
    expect(data ?? []).toEqual([]);
  });

  it("unggah non-JPEG ditolak; kirim tanpa halaman di storage atau tanpa nama penerima ditolak", async () => {
    const png = await stafFile(
      trucking,
      "unggah",
      { "x-shipment": ids["atasnama"]!, "x-kiriman": kiriman, "x-halaman": "1" },
      PNG,
    );
    expect(png.status).toBe(415);
    const tanpaFile = await kirimAtasNama(trucking, "atasnama", kiriman);
    expect(tanpaFile.status).toBe(400);
    expect(tanpaFile.body["kode"]).toBe("halaman_tidak_valid");
    expect((await unggahAtasNama(trucking, "atasnama", kiriman, 1)).status).toBe(200);
    const tanpaNama = await kirimAtasNama(trucking, "atasnama", kiriman, { nama_penerima: " " });
    expect(tanpaNama.body["kode"]).toBe("nama_penerima");
    const capGanda = await kirimAtasNama(trucking, "atasnama", kiriman, {
      cap_tidak_tersedia: true,
    });
    expect(capGanda.body["kode"]).toBe("cap");
    const tanpaAlasan = await kirimAtasNama(trucking, "atasnama", kiriman, {
      cap_ok: false,
      cap_tidak_tersedia: true,
    });
    expect(tanpaAlasan.body["kode"]).toBe("alasan_tanpa_cap");
    expect((await shipment("atasnama")).photo_status).toBe("BELUM_DIUNGGAH");
  });

  it("admin_trucking mengirim atas nama sopir: sumber atas_nama_sopir dan uploaded_by benar", async () => {
    expect((await unggahAtasNama(trucking, "atasnama", kiriman, 2)).status).toBe(200);
    const r = await kirimAtasNama(trucking, "atasnama", kiriman, {
      halaman: [{ halaman: 1 }, { halaman: 2, peringatan: ["gelap", "palsu"] }],
      catatan: "Sopir tidak punya kuota data",
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, versi: 1, ulang: false });
    podId = String(r.body["pod_id"]);
    const { data: p } = await service
      .from("pods")
      .select("sumber, uploaded_by, link_id, status, nama_penerima, catatan")
      .eq("id", podId)
      .single();
    expect(p).toEqual({
      sumber: "atas_nama_sopir",
      uploaded_by: trucking.id,
      link_id: null,
      status: "MENUNGGU_VERIFIKASI",
      nama_penerima: "Penerima Atas Nama",
      catatan: "Sopir tidak punya kuota data",
    });
    const { data: files } = await service
      .from("pod_files")
      .select("halaman, sumber, ukuran, peringatan, storage_path")
      .eq("pod_id", podId)
      .order("halaman");
    expect(files).toEqual([
      {
        halaman: 1,
        sumber: "atas_nama_sopir",
        ukuran: JPEG.length,
        peringatan: [],
        storage_path: `${ids["atasnama"]}/${kiriman}/1.jpg`,
      },
      {
        halaman: 2,
        sumber: "atas_nama_sopir",
        ukuran: JPEG.length,
        peringatan: ["gelap"],
        storage_path: `${ids["atasnama"]}/${kiriman}/2.jpg`,
      },
    ]);
    expect((await shipment("atasnama")).photo_status).toBe("MENUNGGU_VERIFIKASI");

    const { data: audit } = await service
      .from("audit_logs")
      .select("actor_id")
      .eq("entitas", "pods")
      .eq("entitas_id", podId)
      .eq("aksi", "insert");
    expect(audit).toEqual([{ actor_id: trucking.id }]);
  });

  it("kirim ulang dengan kiriman sama idempoten; unggah baru saat menunggu verifikasi ditolak", async () => {
    const r = await kirimAtasNama(trucking, "atasnama", kiriman, {
      halaman: [{ halaman: 1 }, { halaman: 2 }],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, pod_id: podId, versi: 1, ulang: true });
    const { count } = await service
      .from("pods")
      .select("id", { count: "exact", head: true })
      .eq("shipment_id", ids["atasnama"]!);
    expect(count).toBe(1);
    // Foto POD yang sudah tercatat tidak bisa ditimpa, dan resi sudah tidak menerima kiriman.
    for (const k of [kiriman, crypto.randomUUID()]) {
      const r2 = await unggahAtasNama(trucking, "atasnama", k, 1);
      expect(r2.status).toBe(409);
      expect(r2.body["kode"]).toBe("sudah_terkirim");
    }
  });

  it("cs pemilik mengunggah atas nama setelah POD sopir ditolak (versi 2); kiriman lama tidak bisa ditimpa", async () => {
    expect((await shipment("pengecualian")).photo_status).toBe("DITOLAK");
    const timpa = await unggahAtasNama(csA, "pengecualian", kirimanSopir["pengecualian"]!, 1);
    expect(timpa.status).toBe(409);
    expect(timpa.body["kode"]).toBe("sudah_terkirim");
    const k = crypto.randomUUID();
    expect((await unggahAtasNama(csA, "pengecualian", k, 1)).status).toBe(200);
    const r = await kirimAtasNama(csA, "pengecualian", k);
    expect(r.status).toBe(200);
    expect(r.body["versi"]).toBe(2);
    const { data } = await service
      .from("pods")
      .select("versi, sumber, uploaded_by, status")
      .eq("shipment_id", ids["pengecualian"]!)
      .order("versi");
    expect(data).toEqual([
      { versi: 1, sumber: "kamera", uploaded_by: null, status: "DITOLAK" },
      { versi: 2, sumber: "atas_nama_sopir", uploaded_by: csA.id, status: "MENUNGGU_VERIFIKASI" },
    ]);
  });

  it("staf_kirim_pod langsung tidak bisa memakai path yang tidak ada di storage atau sumber lain", async () => {
    await buatResi("langsung");
    const k = crypto.randomUUID();
    const base = {
      _shipment_id: ids["langsung"]!,
      _client_submission_id: k,
      _nama_penerima: "X",
      _catatan: "",
      _cap_tidak_tersedia: false,
      _alasan_tanpa_cap: "",
      _lokasi: null,
    };
    const path = `${ids["langsung"]}/${k}/1.jpg`;
    const tanpaFile = await admin.client.rpc("staf_kirim_pod", {
      ...base,
      _halaman: [{ halaman: 1, path, sumber: "atas_nama_sopir", ukuran: 999 }],
    });
    expect(tanpaFile.data).toEqual({ ok: false, kode: "halaman_tidak_valid" });
    const kamera = await admin.client.rpc("staf_kirim_pod", {
      ...base,
      _halaman: [{ halaman: 1, path, sumber: "kamera", ukuran: 999 }],
    });
    expect(kamera.data).toEqual({ ok: false, kode: "halaman_tidak_valid" });
    const vendorRpc = await vendor.client.rpc("staf_kirim_pod", {
      ...base,
      _halaman: [{ halaman: 1, path, sumber: "atas_nama_sopir" }],
    });
    expect(vendorRpc.error?.code).toBe("42501");
  });
});

describe("Perbaikan review Task 1", () => {
  it("service_role bisa membaca antrean_pod", async () => {
    const { data, error } = await service
      .from("antrean_pod")
      .select("id, siap_tagih, original_deadline")
      .eq("id", ids["foto"]!);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0]!.original_deadline).not.toBeNull();
  });

  it("tautan_aktif false bila tautan aktif sudah lewat expires_at", async () => {
    const baca = async () =>
      (
        await admin.client
          .from("antrean_pod")
          .select("tautan_aktif")
          .eq("id", ids["foto"]!)
          .single()
      ).data!.tautan_aktif;
    expect(await baca()).toBe(true);
    await service
      .from("pod_upload_links")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("shipment_id", ids["foto"]!)
      .eq("status", "aktif");
    expect(await baca()).toBe(false);
  });
});

describe("Aturan bisnis 8 di lapisan storage", () => {
  it("foto POD dan bukti yang tercatat tidak bisa ditimpa atau dihapus, bahkan oleh service role", async () => {
    const { data: f } = await service
      .from("pod_files")
      .select("storage_path, pods!inner(shipment_id)")
      .eq("pods.shipment_id", ids["atasnama"]!)
      .eq("halaman", 1)
      .single();
    const lain = Uint8Array.from([...JPEG, 9, 9, 9]);
    for (const path of [f!.storage_path, buktiTercatat]) {
      const up = await service.storage
        .from("pod-photos")
        .upload(path, lain, { contentType: "image/jpeg", upsert: true });
      expect(up.error).not.toBeNull();
      await service.storage.from("pod-photos").remove([path]);
      const { data } = await service.storage.from("pod-photos").download(path);
      expect(data!.size).toBe(JPEG.length);
    }
  });

  it("halaman yang belum tercatat tetap bisa diunggah ulang (upsert sebelum kirim)", async () => {
    const path = `${ids["kosong"]}/${crypto.randomUUID()}/1.jpg`;
    for (const isi of [JPEG, Uint8Array.from([...JPEG, 7])]) {
      const { error } = await service.storage
        .from("pod-photos")
        .upload(path, isi, { contentType: "image/jpeg", upsert: true });
      expect(error).toBeNull();
    }
    const { data } = await service.storage.from("pod-photos").download(path);
    expect(data!.size).toBe(JPEG.length + 1);
  });
});
