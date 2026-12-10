// Uji Tahap 4 lewat API Supabase sungguhan: penjadwal pengingat/tugas/eskalasi (penjadwal_tick)
// dengan waktu yang dimajukan lewat _now terhadap arrival tetap (sama dengan arrival dimundurkan),
// tautan otomatis, mode pesan, templat, pengaturan, dan hari libur. Setiap putaran dibatasi ke resi
// uji lewat _hanya agar data lain tidak tersentuh. Resi uji sementara (RS-CONTOH-UJI-T4-*), hari
// libur uji, kontak vendor, templat, dan setting yang diubah dikembalikan di akhir.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, Json } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;

type Client = SupabaseClient<Database>;
type Akun = { client: Client; id: string };
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

async function login(email: string): Promise<Akun> {
  const client = createClient<Database>(url, anonKey, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { client, id: data.user.id };
}

const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T4-${STAMP}-`;
// Resi uji di luar daftar pengecualian cron (tanpa no_ti dan arrival, jadi cron tidak menyentuhnya):
// penimpaan mode pada penjadwal_antre_tautan harus ditolak untuknya.
const RESI_TANPA_KECUALI = `RS-CONTOH-UJI-T4N-${STAMP}`;
const HP_KOORDINATOR = "+628000000095";
// Senin 30-11-2026: hari libur uji, dibuat lewat tambah_hari_libur dan dihapus di akhir.
const LIBUR = "2026-11-30";
// Setting global mode_pesan/penyedia_siap tidak pernah diubah uji ini: mode langsung diuji lewat
// penimpaan _mode khusus uji pada penjadwal_tick (hanya berlaku dengan _hanya).
const SETTING_DIUBAH = ["remind_upload_hours"];
const TEMPLAT_DIUBAH = ["ingat_unggah"];

const ids: Record<string, string> = {};
let admin: Akun, supervisor: Akun, csA: Akun, vendor: Akun;
let drvUniair: string, drvVendor: string, vendorSatuId: string;
let vendorUsers: string[] = [];
let hpKoordinatorLama: string | null = null;
let liburDibuat = false;
const settingLama: Record<string, NonNullable<Json>> = {};
const templatLama: Record<string, string> = {};

// Arrival tetap: Kamis 26-11-2026 10:00 WIB. Hari kerja sesudahnya: Jumat 27 (1), Sabtu-Minggu
// dilewati, Senin 30 libur uji, Selasa 1-12 (2), Rabu 2-12 (3).
const wib = (s: string) => new Date(`${s}+07:00`).toISOString();
const ARRIVAL = wib("2026-11-26T10:00:00");
const tambahJam = (iso: string, jam: number) =>
  new Date(Date.parse(iso) + jam * 3600_000).toISOString();
const jamLalu = (jam: number) => tambahJam(new Date().toISOString(), -jam);

type Tautan = {
  shipment_id: string;
  driver_id: string;
  hp: string;
  saluran: string;
  link_id: string | null;
  versi: number | null;
  idempotency_key: string | null;
};
type HasilTerbit = { ok: boolean; link_id: string; versi: number; baru: boolean; kode?: string };
type HasilAntre = { ok: boolean; baru?: boolean; kode?: string; saluran?: string };
type Hasil = {
  mode_pesan: string;
  uji: boolean;
  pesan: Record<string, number>;
  tugas: Record<string, number>;
  tugas_ditutup: number;
  kirim_tautan: Tautan[];
};

type Uji = { mode: "simulasi" | "langsung" | "ditahan"; sejak?: string };

async function tick(now: string | undefined, keys: string[], uji?: Uji): Promise<Hasil> {
  const { data, error } = await service.rpc("penjadwal_tick", {
    ...(now ? { _now: now } : {}),
    _hanya: keys.map((k) => ids[k]!),
    ...(uji ? { _mode: uji.mode } : {}),
    ...(uji?.sejak ? { _langsung_sejak: uji.sejak } : {}),
  });
  if (error) throw error;
  return data as unknown as Hasil;
}

const total = (h: Hasil) =>
  [...Object.values(h.pesan), ...Object.values(h.tugas)].reduce((a, b) => a + b, 0);

// Dua putaran pada waktu yang sama: putaran kedua tidak boleh membuat apa pun.
async function langkah(now: string | undefined, keys: string[], uji?: Uji): Promise<Hasil> {
  const pertama = await tick(now, keys, uji);
  const kedua = await tick(now, keys, uji);
  expect(total(kedua)).toBe(0);
  return pertama;
}

const namaDari = (id: string | null) => Object.keys(ids).find((k) => ids[k] === id) ?? "?";

async function pesan(keys: string[]): Promise<string[]> {
  const { data, error } = await service
    .from("messages_outbox")
    .select("shipment_id, templat, saluran, penerima")
    .in(
      "shipment_id",
      keys.map((k) => ids[k]!),
    );
  if (error) throw error;
  return data
    .map((m) => `${namaDari(m.shipment_id)}|${m.templat}|${m.saluran}|${m.penerima}`)
    .sort();
}

async function tugas(keys: string[], status?: "terbuka" | "selesai"): Promise<string[]> {
  let q = service
    .from("tasks")
    .select("shipment_id, jenis, assigned_user, assigned_role, status")
    .in(
      "shipment_id",
      keys.map((k) => ids[k]!),
    );
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return data
    .map(
      (t) =>
        `${namaDari(t.shipment_id)}|${t.jenis}|${t.assigned_user ?? `peran:${t.assigned_role}`}`,
    )
    .sort();
}

async function buatResi(
  key: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]> = {},
) {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: "PT Uji Penjadwal",
      alamat: "Jl. Uji Penjadwal 4",
      jumlah_koli: 1,
      driver_id: drvUniair,
      cs_id: csA.id,
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
  return data.id;
}

// POD versi baru langsung lewat service role (tanpa foto): cukup untuk verifikasi di database.
async function podBaru(key: string, versi: number): Promise<string> {
  const { data, error } = await service
    .from("pods")
    .insert({
      shipment_id: ids[key]!,
      versi,
      client_submission_id: crypto.randomUUID(),
      nama_penerima: "Penerima Uji T4",
      sumber: "kamera",
    })
    .select("id")
    .single();
  if (error) throw error;
  await service
    .from("shipments")
    .update({ photo_status: "MENUNGGU_VERIFIKASI" })
    .eq("id", ids[key]!);
  return data.id;
}

// Prasyarat "tautan sudah dikirim ke sopir" untuk resi dengan arrival tetap di masa lalu (masa berlaku
// tautan dihitung dari now() di penjadwal_terbitkan_tautan/penjadwal_antre_tautan, jadi alur
// sungguhan tidak bisa dipakai untuk arrival 26-11): tautan aktif buatan penjadwal plus pesan
// tautan_sopir untuk versinya, sama bentuknya dengan hasil penjadwal_antre_tautan. Pesan dibuat dengan
// next_attempt_at = 'infinity' (tidak pernah dikirim).
async function tautanTerkirim(key: string, driverId: string): Promise<string> {
  const { data: l, error } = await service
    .from("pod_upload_links")
    .insert({ shipment_id: ids[key]!, driver_id: driverId, saluran: "simulasi", pesan_versi: 1 })
    .select("id")
    .single();
  if (error) throw error;
  const { data: d } = await service.from("drivers").select("hp").eq("id", driverId).single();
  const kunciTautan = `tautan_sopir:${l.id}:1`;
  const { error: mErr } = await service.from("messages_outbox").insert({
    shipment_id: ids[key]!,
    penerima: d!.hp,
    saluran: "simulasi",
    templat: "tautan_sopir",
    isi: "[SIMULASI] Uniair POD: tautan uji T4",
    idempotency_key: kunciTautan,
    kejadian: kunciTautan,
    link_id: l.id,
    link_versi: 1,
    next_attempt_at: "infinity",
  });
  if (mErr) throw mErr;
  return l.id;
}

async function terbit(key: string, driverId = drvUniair): Promise<HasilTerbit> {
  const { data, error } = await service.rpc("penjadwal_terbitkan_tautan", {
    _shipment_id: ids[key]!,
    _driver_id: driverId,
  });
  if (error) throw error;
  return data as unknown as HasilTerbit;
}

async function antre(linkId: string, versi: number, tautan: string, mode?: string) {
  const { data, error } = await service.rpc("penjadwal_antre_tautan", {
    _link_id: linkId,
    _versi: versi,
    _tautan: tautan,
    ...(mode ? { _mode: mode } : {}),
  });
  return { data: data as unknown as HasilAntre | null, error };
}

beforeAll(async () => {
  // Putaran cron sungguhan (penjadwal tiap 5 menit) tidak menyentuh resi uji ini selama uji berjalan.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  [admin, supervisor, csA, vendor] = await Promise.all([
    login("admin.contoh@example.com"),
    login("supervisor.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);

  const { data: st } = await service
    .from("settings")
    .select("key, value")
    .in("key", SETTING_DIUBAH);
  for (const s of st!) if (s.value !== null) settingLama[s.key] = s.value;
  const { data: tp } = await service
    .from("message_templates")
    .select("kode, isi")
    .in("kode", TEMPLAT_DIUBAH);
  for (const t of tp!) templatLama[t.kode] = t.isi;

  const { data: v } = await service
    .from("vendors")
    .select("id, hp_koordinator")
    .eq("nama", "PT Contoh Angkut Satu")
    .single();
  vendorSatuId = v!.id;
  hpKoordinatorLama = v!.hp_koordinator;
  const { data: d } = await service
    .from("drivers")
    .select("id, hp")
    .in("hp", ["+628000000001", "+628000000003"]);
  drvUniair = d!.find((x) => x.hp === "+628000000001")!.id;
  drvVendor = d!.find((x) => x.hp === "+628000000003")!.id;

  const { data: koordinator } = await service
    .from("user_roles")
    .select("user_id")
    .eq("role", "vendor_koordinator");
  const { data: vu } = await service
    .from("profiles")
    .select("id")
    .eq("vendor_id", vendorSatuId)
    .in(
      "id",
      koordinator!.map((x) => x.user_id),
    );
  vendorUsers = vu!.map((x) => x.id).sort();
  expect(vendorUsers).toContain(vendor.id);

  // Kontak koordinator vendor lewat RPC admin (nomor 08... dinormalkan ke +628...).
  const { data: hp, error: hpErr } = await admin.client.rpc("atur_hp_koordinator_vendor", {
    _vendor_id: vendorSatuId,
    _hp: "08000000095",
  });
  expect(hpErr).toBeNull();
  expect(hp).toBe(HP_KOORDINATOR);

  const { error: liburErr } = await admin.client.rpc("tambah_hari_libur", {
    _tanggal: LIBUR,
    _keterangan: "Libur uji T4",
  });
  if (liburErr) throw liburErr;
  liburDibuat = true;

  await Promise.all([
    buatResi("uniair", { no_ti: "TI-UJI-T4", arrival_at: ARRIVAL }),
    buatResi("vendor", {
      no_ti: "TI-UJI-T4",
      arrival_at: ARRIVAL,
      driver_id: drvVendor,
      vendor_id: vendorSatuId,
    }),
    buatResi("bukan", { no_ti: "TI-UJI-T4", arrival_at: ARRIVAL, is_sample: false }),
    buatResi("tolak", { arrival_at: jamLalu(1) }),
    buatResi("koreksi", { arrival_at: wib("2026-12-07T09:00:00") }),
    buatResi("tautan", { no_ti: "TI-UJI-T4" }),
    buatResi("tautanstaf", { no_ti: "TI-UJI-T4" }),
    buatResi("vUnggah", { arrival_at: ARRIVAL, driver_id: drvVendor, vendor_id: vendorSatuId }),
    buatResi("vGanti", { arrival_at: ARRIVAL, driver_id: drvVendor, vendor_id: vendorSatuId }),
    buatResi("lgsContoh", { no_ti: "TI-UJI-T4", arrival_at: jamLalu(3) }),
    buatResi("lgsAsli", { no_ti: "TI-UJI-T4", arrival_at: jamLalu(3), is_sample: false }),
    buatResi("lgsLama", {
      no_ti: "TI-UJI-T4",
      arrival_at: jamLalu(24 * 10),
      is_sample: false,
      driver_id: drvVendor,
      vendor_id: vendorSatuId,
    }),
  ]);
});

afterAll(async () => {
  for (const [key, value] of Object.entries(settingLama)) {
    await service.from("settings").update({ value }).eq("key", key);
  }
  for (const [kode, isi] of Object.entries(templatLama)) {
    await service.from("message_templates").update({ isi }).eq("kode", kode);
  }
  if (vendorSatuId) {
    await service
      .from("vendors")
      .update({ hp_koordinator: hpKoordinatorLama })
      .eq("id", vendorSatuId);
  }
  if (liburDibuat) await service.from("holidays").delete().eq("tanggal", LIBUR);
  // Outbox dihapus sebelum resi (shipment_id menjadi null saat resi dihapus). Tugas, tautan, dan
  // POD uji ikut terhapus lewat cascade.
  for (const id of Object.values(ids)) {
    await service.from("messages_outbox").delete().eq("shipment_id", id);
  }
  await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  await service.from("shipments").delete().eq("no_resi", RESI_TANPA_KECUALI);
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
});

describe("Selesai bila: setiap pengingat dan tugas muncul tepat satu kali, tidak sebelum waktunya", () => {
  const T = ["uniair", "vendor", "bukan"];
  const HP_UNIAIR = "+628000000001";
  const HP_VENDOR = "+628000000003";
  const pesanDiharapkan: string[] = [];
  const tugasDiharapkan: string[] = [];
  const cekSemua = async () => {
    expect(await pesan(T)).toEqual([...pesanDiharapkan].sort());
    expect(await tugas(T)).toEqual([...tugasDiharapkan].sort());
  };

  it("arrival + 1 jam: belum ada pengingat; tautan diminta untuk resi contoh ber-TI saja", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 1), T);
    expect(total(h)).toBe(0);
    expect(h.mode_pesan).toBe("simulasi");
    const diminta = h.kirim_tautan.map((k) => namaDari(k.shipment_id)).sort();
    expect(diminta).toEqual(["uniair", "vendor"]);
    const u = h.kirim_tautan.find((k) => k.shipment_id === ids["uniair"])!;
    // Belum ada tautan aktif: penjadwal akan menerbitkan tautan baru (link_id dan kunci belum ada).
    expect(u).toMatchObject({
      driver_id: drvUniair,
      hp: HP_UNIAIR,
      saluran: "simulasi",
      link_id: null,
      versi: null,
      idempotency_key: null,
    });
    await cekSemua();
  });

  it("arrival + 3 jam tanpa pesan tautan: ingat_unggah tidak diantre (tautan belum pernah dikirim)", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 3), T);
    expect(total(h)).toBe(0);
    await cekSemua();
    // Tautan dan pesannya dikirim (prasyarat langkah berikutnya).
    await tautanTerkirim("uniair", drvUniair);
    await tautanTerkirim("vendor", drvVendor);
    pesanDiharapkan.push(
      `uniair|tautan_sopir|simulasi|${HP_UNIAIR}`,
      `vendor|tautan_sopir|simulasi|${HP_VENDOR}`,
    );
    await cekSemua();
  });

  it("arrival + 3 jam: ingat_unggah ke sopir, sekali, hanya resi contoh", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 3), T);
    expect(h.pesan["ingat_unggah"]).toBe(2);
    expect(total(h)).toBe(2);
    pesanDiharapkan.push(
      `uniair|ingat_unggah|simulasi|${HP_UNIAIR}`,
      `vendor|ingat_unggah|simulasi|${HP_VENDOR}`,
    );
    await cekSemua();
    const { data } = await service
      .from("messages_outbox")
      .select("isi, status, kejadian, idempotency_key")
      .eq("shipment_id", ids["uniair"]!)
      .eq("templat", "ingat_unggah")
      .single();
    expect(data!.status).toBe("antre");
    expect(data!.isi.startsWith("[SIMULASI] ")).toBe(true);
    expect(data!.isi).toContain(PREFIX + "uniair");
    expect(data!.isi).toContain("PT Uji Penjadwal");
    expect(data!.idempotency_key).toBe(`ingat_unggah:${ids["uniair"]}:20261126T030000Z`);
    expect(data!.kejadian).toBe(data!.idempotency_key);
  });

  it("arrival + 25 jam: tugas cs_24j (juga resi bukan contoh), pesan dan tugas vendor", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 25), T);
    expect(h.tugas["cs_24j"]).toBe(3);
    expect(h.pesan["vendor_belum_unggah"]).toBe(1);
    expect(h.tugas["vendor_belum_unggah"]).toBe(vendorUsers.length);
    expect(total(h)).toBe(4 + vendorUsers.length);
    tugasDiharapkan.push(
      `uniair|cs_24j|${csA.id}`,
      `vendor|cs_24j|${csA.id}`,
      `bukan|cs_24j|${csA.id}`,
      ...vendorUsers.map((u) => `vendor|vendor_belum_unggah|${u}`),
    );
    pesanDiharapkan.push(`vendor|vendor_belum_unggah|simulasi|${HP_KOORDINATOR}`);
    await cekSemua();

    // RLS tugas: vendor hanya melihat tugas miliknya, cs melihat tugas yang ditugaskan kepadanya.
    const { data: lihatVendor } = await vendor.client
      .from("tasks")
      .select("jenis, assigned_user")
      .in(
        "shipment_id",
        T.map((k) => ids[k]!),
      );
    expect(lihatVendor).toEqual([{ jenis: "vendor_belum_unggah", assigned_user: vendor.id }]);
    const { data: lihatCs } = await csA.client
      .from("tasks")
      .select("jenis")
      .in(
        "shipment_id",
        T.map((k) => ids[k]!),
      );
    expect(lihatCs!.map((t) => t.jenis)).toEqual(["cs_24j", "cs_24j", "cs_24j"]);
  });

  it("arrival + 49 jam: eskalasi_48j ke supervisor_cs dan admin_trucking", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 49), T);
    expect(h.tugas["eskalasi_48j"]).toBe(6);
    expect(total(h)).toBe(6);
    for (const k of T) {
      tugasDiharapkan.push(
        `${k}|eskalasi_48j|peran:supervisor_cs`,
        `${k}|eskalasi_48j|peran:admin_trucking`,
      );
    }
    await cekSemua();
  });

  it("Selasa 1-12 08:00 WIB: belum lewat 2 hari kerja (akhir pekan dan Senin libur dilewati)", async () => {
    const h = await langkah(wib("2026-12-01T08:00:00"), T);
    expect(total(h)).toBe(0);
    await cekSemua();
    // Batas kertas asli (3 hari kerja) ikut bergeser karena hari libur: Rabu 2-12 23:59:59 WIB.
    const { data } = await service
      .from("antrean_pod")
      .select("original_deadline")
      .eq("id", ids["uniair"]!)
      .single();
    expect(Date.parse(data!.original_deadline!)).toBe(Date.parse(wib("2026-12-02T23:59:59")));
  });

  it("Rabu 2-12 00:00:30 WIB: lewat 2 hari kerja, ingat_asli ke sopir dan koordinator vendor", async () => {
    const h = await langkah(wib("2026-12-02T00:00:30"), T);
    expect(h.pesan["ingat_asli"]).toBe(2);
    expect(h.pesan["vendor_ingat_asli"]).toBe(1);
    expect(total(h)).toBe(3);
    pesanDiharapkan.push(
      `uniair|ingat_asli|simulasi|${HP_UNIAIR}`,
      `vendor|ingat_asli|simulasi|${HP_VENDOR}`,
      `vendor|vendor_ingat_asli|simulasi|${HP_KOORDINATOR}`,
    );
    await cekSemua();
    const { data } = await service
      .from("messages_outbox")
      .select("isi")
      .eq("shipment_id", ids["uniair"]!)
      .eq("templat", "ingat_asli")
      .single();
    expect(data!.isi).toContain("02/12/2026 23:59 WIB");
  });

  it("Rabu 2-12 12:00 WIB: belum lewat 3 hari kerja, tidak ada tugas kertas asli", async () => {
    const h = await langkah(wib("2026-12-02T12:00:00"), T);
    expect(total(h)).toBe(0);
    await cekSemua();
  });

  it("Kamis 3-12 00:00:30 WIB: lewat 3 hari kerja, tugas asli_3hk untuk cs dan admin_trucking", async () => {
    const h = await langkah(wib("2026-12-03T00:00:30"), T);
    expect(h.tugas["asli_3hk"]).toBe(6);
    expect(total(h)).toBe(6);
    for (const k of T) {
      tugasDiharapkan.push(`${k}|asli_3hk|${csA.id}`, `${k}|asli_3hk|peran:admin_trucking`);
    }
    await cekSemua();
  });

  it("tugas foto tertutup saat POD diterima, tugas asli_3hk saat kertas asli diterima", async () => {
    const podId = await podBaru("bukan", 1);
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: podId,
      _checklist: {
        resi_cocok: true,
        ttd_nama: true,
        cap: true,
        koli_catatan: true,
        halaman_terbaca: true,
      },
    });
    expect(error).toBeNull();
    expect(await tugas(["bukan"], "terbuka")).toEqual(
      [`bukan|asli_3hk|${csA.id}`, `bukan|asli_3hk|peran:admin_trucking`].sort(),
    );
    expect(await tugas(["bukan"], "selesai")).toEqual(
      [
        `bukan|cs_24j|${csA.id}`,
        `bukan|eskalasi_48j|peran:admin_trucking`,
        `bukan|eskalasi_48j|peran:supervisor_cs`,
      ].sort(),
    );

    const { error: asliErr } = await csA.client.rpc("tandai_asli_diterima", {
      _shipment_id: ids["bukan"]!,
      _diterima_at: new Date().toISOString(),
      _penerima: "Admin Kantor Uji",
      _cocok_dengan_foto: true,
    });
    expect(asliErr).toBeNull();
    expect(await tugas(["bukan"], "terbuka")).toEqual([]);
    const { data } = await service
      .from("tasks")
      .select("closed_at")
      .eq("shipment_id", ids["bukan"]!);
    expect(data!.every((t) => t.closed_at !== null)).toBe(true);

    // Putaran berikutnya tidak membuka atau membuat ulang tugas resi yang sudah selesai.
    const h = await langkah(wib("2026-12-03T00:00:30"), T);
    expect(total(h)).toBe(0);
    await cekSemua();
    expect(await tugas(T, "terbuka")).not.toContain(`bukan|cs_24j|${csA.id}`);
  });

  it("resi bukan contoh dalam mode simulasi tidak pernah dibuatkan pesan", async () => {
    expect(await pesan(["bukan"])).toEqual([]);
  });
});

describe("pesan unggah_ulang per penolakan", () => {
  it("setiap penolakan baru menghasilkan satu pesan dengan alasannya", async () => {
    const pod1 = await podBaru("tolak", 1);
    const { error } = await csA.client.rpc("tolak_pod", {
      _pod_id: pod1,
      _alasan: "buram",
      _catatan: "",
    });
    expect(error).toBeNull();
    let h = await langkah(undefined, ["tolak"]);
    expect(h.pesan["unggah_ulang"]).toBe(1);
    expect(total(h)).toBe(1);

    const pod2 = await podBaru("tolak", 2);
    const { error: e2 } = await csA.client.rpc("tolak_pod", {
      _pod_id: pod2,
      _alasan: "lainnya",
      _catatan: "Cap terpotong",
    });
    expect(e2).toBeNull();
    h = await langkah(undefined, ["tolak"]);
    expect(h.pesan["unggah_ulang"]).toBe(1);

    const { data } = await service
      .from("messages_outbox")
      .select("isi, idempotency_key")
      .eq("shipment_id", ids["tolak"]!)
      .order("created_at");
    expect(data!.length).toBe(2);
    expect(data![0]!.isi).toContain("(foto buram)");
    expect(data![1]!.isi).toContain("(lainnya: Cap terpotong)");
    expect(data!.every((m) => m.idempotency_key.startsWith("unggah_ulang:"))).toBe(true);
  });
});

describe("arrival yang dikoreksi", () => {
  it("dihitung ulang dari arrival baru; tugas dari arrival lama tertutup otomatis", async () => {
    const a1 = wib("2026-12-07T09:00:00");
    await tautanTerkirim("koreksi", drvUniair);
    const h0 = await langkah(tambahJam(a1, 49), ["koreksi"]);
    expect(h0.pesan["ingat_unggah"]).toBe(1);
    expect(h0.tugas).toMatchObject({ cs_24j: 1, eskalasi_48j: 2 });
    expect(await tugas(["koreksi"], "terbuka")).toEqual(
      [
        `koreksi|cs_24j|${csA.id}`,
        "koreksi|eskalasi_48j|peran:admin_trucking",
        "koreksi|eskalasi_48j|peran:supervisor_cs",
      ].sort(),
    );

    // Arrival ternyata 30 jam lebih lambat: pada jam yang sama baru 19 jam sejak arrival baru.
    const a2 = tambahJam(a1, 30);
    await service.from("shipments").update({ arrival_at: a2 }).eq("id", ids["koreksi"]!);
    expect(await tugas(["koreksi"], "terbuka")).toEqual([]); // ditutup trigger
    const { data: tertutup } = await service
      .from("tasks")
      .select("closed_at")
      .eq("shipment_id", ids["koreksi"]!);
    expect(tertutup!.every((t) => t.closed_at !== null)).toBe(true);

    const h1 = await langkah(tambahJam(a2, 1), ["koreksi"]);
    expect(total(h1)).toBe(0);
    expect(h1.kirim_tautan).toEqual([]); // tanpa no_ti tidak ada permintaan tautan
    const h2 = await langkah(tambahJam(a2, 19), ["koreksi"]);
    expect(total(h2)).toBe(1);
    expect(h2.pesan["ingat_unggah"]).toBe(1);
    expect(await tugas(["koreksi"], "terbuka")).toEqual([]);
    const h3 = await langkah(tambahJam(a2, 25), ["koreksi"]);
    expect(h3.tugas["cs_24j"]).toBe(1);
    expect(total(h3)).toBe(1);
    expect(await tugas(["koreksi"], "terbuka")).toEqual([`koreksi|cs_24j|${csA.id}`]);
    expect(await pesan(["koreksi"])).toEqual(
      [
        "koreksi|ingat_unggah|simulasi|+628000000001",
        "koreksi|ingat_unggah|simulasi|+628000000001",
        "koreksi|tautan_sopir|simulasi|+628000000001",
      ].sort(),
    );
  });
});

describe("tautan otomatis untuk penjadwal", () => {
  it("permintaan, penerbitan tanpa staf, antre pesan per (tautan, versi), lalu tidak diminta lagi", async () => {
    const id = ids["tautan"]!;
    let h = await tick(undefined, ["tautan"]);
    expect(h.kirim_tautan.map((k) => [k.shipment_id, k.link_id])).toEqual([[id, null]]);
    expect(await pesan(["tautan"])).toEqual([]); // penjadwal tidak mengantre tautan_sopir sendiri

    const r1 = await terbit("tautan");
    expect(r1).toMatchObject({ ok: true, versi: 1, baru: true });
    expect(await terbit("tautan")).toMatchObject({
      ok: true,
      link_id: r1.link_id,
      versi: 1,
      baru: false,
    });

    const { data: link } = await service
      .from("pod_upload_links")
      .select("created_by, status, pesan_versi")
      .eq("id", r1.link_id)
      .single();
    expect(link).toEqual({ created_by: null, status: "aktif", pesan_versi: null });
    const { data: audit } = await service
      .from("audit_logs")
      .select("actor_id")
      .eq("entitas", "pod_upload_links")
      .eq("entitas_id", r1.link_id)
      .eq("aksi", "insert");
    expect(audit).toEqual([{ actor_id: null }]);

    // Tautan aktif tanpa pesan (mis. penjadwal terhenti di tengah) diminta lagi dengan versinya.
    h = await tick(undefined, ["tautan"]);
    expect(h.kirim_tautan).toMatchObject([
      { link_id: r1.link_id, versi: 1, idempotency_key: `tautan_sopir:${r1.link_id}:1` },
    ]);

    expect((await antre(r1.link_id, 1, "javascript:alert(1)")).data).toMatchObject({
      ok: false,
      kode: "tautan_tidak_valid",
    });
    expect(
      (await antre(r1.link_id, 1, `https://contoh.invalid/p/${"a".repeat(500)}`)).data,
    ).toMatchObject({ ok: false, kode: "tautan_tidak_valid" });
    const tautan = "https://contoh.invalid/p/token-uji";
    // Versi yang tidak sama dengan versi tautan aktif ditolak.
    expect((await antre(r1.link_id, 2, tautan)).data).toMatchObject({
      ok: false,
      kode: "tidak_berlaku",
    });
    // Dua putaran bersamaan untuk (tautan, versi) yang sama: tepat satu pesan.
    const [x, y] = await Promise.all([antre(r1.link_id, 1, tautan), antre(r1.link_id, 1, tautan)]);
    expect([x.data!.baru, y.data!.baru].sort()).toEqual([false, true]);
    expect([x.data, y.data].find((d) => d!.baru)).toMatchObject({ ok: true, saluran: "simulasi" });
    expect((await antre(r1.link_id, 1, tautan)).data).toMatchObject({ ok: true, baru: false });
    const { data: m } = await service
      .from("messages_outbox")
      .select("isi, idempotency_key, status, link_id, link_versi")
      .eq("shipment_id", id)
      .single();
    expect(m).toMatchObject({
      idempotency_key: `tautan_sopir:${r1.link_id}:1`,
      status: "antre",
      link_id: r1.link_id,
      link_versi: 1,
    });
    // Simulasi (resi contoh): URL lengkap boleh disimpan untuk Kotak keluar admin.
    expect(m!.isi).toContain(tautan);
    expect(m!.isi).toContain("7 hari setelah barang tiba");
    const { data: l2 } = await service
      .from("pod_upload_links")
      .select("pesan_versi, saluran")
      .eq("id", r1.link_id)
      .single();
    expect(l2).toEqual({ pesan_versi: 1, saluran: "simulasi" });

    h = await tick(undefined, ["tautan"]);
    expect(h.kirim_tautan).toEqual([]);
    expect(await terbit("tautan")).toMatchObject({ ok: false, kode: "tidak_perlu" });
  });

  it("terbitkan ulang oleh staf: pesan baru untuk versi baru, versi lama tidak diantre lagi", async () => {
    const id = ids["tautan"]!;
    const { data: ulang, error } = await admin.client.rpc("terbitkan_tautan_sopir", {
      _shipment_id: id,
      _ulang: true,
    });
    expect(error).toBeNull();
    const v2 = ulang![0]!;
    expect(v2.versi).toBe(2);
    const h = await tick(undefined, ["tautan"]);
    expect(h.kirim_tautan).toMatchObject([
      { link_id: v2.link_id, versi: 2, idempotency_key: `tautan_sopir:${v2.link_id}:2` },
    ]);
    // Antrean untuk versi lama (token yang sudah mati) ditolak.
    expect((await antre(v2.link_id, 1, "https://contoh.invalid/p/lama")).data).toMatchObject({
      ok: false,
      kode: "tidak_berlaku",
    });
    expect(await terbit("tautan")).toMatchObject({
      ok: true,
      link_id: v2.link_id,
      versi: 2,
      baru: false,
    });
    expect((await antre(v2.link_id, 2, "https://contoh.invalid/p/baru")).data).toMatchObject({
      ok: true,
      baru: true,
    });
    const { data: rows } = await service
      .from("messages_outbox")
      .select("idempotency_key, link_versi")
      .eq("shipment_id", id)
      .order("link_versi");
    expect(rows).toEqual([
      { idempotency_key: `tautan_sopir:${v2.link_id}:1`, link_versi: 1 },
      { idempotency_key: `tautan_sopir:${v2.link_id}:2`, link_versi: 2 },
    ]);
    expect((await tick(undefined, ["tautan"])).kirim_tautan).toEqual([]);
  });

  it("tautan staf yang dibuka sebelum putaran (dialog) tetap dikirim sekali; resi bukan contoh tidak", async () => {
    // "Tampilkan tautan" di dialog = terbitkan_tautan_sopir(false) sebelum penjadwal berjalan.
    const { data: staf, error } = await admin.client.rpc("terbitkan_tautan_sopir", {
      _shipment_id: ids["tautanstaf"]!,
    });
    expect(error).toBeNull();
    const l = staf![0]!;
    let h = await tick(undefined, ["tautanstaf", "bukan"]);
    expect(h.kirim_tautan).toMatchObject([
      { shipment_id: ids["tautanstaf"], link_id: l.link_id, versi: 1 },
    ]);
    // Penjadwal memakai tautan staf itu (tanpa menaikkan versi), lalu mengantre pesannya sekali.
    expect(await terbit("tautanstaf")).toMatchObject({
      ok: true,
      link_id: l.link_id,
      versi: 1,
      baru: false,
    });
    expect((await antre(l.link_id, 1, "https://contoh.invalid/p/staf")).data).toMatchObject({
      ok: true,
      baru: true,
    });
    expect((await antre(l.link_id, 1, "https://contoh.invalid/p/staf")).data).toMatchObject({
      ok: true,
      baru: false,
    });
    h = await tick(undefined, ["tautanstaf", "bukan"]);
    expect(h.kirim_tautan).toEqual([]);
    expect(await pesan(["tautanstaf"])).toEqual(["tautanstaf|tautan_sopir|simulasi|+628000000001"]);
    expect(await terbit("bukan")).toMatchObject({ ok: false, kode: "tidak_perlu" });

    // Tautan yang dicabut staf tidak diterbitkan ulang otomatis.
    const { error: cabutErr } = await admin.client.rpc("cabut_tautan_sopir", {
      _shipment_id: ids["tautanstaf"]!,
    });
    expect(cabutErr).toBeNull();
    expect((await tick(undefined, ["tautanstaf"])).kirim_tautan).toEqual([]);
  });

  it("penimpaan mode pada penjadwal_antre_tautan hanya untuk resi uji yang dikecualikan", async () => {
    const { data: sh, error } = await service
      .from("shipments")
      .insert({
        no_resi: RESI_TANPA_KECUALI,
        customer: "PT Uji Penjadwal",
        alamat: "Jl. Uji Penjadwal 4",
        jumlah_koli: 1,
        driver_id: drvUniair,
        cs_id: csA.id,
        is_sample: true,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    const { data: l } = await service
      .from("pod_upload_links")
      .insert({ shipment_id: sh!.id, driver_id: drvUniair })
      .select("id")
      .single();
    const r = await antre(l!.id, 1, "https://contoh.invalid/p/x", "langsung");
    expect(r.error?.code).toBe("22023");
    const { count } = await service
      .from("messages_outbox")
      .select("id", { count: "exact", head: true })
      .eq("shipment_id", sh!.id);
    expect(count).toBe(0);
    await service.from("shipments").delete().eq("id", sh!.id);
  });
});

