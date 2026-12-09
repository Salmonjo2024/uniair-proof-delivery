// Uji Tahap 5 lewat API Supabase sungguhan: RPC laporan_pod (angka metrik, pembagi nol, periode
// WIB, isolasi cs A/B dan vendor). Data uji dibuat langsung dengan service role dengan waktu yang
// diketahui, supaya setiap angka bisa dihitung manual di bawah.
//
// Periode uji 2025-03-03 (Senin) s.d. 2025-03-07 (Jumat) WIB. Database bersama ini tidak punya resi
// dengan arrival sebelum Desember 2026, jadi periode itu hanya berisi data uji (diperiksa di uji
// admin). Skenario "baru tiba" (dalam 24 jam) memakai vendor sementara dan disaring _vendor_id.
// Resi uji RS-CONTOH-UJI-T5-* didaftarkan di penjadwal_kecuali_uji dan dihapus di afterAll.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import type { Laporan } from "@/lib/laporan";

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
const PREFIX = `RS-CONTOH-UJI-T5-${STAMP}-`;
const VENDOR_SEMENTARA = `Vendor Uji T5 ${STAMP}`;
const DARI = "2025-03-03";
const SAMPAI = "2025-03-07";
const JAM = 3600_000;

/** "YYYY-MM-DD HH:MM" WIB ke Date. */
const wib = (s: string) => new Date(`${s.replace(" ", "T")}:00+07:00`);
const iso = (d: Date) => d.toISOString();
const plus = (d: Date, jam: number) => new Date(d.getTime() + jam * JAM);

let admin: Akun, supervisor: Akun, csA: Akun, csB: Akun, trucking: Akun, vendor: Akun;
let vendorSatu: string, vendorDua: string, vendorSementara: string;
const ids: Record<string, string> = {};

type Shipment = Database["public"]["Tables"]["shipments"]["Insert"];

async function resi(key: string, arrival: Date, extra: Partial<Shipment>) {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: `PT Uji Laporan ${key}`,
      alamat: "Jl. Uji Laporan 5",
      jumlah_koli: 1,
      arrival_at: iso(arrival),
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
  return data.id;
}

type PodStatus = Database["public"]["Enums"]["photo_status"];

async function pod(
  key: string,
  versi: number,
  uploaded: Date,
  status: PodStatus,
  capTidak = false,
) {
  const { data, error } = await service
    .from("pods")
    .insert({
      shipment_id: ids[key]!,
      versi,
      client_submission_id: crypto.randomUUID(),
      nama_penerima: "Penerima Uji",
      sumber: "kamera",
      uploaded_at: iso(uploaded),
      status,
      cap_tidak_tersedia: capTidak,
      ...(capTidak ? { alasan_tanpa_cap: "Cap di kantor pusat" } : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

const CHECKLIST = {
  resi_cocok: true,
  ttd_nama: true,
  cap: true,
  koli_catatan: true,
  halaman_terbaca: true,
};

async function terima(podId: string, reviewer: string, at: Date, exceptionId?: string) {
  const { error } = await service.from("pod_reviews").insert({
    pod_id: podId,
    reviewer_id: reviewer,
    keputusan: "terima",
    checklist: exceptionId ? { ...CHECKLIST, cap: false } : CHECKLIST,
    created_at: iso(at),
    ...(exceptionId ? { exception_id: exceptionId } : {}),
  });
  if (error) throw error;
}

async function tolak(
  podId: string,
  reviewer: string,
  at: Date,
  alasan: Database["public"]["Enums"]["reject_reason"],
) {
  const { error } = await service.from("pod_reviews").insert({
    pod_id: podId,
    reviewer_id: reviewer,
    keputusan: "tolak",
    alasan_tolak: alasan,
    created_at: iso(at),
  });
  if (error) throw error;
}

async function pengecualian(
  podId: string,
  pengaju: string,
  at: Date,
  status: Database["public"]["Enums"]["exception_status"],
  pemutus: string | null,
  diputuskanAt?: Date,
) {
  const { data, error } = await service
    .from("stamp_exceptions")
    .insert({
      pod_id: podId,
      diajukan_oleh: pengaju,
      alasan: "Cap customer tidak tersedia",
      status,
      created_at: iso(at),
      ...(status !== "diajukan"
        ? { diputuskan_oleh: pemutus, diputuskan_at: iso(diputuskanAt!) }
        : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function asli(key: string, at: Date, oleh: string) {
  const { error } = await service.from("pod_originals").insert({
    shipment_id: ids[key]!,
    diterima_at: iso(at),
    penerima: "Resepsionis Uji",
    cocok_dengan_foto: true,
    dicatat_oleh: oleh,
  });
  if (error) throw error;
}

async function laporan(
  akun: Akun,
  args: { dari?: string; sampai?: string; cs?: string; vendor?: string } = {},
): Promise<Laporan> {
  const { data, error } = await akun.client.rpc("laporan_pod", {
    _dari: args.dari ?? DARI,
    _sampai: args.sampai ?? SAMPAI,
    ...(args.cs ? { _cs_id: args.cs } : {}),
    ...(args.vendor ? { _vendor_id: args.vendor } : {}),
  });
  if (error) throw error;
  return data as unknown as Laporan;
}

const resiDi = (l: Laporan) => l.baris.map((b) => b.no_resi.slice(PREFIX.length));
const tolakNol = {
  buram: 0,
  halaman_kurang: 0,
  tanpa_tanda_tangan: 0,
  tanpa_cap: 0,
  resi_salah: 0,
  lainnya: 0,
};

beforeAll(async () => {
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  [admin, supervisor, csA, csB, trucking, vendor] = await Promise.all([
    login("admin.contoh@example.com"),
    login("supervisor.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("cs.b.contoh@example.com"),
    login("trucking.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);

  // Perhitungan batas kertas asli di bawah menganggap tidak ada hari libur 1-20 Maret 2025.
  const { count: libur } = await service
    .from("holidays")
    .select("tanggal", { count: "exact", head: true })
    .gte("tanggal", "2025-03-01")
    .lte("tanggal", "2025-03-20");
  if (libur !== 0)
    throw new Error("Ada hari libur 1-20 Maret 2025; angka uji perlu dihitung ulang");

  const { data: vs } = await service
    .from("vendors")
    .select("id, nama")
    .in("nama", ["PT Contoh Angkut Satu", "CV Contoh Kirim Dua"]);
  vendorSatu = vs!.find((v) => v.nama === "PT Contoh Angkut Satu")!.id;
  vendorDua = vs!.find((v) => v.nama === "CV Contoh Kirim Dua")!.id;
  const { data: vt, error: ve } = await service
    .from("vendors")
    .insert({ nama: VENDOR_SEMENTARA })
    .select("id")
    .single();
  if (ve) throw ve;
  vendorSementara = vt.id;

  const sup = supervisor.id;

  // A1 (cs A, tanpa vendor). Senin 03-03 00:30 WIB (UTC masih 03-02): masuk periode.
  // Unggah +2 jam, diterima +5 jam. Asli Kamis 03-06 10:00, batas Kamis 03-06 23:59:59: tepat.
  const a1 = wib("2025-03-03 00:30");
  await resi("A1", a1, {
    cs_id: csA.id,
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  await terima(await pod("A1", 1, plus(a1, 2), "DITERIMA"), csA.id, plus(a1, 5));
  await asli("A1", wib("2025-03-06 10:00"), csA.id);

  // A2 (cs A, vendor Satu). Kamis 03-06 10:00. v1 +4 jam ditolak "buram" +6 jam; v2 +30 jam
  // diterima +32 jam (lewat 24 jam). Asli Selasa 03-11 23:00; batas melewati akhir pekan:
  // Jumat 07, Senin 10, Selasa 11 23:59:59: tepat.
  const a2 = wib("2025-03-06 10:00");
  await resi("A2", a2, {
    cs_id: csA.id,
    vendor_id: vendorSatu,
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  await tolak(await pod("A2", 1, plus(a2, 4), "DITOLAK"), csA.id, plus(a2, 6), "buram");
  await terima(await pod("A2", 2, plus(a2, 30), "DITERIMA"), csA.id, plus(a2, 32));
  await asli("A2", wib("2025-03-11 23:00"), csA.id);

  // A3 (cs A, vendor Satu). Jumat 03-07 08:00. v1 +1 jam tanpa cap. Pengecualian pertama ditolak
  // supervisor, kedua disetujui; diterima +10 jam. Asli Kamis 03-13 09:00, batas Rabu 03-12
  // 23:59:59 (Senin 10, Selasa 11, Rabu 12): terlambat.
  const a3 = wib("2025-03-07 08:00");
  await resi("A3", a3, {
    cs_id: csA.id,
    vendor_id: vendorSatu,
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  const podA3 = await pod("A3", 1, plus(a3, 1), "DITERIMA", true);
  await pengecualian(podA3, csA.id, plus(a3, 1.5), "ditolak", sup, plus(a3, 2));
  const excA3 = await pengecualian(podA3, csA.id, plus(a3, 3), "disetujui", sup, plus(a3, 4));
  await terima(podA3, csA.id, plus(a3, 10), excA3);
  await asli("A3", wib("2025-03-13 09:00"), csA.id);

  // A4 (cs A, tanpa vendor). Selasa 03-04 12:00. Unggah +20 jam, masih menunggu verifikasi,
  // pengecualian masih diajukan. Asli belum diterima, batas Jumat 03-07 sudah lewat.
  const a4 = wib("2025-03-04 12:00");
  await resi("A4", a4, { cs_id: csA.id, photo_status: "MENUNGGU_VERIFIKASI" });
  const podA4 = await pod("A4", 1, plus(a4, 20), "MENUNGGU_VERIFIKASI", true);
  await pengecualian(podA4, csA.id, plus(a4, 21), "diajukan", null);

  // B1 (cs B, vendor Dua). Rabu 03-05 09:00. Unggah +3 jam, pengecualian +3.5 jam, ditolak
  // "tanpa_cap" +4 jam dan pengecualian ditutup sistem (ditolak, tanpa pemutus).
  const b1 = wib("2025-03-05 09:00");
  await resi("B1", b1, { cs_id: csB.id, vendor_id: vendorDua, photo_status: "DITOLAK" });
  const podB1 = await pod("B1", 1, plus(b1, 3), "DITOLAK", true);
  await pengecualian(podB1, csB.id, plus(b1, 3.5), "ditolak", null, plus(b1, 4));
  await tolak(podB1, csB.id, plus(b1, 4), "tanpa_cap");

  // B2 (cs B, vendor Satu). Rabu 03-05 15:00. Belum diunggah.
  await resi("B2", wib("2025-03-05 15:00"), { cs_id: csB.id, vendor_id: vendorSatu });

  // B3 (cs B, tanpa vendor). Senin 03-03 08:00. v1 +1 jam ditolak "resi_salah" +2 jam;
  // v2 +5 jam diterima +23 jam (masih dalam 24 jam). Asli Selasa 03-04 09:00: tepat.
  const b3 = wib("2025-03-03 08:00");
  await resi("B3", b3, {
    cs_id: csB.id,
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  await tolak(await pod("B3", 1, plus(b3, 1), "DITOLAK"), csB.id, plus(b3, 2), "resi_salah");
  await terima(await pod("B3", 2, plus(b3, 5), "DITERIMA"), csB.id, plus(b3, 23));
  await asli("B3", wib("2025-03-04 09:00"), csB.id);

  // Di luar periode (batas tanggal WIB): Minggu 03-02 23:30 WIB dan Sabtu 03-08 00:30 WIB
  // (UTC-nya 03-07 17:30).
  await resi("O1", wib("2025-03-02 23:30"), { cs_id: csA.id, vendor_id: vendorSatu });
  await resi("O2", wib("2025-03-08 00:30"), { cs_id: csB.id, vendor_id: vendorSatu });

  // Baru tiba (vendor sementara, periode kemarin s.d. hari ini).
  // R1: tiba 2 jam lalu, belum diunggah: belum dinilai untuk 24 jam dan kertas asli.
  // R2: tiba 3 jam lalu, unggah 2 jam lalu, diterima 1 jam lalu, asli diterima 30 menit lalu.
  const kini = new Date();
  await resi("R1", plus(kini, -2), { cs_id: csA.id, vendor_id: vendorSementara });
  await resi("R2", plus(kini, -3), {
    cs_id: csA.id,
    vendor_id: vendorSementara,
    photo_status: "DITERIMA",
    original_status: "DITERIMA_KANTOR",
  });
  await terima(await pod("R2", 1, plus(kini, -2), "DITERIMA"), csA.id, plus(kini, -1));
  await asli("R2", plus(kini, -0.5), csA.id);
});

afterAll(async () => {
  // pods, pod_reviews, stamp_exceptions, dan pod_originals ikut terhapus (cascade).
  await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  await service.from("vendors").delete().eq("nama", VENDOR_SEMENTARA);
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
});

describe("laporan_pod: angka dari skenario yang diketahui", () => {
  it("periode uji hanya berisi resi uji ini", async () => {
    const { count } = await service
      .from("shipments")
      .select("id", { count: "exact", head: true })
      .gte("arrival_at", "2025-03-01T00:00:00+07:00")
      .lt("arrival_at", "2025-03-10T00:00:00+07:00")
      .not("no_resi", "like", `${PREFIX}%`);
    expect(count).toBe(0);
  });

  it("admin tanpa saringan: semua resi uji dalam periode WIB", async () => {
    const l = await laporan(admin);
    // Urut arrival: A1 03-03 00:30, B3 03-03 08:00, A4 03-04, B1 03-05 09:00, B2 03-05 15:00,
    // A2 03-06, A3 03-07. O1 (03-02 23:30 WIB) dan O2 (03-08 00:30 WIB) di luar periode.
    expect(resiDi(l)).toEqual(["A1", "B3", "A4", "B1", "B2", "A2", "A3"]);
    expect(l.jumlah_resi).toBe(7);
    expect(l.cs_tersembunyi).toBe(false);
    expect(l.periode).toEqual({ dari: DARI, sampai: SAMPAI });
    // Diterima <= 24 jam: A1 (5 jam), A3 (10 jam), B3 (23 jam). A2 (32 jam), A4, B1, B2 tidak.
    expect(l.pod_24j).toEqual({ pembilang: 3, pembagi: 7 });
    // Arrival -> versi pertama: A1 2, A2 4, A3 1, A4 20, B1 3, B3 1 = 31 / 6 = 5.1667.
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 5.17, jumlah: 6 });
    // Unggah versi diterima -> diterima: A1 3, A2 2 (v2 +30 -> +32), A3 9, B3 18 = 32 / 4.
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 8, jumlah: 4 });
    expect(l.penolakan).toEqual({
      jumlah: 3,
      per_alasan: { ...tolakNol, buram: 1, tanpa_cap: 1, resi_salah: 1 },
    });
    // A3: ditolak + disetujui, A4: menunggu, B1: ditutup sistem (ditolak).
    expect(l.pengecualian_cap).toEqual({ diajukan: 4, menunggu: 1, disetujui: 1, ditolak: 2 });
    // Semua batas sudah lewat. Tepat: A1, A2, B3. Terlambat: A3. Belum diterima: A4, B1, B2.
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 3, pembagi: 7 });
    expect(l.antrean_per_cs).toEqual([
      {
        cs_id: csB.id,
        cs_nama: "CS B Contoh",
        menunggu_verifikasi: 0,
        ditolak: 1,
        belum_diunggah: 1,
      },
      {
        cs_id: csA.id,
        cs_nama: "CS A Contoh",
        menunggu_verifikasi: 1,
        ditolak: 0,
        belum_diunggah: 0,
      },
    ]);
  });

  it("baris per resi: waktu, jam, dan batas kertas asli melewati akhir pekan", async () => {
    const l = await laporan(admin);
    const b = (k: string) => l.baris.find((x) => x.no_resi === PREFIX + k)!;
    expect(b("A2")).toMatchObject({
      cs_nama: "CS A Contoh",
      vendor_nama: "PT Contoh Angkut Satu",
      photo_status: "DITERIMA",
      jam_arrival_unggah: 4,
      jam_unggah_diterima: 2,
      diterima_24j: false,
      jumlah_tolak: 1,
      asli_tepat_waktu: true,
    });
    expect(new Date(b("A2").unggah_pertama_at!).getTime()).toBe(
      plus(wib("2025-03-06 10:00"), 4).getTime(),
    );
    expect(new Date(b("A2").pod_diterima_at!).getTime()).toBe(
      plus(wib("2025-03-06 10:00"), 32).getTime(),
    );
    // Kamis -> Selasa 23:59:59 WIB.
    expect(new Date(b("A2").batas_asli).getTime()).toBe(
      new Date("2025-03-11T23:59:59+07:00").getTime(),
    );
    // Jumat -> Rabu 23:59:59 WIB, asli Kamis: terlambat.
    expect(new Date(b("A3").batas_asli).getTime()).toBe(
      new Date("2025-03-12T23:59:59+07:00").getTime(),
    );
    expect(b("A3")).toMatchObject({ diterima_24j: true, asli_tepat_waktu: false });
    expect(b("B2")).toMatchObject({
      photo_status: "BELUM_DIUNGGAH",
      unggah_pertama_at: null,
      jam_arrival_unggah: null,
      diterima_24j: false,
      asli_tepat_waktu: false,
      asli_diterima_at: null,
    });
    expect(b("B3")).toMatchObject({ jumlah_tolak: 1, jam_unggah_diterima: 18, diterima_24j: true });
  });

  it("supervisor_cs dan admin_trucking melihat angka yang sama dengan admin", async () => {
    for (const akun of [supervisor, trucking]) {
      const l = await laporan(akun);
      expect(resiDi(l)).toEqual(["A1", "B3", "A4", "B1", "B2", "A2", "A3"]);
      expect(l.pod_24j).toEqual({ pembilang: 3, pembagi: 7 });
      expect(l.asli_3_hari_kerja).toEqual({ pembilang: 3, pembagi: 7 });
    }
  });

  it("saringan admin: _cs_id cs A dan _vendor_id vendor Dua", async () => {
    const a = await laporan(admin, { cs: csA.id });
    expect(resiDi(a)).toEqual(["A1", "A4", "A2", "A3"]);
    const v = await laporan(admin, { vendor: vendorDua });
    expect(resiDi(v)).toEqual(["B1"]);
    expect(v.pod_24j).toEqual({ pembilang: 0, pembagi: 1 });
    expect(v.jam_arrival_unggah).toEqual({ rata_rata: 3, jumlah: 1 });
    // Tidak ada POD yang diterima: rata-rata tanpa data (pembagi nol).
    expect(v.jam_unggah_diterima).toEqual({ rata_rata: null, jumlah: 0 });
    expect(v.penolakan).toEqual({ jumlah: 1, per_alasan: { ...tolakNol, tanpa_cap: 1 } });
    expect(v.pengecualian_cap).toEqual({ diajukan: 1, menunggu: 0, disetujui: 0, ditolak: 1 });
    expect(v.asli_3_hari_kerja).toEqual({ pembilang: 0, pembagi: 1 });
  });

  it("resi yang baru tiba belum dinilai (tidak masuk pembagi)", async () => {
    const kini = new Date();
    const fmt = (d: Date) => new Date(d.getTime() + 7 * JAM).toISOString().slice(0, 10);
    const l = await laporan(admin, {
      dari: fmt(plus(kini, -24)),
      sampai: fmt(kini),
      vendor: vendorSementara,
    });
    expect(resiDi(l).sort()).toEqual(["R1", "R2"]);
    // R1 masih dalam 24 jam dan belum diterima; batas kertas asli belum lewat.
    expect(l.pod_24j).toEqual({ pembilang: 1, pembagi: 1 });
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 1, pembagi: 1 });
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 1, jumlah: 1 });
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 1, jumlah: 1 });
    const r1 = l.baris.find((b) => b.no_resi === PREFIX + "R1")!;
    expect(r1.diterima_24j).toBeNull();
    expect(r1.asli_tepat_waktu).toBeNull();
    expect(l.antrean_per_cs).toEqual([
      {
        cs_id: csA.id,
        cs_nama: "CS A Contoh",
        menunggu_verifikasi: 0,
        ditolak: 0,
        belum_diunggah: 1,
      },
    ]);
  });
});

describe("laporan_pod: isolasi cs dan vendor", () => {
  it("cs A hanya melihat resinya", async () => {
    const l = await laporan(csA);
    expect(resiDi(l)).toEqual(["A1", "A4", "A2", "A3"]);
    // Dalam 24 jam: A1, A3.
    expect(l.pod_24j).toEqual({ pembilang: 2, pembagi: 4 });
    // 2 + 20 + 4 + 1 = 27 / 4.
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 6.75, jumlah: 4 });
    // 3 + 2 + 9 = 14 / 3 = 4.6667.
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 4.67, jumlah: 3 });
    expect(l.penolakan).toEqual({ jumlah: 1, per_alasan: { ...tolakNol, buram: 1 } });
    expect(l.pengecualian_cap).toEqual({ diajukan: 3, menunggu: 1, disetujui: 1, ditolak: 1 });
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 2, pembagi: 4 });
    expect(l.antrean_per_cs).toEqual([
      {
        cs_id: csA.id,
        cs_nama: "CS A Contoh",
        menunggu_verifikasi: 1,
        ditolak: 0,
        belum_diunggah: 0,
      },
    ]);
  });

  it("cs B hanya melihat resinya", async () => {
    const l = await laporan(csB);
    expect(resiDi(l)).toEqual(["B3", "B1", "B2"]);
    expect(l.pod_24j).toEqual({ pembilang: 1, pembagi: 3 });
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 2, jumlah: 2 });
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 18, jumlah: 1 });
    expect(l.penolakan).toEqual({
      jumlah: 2,
      per_alasan: { ...tolakNol, tanpa_cap: 1, resi_salah: 1 },
    });
    expect(l.pengecualian_cap).toEqual({ diajukan: 1, menunggu: 0, disetujui: 0, ditolak: 1 });
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 1, pembagi: 3 });
    expect(l.antrean_per_cs.map((a) => a.cs_id)).toEqual([csB.id]);
  });

  it("cs A yang menyaring cs B atau vendor Dua tidak mendapat apa pun (pembagi nol)", async () => {
    for (const args of [{ cs: csB.id }, { vendor: vendorDua }]) {
      const l = await laporan(csA, args);
      expect(l.jumlah_resi).toBe(0);
      expect(l.baris).toEqual([]);
      expect(l.pod_24j).toEqual({ pembilang: 0, pembagi: 0 });
      expect(l.asli_3_hari_kerja).toEqual({ pembilang: 0, pembagi: 0 });
      expect(l.jam_arrival_unggah).toEqual({ rata_rata: null, jumlah: 0 });
      expect(l.jam_unggah_diterima).toEqual({ rata_rata: null, jumlah: 0 });
      expect(l.penolakan).toEqual({ jumlah: 0, per_alasan: tolakNol });
      expect(l.pengecualian_cap).toEqual({ diajukan: 0, menunggu: 0, disetujui: 0, ditolak: 0 });
      expect(l.antrean_per_cs).toEqual([]);
    }
  });

  it("koordinator vendor hanya melihat resi vendornya, tanpa nama CS", async () => {
    const l = await laporan(vendor);
    // Vendor Satu: A2, A3, B2 (O1 dan O2 di luar periode).
    expect(resiDi(l)).toEqual(["B2", "A2", "A3"]);
    expect(l.cs_tersembunyi).toBe(true);
    expect(l.baris.every((b) => b.cs_nama === null)).toBe(true);
    expect(l.pod_24j).toEqual({ pembilang: 1, pembagi: 3 });
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 2.5, jumlah: 2 });
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 5.5, jumlah: 2 });
    expect(l.penolakan).toEqual({ jumlah: 1, per_alasan: { ...tolakNol, buram: 1 } });
    expect(l.pengecualian_cap).toEqual({ diajukan: 2, menunggu: 0, disetujui: 1, ditolak: 1 });
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 1, pembagi: 3 });
    // Antrean digabung tanpa id dan nama CS.
    expect(l.antrean_per_cs).toEqual([
      { cs_id: null, cs_nama: null, menunggu_verifikasi: 0, ditolak: 0, belum_diunggah: 1 },
    ]);
  });

  it("saringan vendor tidak memperluas: vendor lain kosong, saringan cs mempersempit", async () => {
    const dua = await laporan(vendor, { vendor: vendorDua });
    expect(dua.jumlah_resi).toBe(0);
    expect(dua.pod_24j).toEqual({ pembilang: 0, pembagi: 0 });
    const sementara = await laporan(vendor, {
      dari: "2026-12-01",
      sampai: "2026-12-31",
      vendor: vendorSementara,
    });
    expect(sementara.jumlah_resi).toBe(0);
    const a = await laporan(vendor, { cs: csA.id });
    expect(resiDi(a)).toEqual(["A2", "A3"]);
  });
});

describe("laporan_pod: validasi dan hak eksekusi", () => {
  it("periode terbalik atau lebih dari 366 hari ditolak", async () => {
    const r1 = await admin.client.rpc("laporan_pod", { _dari: SAMPAI, _sampai: DARI });
    expect(r1.error?.code).toBe("22023");
    expect(r1.error?.message).toBe("Tanggal awal periode tidak boleh setelah tanggal akhir");
    const r2 = await admin.client.rpc("laporan_pod", {
      _dari: "2024-01-01",
      _sampai: "2025-01-01",
    });
    expect(r2.error?.code).toBe("22023");
    expect(r2.error?.message).toBe("Periode laporan maksimal 366 hari");
    const r3 = await admin.client.rpc("laporan_pod", {
      _dari: "2024-01-01",
      _sampai: "2024-12-31",
    });
    expect(r3.error).toBeNull();
  });

  it("anon tidak bisa memanggil laporan_pod", async () => {
    const anon = createClient<Database>(url, anonKey, opts);
    const { data, error } = await anon.rpc("laporan_pod", { _dari: DARI, _sampai: SAMPAI });
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });
});