describe("tugas vendor_belum_unggah ditutup otomatis", () => {
  const vendorTugas = (key: string) => vendorUsers.map((u) => `${key}|vendor_belum_unggah|${u}`);

  it("saat foto sudah diunggah (trigger) dan lewat sapuan penjadwal", async () => {
    const h = await langkah(tambahJam(ARRIVAL, 25), ["vUnggah"]);
    expect(h.tugas["vendor_belum_unggah"]).toBe(vendorUsers.length);
    expect(await tugas(["vUnggah"], "terbuka")).toEqual(
      [`vUnggah|cs_24j|${csA.id}`, ...vendorTugas("vUnggah")].sort(),
    );
    await podBaru("vUnggah", 1); // foto MENUNGGU_VERIFIKASI
    expect(await tugas(["vUnggah"], "terbuka")).toEqual([`vUnggah|cs_24j|${csA.id}`]);
    expect(await tugas(["vUnggah"], "selesai")).toEqual(vendorTugas("vUnggah").sort());

    // Sapuan cadangan: tugas vendor yang terbuka lagi ditutup putaran berikutnya.
    await service
      .from("tasks")
      .update({ status: "terbuka", closed_at: null })
      .eq("shipment_id", ids["vUnggah"]!)
      .eq("jenis", "vendor_belum_unggah");
    const h2 = await tick(tambahJam(ARRIVAL, 26), ["vUnggah"]);
    expect(h2.tugas_ditutup).toBe(vendorUsers.length);
    expect(await tugas(["vUnggah"], "terbuka")).toEqual([`vUnggah|cs_24j|${csA.id}`]);
  });

  it("saat resi tidak lagi dikerjakan sopir vendor itu (ganti sopir)", async () => {
    await langkah(tambahJam(ARRIVAL, 25), ["vGanti"]);
    expect(await tugas(["vGanti"], "terbuka")).toEqual(
      [`vGanti|cs_24j|${csA.id}`, ...vendorTugas("vGanti")].sort(),
    );
    const { error } = await admin.client.rpc("ganti_sopir", {
      _shipment_id: ids["vGanti"]!,
      _driver_id: drvUniair,
    });
    expect(error).toBeNull();
    expect(await tugas(["vGanti"], "terbuka")).toEqual([`vGanti|cs_24j|${csA.id}`]);
    // Sopir Uniair: tidak ada tugas atau pesan vendor baru.
    const h = await langkah(tambahJam(ARRIVAL, 26), ["vGanti"]);
    expect(h.tugas["vendor_belum_unggah"]).toBe(0);
    expect(await tugas(["vGanti"], "terbuka")).toEqual([`vGanti|cs_24j|${csA.id}`]);
  });
});

describe("mode pesan langsung", () => {
  it("ubah_pengaturan menolak langsung selama penyedia belum siap; setting server tidak bisa diubah", async () => {
    const { data: st } = await service
      .from("settings")
      .select("key, value")
      .in("key", ["mode_pesan", "penyedia_siap", "pesan_langsung_sejak"]);
    const nilai = Object.fromEntries(st!.map((x) => [x.key, x.value]));
    expect(nilai).toEqual({
      mode_pesan: "simulasi",
      penyedia_siap: false,
      pesan_langsung_sejak: null,
    });

    const { error } = await admin.client.rpc("ubah_pengaturan", {
      _key: "mode_pesan",
      _value: "langsung",
    });
    expect(error?.code).toBe("22023");
    expect(error?.message).toContain("penyedia");
    for (const key of ["penyedia_siap", "pesan_langsung_sejak"]) {
      const { error: e } = await admin.client.rpc("ubah_pengaturan", {
        _key: key,
        _value: key === "penyedia_siap" ? true : new Date().toISOString(),
      });
      expect(e?.code, key).toBe("42501");
    }
  });

  it("penimpaan mode uji hanya diterima dengan _hanya dan tidak mengubah setting global", async () => {
    const { error } = await service.rpc("penjadwal_tick", { _mode: "langsung" });
    expect(error?.code).toBe("22023");
    const { error: e2 } = await service.rpc("penjadwal_tick", {
      _hanya: [ids["lgsAsli"]!],
      _mode: "lain",
    });
    expect(e2?.code).toBe("22023");
    // langsung tanpa waktu aktif (setting global kosong) dianggap ditahan.
    const h = await tick(undefined, ["lgsContoh", "lgsAsli"], { mode: "langsung" });
    expect(h).toMatchObject({ mode_pesan: "ditahan", uji: true, kirim_tautan: [] });
    expect(total(h)).toBe(0);
  });

  it("langsung: hanya resi bukan contoh; kejadian sebelum mode aktif tidak diantre", async () => {
    // Aktif sekarang: ingat_unggah lgsAsli jatuh tempo 1 jam lalu, jadi tidak diantre.
    const sekarang = { mode: "langsung", sejak: new Date().toISOString() } as const;
    const h0 = await langkah(undefined, ["lgsContoh", "lgsAsli"], sekarang);
    expect(h0.mode_pesan).toBe("langsung");
    expect(total(h0)).toBe(0);
    expect(await pesan(["lgsContoh", "lgsAsli"])).toEqual([]);
    expect(h0.kirim_tautan.map((k) => [namaDari(k.shipment_id), k.saluran])).toEqual([
      ["lgsAsli", "whatsapp"],
    ]);

    // Pesan tautan lewat whatsapp (penimpaan mode uji): token tidak disimpan, hanya {tautan}.
    const { data: l, error: lErr } = await service
      .from("pod_upload_links")
      .insert({ shipment_id: ids["lgsAsli"]!, driver_id: drvUniair })
      .select("id")
      .single();
    expect(lErr).toBeNull();
    const url = "https://uniair-proof-delivery.lovable.app/p/token-rahasia-uji";
    const a = await antre(l!.id, 1, url, "langsung");
    expect(a.error).toBeNull();
    expect(a.data).toMatchObject({ ok: true, baru: true, saluran: "whatsapp" });
    const { data: mt } = await service
      .from("messages_outbox")
      .select("isi, link_id, link_versi, next_attempt_at")
      .eq("shipment_id", ids["lgsAsli"]!)
      .eq("templat", "tautan_sopir")
      .single();
    expect(mt).toMatchObject({ link_id: l!.id, link_versi: 1, next_attempt_at: "infinity" });
    expect(mt!.isi).toContain("{tautan}");
    expect(mt!.isi).not.toContain("token-rahasia-uji");
    expect(mt!.isi).not.toMatch(/https?:\/\//);
    expect(mt!.isi.startsWith("[SIMULASI]")).toBe(false);

    // Aktif sejak 10 jam lalu: ingat_unggah lgsAsli diantre lewat whatsapp, resi contoh tidak.
    const lama = { mode: "langsung", sejak: jamLalu(10) } as const;
    const h = await langkah(undefined, ["lgsContoh", "lgsAsli"], lama);
    expect(h.pesan["ingat_unggah"]).toBe(1);
    expect(total(h)).toBe(1);
    expect(await pesan(["lgsContoh", "lgsAsli"])).toEqual([
      "lgsAsli|ingat_unggah|whatsapp|+628000000001",
      "lgsAsli|tautan_sopir|whatsapp|+628000000001",
    ]);
    expect(h.kirim_tautan).toEqual([]); // pesan tautan versi ini sudah ada
    const { data: m } = await service
      .from("messages_outbox")
      .select("isi, status, next_attempt_at")
      .eq("shipment_id", ids["lgsAsli"]!)
      .eq("templat", "ingat_unggah")
      .single();
    expect(m!.isi.startsWith("[SIMULASI]")).toBe(false);
    // Pesan dari putaran uji tidak pernah diambil pengirim.
    expect(m).toMatchObject({ status: "antre", next_attempt_at: "infinity" });
  });

  it("langsung: resi lama tidak memicu ledakan pesan, tugas internal tetap dibuat", async () => {
    const h = await langkah(undefined, ["lgsLama"], { mode: "langsung", sejak: jamLalu(1) });
    expect(h.pesan).toEqual({
      unggah_ulang: 0,
      ingat_unggah: 0,
      vendor_belum_unggah: 0,
      ingat_asli: 0,
      vendor_ingat_asli: 0,
    });
    expect(h.tugas).toEqual({
      cs_24j: 1,
      vendor_belum_unggah: vendorUsers.length,
      eskalasi_48j: 2,
      asli_3hk: 2,
    });
    expect(h.kirim_tautan).toEqual([]); // tautan sudah lewat masa berlaku
    expect(await pesan(["lgsLama"])).toEqual([]);
  });
});

describe("hak akses penjadwal, pengaturan, templat, dan hari libur", () => {
  it("mode_pesan_efektif: terbaca semua pengguna yang masuk (juga vendor), anon ditolak", async () => {
    // Mode yang diharapkan dihitung dari setting global (tidak diubah uji ini), sama dengan
    // private.mode_pesan(): langsung hanya bila penyedia siap dan waktu aktif tercatat.
    const { data: s } = await service
      .from("settings")
      .select("key,value")
      .in("key", ["mode_pesan", "penyedia_siap", "pesan_langsung_sejak"]);
    const v = Object.fromEntries((s ?? []).map((r) => [r.key, r.value]));
    const diharapkan =
      v["mode_pesan"] !== "langsung"
        ? "simulasi"
        : v["penyedia_siap"] === true && v["pesan_langsung_sejak"] != null
          ? "langsung"
          : "ditahan";
    expect(diharapkan).toBe("simulasi");

    // Koordinator vendor tidak bisa membaca tabel settings, tetapi mendapat mode lewat RPC.
    const { data: settingVendor } = await vendor.client.from("settings").select("key");
    expect(settingVendor).toEqual([]);
    for (const akun of [vendor, csA, supervisor, admin]) {
      const { data, error } = await akun.client.rpc("mode_pesan_efektif");
      expect(error).toBeNull();
      expect(data).toBe(diharapkan);
    }

    const anon = createClient<Database>(url, anonKey, opts);
    const { data: dAnon, error: eAnon } = await anon.rpc("mode_pesan_efektif");
    expect(dAnon).toBeNull();
    expect(eAnon?.code).toBe("42501");
  });

  it("cs dan admin tidak bisa memanggil fungsi penjadwal (hanya service role)", async () => {
    for (const akun of [csA, admin]) {
      const { error } = await akun.client.rpc("penjadwal_tick", {});
      expect(error?.code).toBe("42501");
      const { error: e2 } = await akun.client.rpc("penjadwal_terbitkan_tautan", {
        _shipment_id: ids["tautan"]!,
        _driver_id: drvUniair,
      });
      expect(e2?.code).toBe("42501");
    }
  });

  it("cs tidak bisa ubah_pengaturan; admin dengan validasi tipe dan rentang", async () => {
    const { error } = await csA.client.rpc("ubah_pengaturan", {
      _key: "remind_upload_hours",
      _value: 3,
    });
    expect(error?.code).toBe("42501");

    const salah: [string, Json][] = [
      ["remind_upload_hours", 0],
      ["remind_upload_hours", 721],
      ["remind_upload_hours", "3"],
      ["remind_upload_hours", 2.5],
      ["link_valid_days", 31],
      ["wa_fallback_minutes", 121],
      ["original_task_workdays", 0],
      ["billing_requires_original", "ya"],
      ["mode_pesan", "lain"],
      ["kunci_tidak_ada", 1],
    ];
    for (const [key, value] of salah) {
      const { error: e } = await admin.client.rpc("ubah_pengaturan", { _key: key, _value: value });
      expect(e?.code, `${key}=${JSON.stringify(value)}`).toBe("22023");
    }
    const { error: ePenyedia } = await admin.client.rpc("ubah_pengaturan", {
      _key: "penyedia_siap",
      _value: true,
    });
    expect(ePenyedia?.code).toBe("42501");

    try {
      const { error: ok } = await admin.client.rpc("ubah_pengaturan", {
        _key: "remind_upload_hours",
        _value: 3,
      });
      expect(ok).toBeNull();
      const { data } = await service
        .from("settings")
        .select("value, updated_by")
        .eq("key", "remind_upload_hours")
        .single();
      expect(data).toEqual({ value: 3, updated_by: admin.id });
      const { data: audit } = await service
        .from("audit_logs")
        .select("actor_id")
        .eq("entitas", "settings")
        .eq("entitas_id", "remind_upload_hours")
        .eq("actor_id", admin.id)
        .limit(1);
      expect(audit).toHaveLength(1);
    } finally {
      await service
        .from("settings")
        .update({ value: settingLama["remind_upload_hours"]! })
        .eq("key", "remind_upload_hours");
    }
  });

  it("supervisor bisa ubah templat (teraudit), cs tidak; placeholder divalidasi", async () => {
    const { data: dibaca } = await csA.client.from("message_templates").select("kode");
    expect(dibaca!.map((t) => t.kode).sort()).toEqual(
      [
        "ingat_asli",
        "ingat_unggah",
        "otp",
        "tautan_sopir",
        "unggah_ulang",
        "vendor_belum_unggah",
        "vendor_ingat_asli",
      ].sort(),
    );
    const { data: vendorBaca } = await vendor.client.from("message_templates").select("kode");
    expect(vendorBaca).toEqual([]);

    const { error } = await csA.client.rpc("ubah_templat_pesan", {
      _kode: "ingat_unggah",
      _isi: "Uji {no_resi}",
    });
    expect(error?.code).toBe("42501");

    for (const [kode, isi] of [
      ["ingat_unggah", "Unggah lewat {tautan}"],
      ["tautan_sopir", "Resi {no_resi} tanpa tautan"],
      ["ingat_unggah", ""],
    ] as const) {
      const { error: e } = await supervisor.client.rpc("ubah_templat_pesan", {
        _kode: kode,
        _isi: isi,
      });
      expect(e?.code, `${kode}: ${isi}`).toBe("22023");
    }

    try {
      const { error: ok } = await supervisor.client.rpc("ubah_templat_pesan", {
        _kode: "ingat_unggah",
        _isi: "Uji T4: unggah POD resi {no_resi} untuk {customer}.",
      });
      expect(ok).toBeNull();
      const { data } = await service
        .from("message_templates")
        .select("isi, updated_by")
        .eq("kode", "ingat_unggah")
        .single();
      expect(data).toEqual({
        isi: "Uji T4: unggah POD resi {no_resi} untuk {customer}.",
        updated_by: supervisor.id,
      });
      const { data: audit } = await service
        .from("audit_logs")
        .select("actor_id")
        .eq("entitas", "message_templates")
        .eq("entitas_id", "ingat_unggah")
        .eq("actor_id", supervisor.id)
        .limit(1);
      expect(audit).toHaveLength(1);
    } finally {
      await service
        .from("message_templates")
        .update({ isi: templatLama["ingat_unggah"]! })
        .eq("kode", "ingat_unggah");
    }
  });

  it("hari libur: hanya admin, tanggal ganda dan tanggal yang tidak ada ditolak, teraudit", async () => {
    const { error } = await csA.client.rpc("tambah_hari_libur", {
      _tanggal: "2099-01-01",
      _keterangan: "Uji",
    });
    expect(error?.code).toBe("42501");
    const { error: ganda } = await admin.client.rpc("tambah_hari_libur", {
      _tanggal: LIBUR,
      _keterangan: "Ganda",
    });
    expect(ganda?.code).toBe("23505");
    const { error: tidakAda } = await admin.client.rpc("hapus_hari_libur", {
      _tanggal: "2099-01-01",
    });
    expect(tidakAda?.code).toBe("P0002");
    const { error: csHapus } = await csA.client.rpc("hapus_hari_libur", { _tanggal: LIBUR });
    expect(csHapus?.code).toBe("42501");
    const { data: audit } = await service
      .from("audit_logs")
      .select("aksi")
      .eq("entitas", "holidays")
      .eq("entitas_id", LIBUR)
      .eq("actor_id", admin.id);
    expect(audit!.map((a) => a.aksi)).toContain("insert");
  });

  it("kontak koordinator vendor: hanya admin, nomor tidak valid ditolak", async () => {
    const { error } = await csA.client.rpc("atur_hp_koordinator_vendor", {
      _vendor_id: vendorSatuId,
      _hp: "08000000095",
    });
    expect(error?.code).toBe("42501");
    const { error: salah } = await admin.client.rpc("atur_hp_koordinator_vendor", {
      _vendor_id: vendorSatuId,
      _hp: "12345",
    });
    expect(salah?.code).toBe("22023");
  });
});
