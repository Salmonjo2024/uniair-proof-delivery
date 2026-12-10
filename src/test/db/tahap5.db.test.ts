// Uji Tahap 5 lewat API Supabase sungguhan: RPC laporan_pod (angka metrik, pembagi nol, periode
// WIB, isolasi cs A/B dan vendor). Data uji dibuat langsung dengan service role dengan waktu yang
// diketahui, supaya setiap angka bisa dihitung manual di bawah.
//
// Periode uji 2025-03-03 (Senin) s.d. 2025-03-07 (Jumat) WIB. Database dipakai bersama, jadi uji
// tidak menganggap periode itu kosong: hasil laporan_pod diambil dulu (garis dasar) per peran dan
// saringan sebelum data uji dibuat, lalu yang diperiksa adalah selisihnya. Pemeriksaan per baris
// hanya melihat baris berawalan PREFIX. Uji yang hasilnya mutlak hanya memakai vendor sementara
// (hanya resi uji yang memakainya) atau sifat keamanan (cs A tidak pernah melihat resi cs B).
// Resi uji RS-CONTOH-UJI-T5-* didaftarkan di penjadwal_kecuali_uji dan dihapus di afterAll.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";
import type { Laporan, RataJam } from "@/lib/laporan";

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
let vendorSatu: string, vendorDua: string, vendorSementara: string, sopirUniair: string;
const ids: Record<string, string> = {};

type Shipment = Database["public"]["Tables"]["shipments"]["Insert"];

async function resi(key: string, arrival: Date | null, extra: Partial<Shipment>) {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: `PT Uji Laporan ${key}`,
      alamat: "Jl. Uji Laporan 5",
      jumlah_koli: 1,
      arrival_at: arrival ? iso(arrival) : null,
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

/** Baris uji ini saja (berawalan PREFIX), tanpa awalan. */
const resiDi = (l: Laporan) =>
  l.baris.filter((b) => b.no_resi.startsWith(PREFIX)).map((b) => b.no_resi.slice(PREFIX.length));
const tolakNol = {
  buram: 0,
  halaman_kurang: 0,
  tanpa_tanda_tangan: 0,
  tanpa_cap: 0,
  resi_salah: 0,
  lainnya: 0,
};

type Args = { dari?: string; sampai?: string; cs?: string; vendor?: string };

// Kombinasi peran dan saringan yang diambil garis dasarnya sebelum data uji dibuat.
const KASUS: [string, () => Akun, () => Args][] = [
  ["admin", () => admin, () => ({})],
  ["supervisor", () => supervisor, () => ({})],
  ["trucking", () => trucking, () => ({})],
  ["adminCsA", () => admin, () => ({ cs: csA.id })],
  ["adminVendorDua", () => admin, () => ({ vendor: vendorDua })],
  ["csA", () => csA, () => ({})],
  ["csB", () => csB, () => ({})],
  ["vendor", () => vendor, () => ({})],
  ["vendorCsA", () => vendor, () => ({ cs: csA.id })],
];
const dasar: Record<string, Laporan> = {};

/** Angka hitungan laporan dalam bentuk datar, untuk dibandingkan sebagai selisih. */
function datar(l: Laporan): Record<string, number> {
  return {
    jumlah_resi: l.jumlah_resi,
    pod_24j_pembilang: l.pod_24j.pembilang,
    pod_24j_pembagi: l.pod_24j.pembagi,
    arrival_unggah_jumlah: l.jam_arrival_unggah.jumlah,
    unggah_diterima_jumlah: l.jam_unggah_diterima.jumlah,
    tolak: l.penolakan.jumlah,
    ...Object.fromEntries(
      Object.entries(l.penolakan.per_alasan).map(([k, v]) => [`tolak_${k}`, v]),
    ),
    exc_diajukan: l.pengecualian_cap.diajukan,
    exc_menunggu: l.pengecualian_cap.menunggu,
    exc_disetujui: l.pengecualian_cap.disetujui,
    exc_ditolak: l.pengecualian_cap.ditolak,
    exc_ditutup_sistem: l.pengecualian_cap.ditutup_sistem,
    asli_pembilang: l.asli_3_hari_kerja.pembilang,
    asli_pembagi: l.asli_3_hari_kerja.pembagi,
  };
}

function selisih(sesudah: Laporan, sebelum: Laporan): Record<string, number> {
  const a = datar(sesudah);
  const b = datar(sebelum);
  return Object.fromEntries(Object.keys(a).map((k) => [k, a[k]! - (b[k] ?? 0)]));
}

/** Selisih yang diharapkan: semua angka 0 kecuali yang disebut. */
function harap(isi: Record<string, number>): Record<string, number> {
  const nol = Object.fromEntries(Object.keys(datar(dasar["admin"]!)).map((k) => [k, 0]));
  return { ...nol, ...isi };
}

/** Rata-rata gabungan garis dasar + data uji (jumlah jam uji dan banyaknya) dengan toleransi pembulatan. */
function cekRata(sesudah: RataJam, sebelum: RataJam, jumlahJam: number, n: number) {
  expect(sesudah.jumlah).toBe(sebelum.jumlah + n);
  if (sesudah.jumlah === 0) {
    expect(sesudah.rata_rata).toBeNull();
    return;
  }
  const harapan = ((sebelum.rata_rata ?? 0) * sebelum.jumlah + jumlahJam) / sesudah.jumlah;
  expect(Math.abs(sesudah.rata_rata! - harapan)).toBeLessThanOrEqual(0.011);
}

/**
 * Selisih antrean per CS (kunci cs_id, "null" untuk baris tanpa id) yang tidak nol. Bila `hanya`
 * diisi, hanya kunci itu yang dibandingkan: antrean CS lain di DB bersama bisa berubah karena resi
 * sungguhan selama uji berjalan.
 */
function selisihAntrean(
  sesudah: Laporan,
  sebelum: Laporan,
  hanya?: (string | null)[],
): Record<string, number[]> {
  const peta = (l: Laporan) =>
    new Map(
      l.antrean_per_cs.map((a) => [
        a.cs_id ?? "null",
        [a.menunggu_verifikasi, a.ditolak, a.belum_diunggah],
      ]),
    );
  const a = peta(sesudah);
  const b = peta(sebelum);
  const hasil: Record<string, number[]> = {};
  const kunci = hanya ? hanya.map((k) => k ?? "null") : [...new Set([...a.keys(), ...b.keys()])];
  for (const k of kunci) {
    const x = a.get(k) ?? [0, 0, 0];
    const y = b.get(k) ?? [0, 0, 0];
    const d = x.map((v, i) => v - y[i]!);
    if (d.some((v) => v !== 0)) hasil[k] = d;
  }
  return hasil;
}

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

  const { data: drv } = await service
    .from("drivers")
    .select("id")
    .eq("hp", "+628000000001")
    .single();
  sopirUniair = drv!.id;

  // Garis dasar sebelum data uji dibuat (database bersama: bisa sudah berisi data lain).
  const ambil = await Promise.all(
    KASUS.map(async ([nama, akun, args]) => [nama, await laporan(akun(), args())] as const),
  );
  for (const [nama, l] of ambil) dasar[nama] = l;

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

  // U1 (cs B, tanpa vendor). Selasa 03-04 10:00, tetapi POD diunggah 1 jam SEBELUM arrival (arrival
  // dicatat belakangan), diterima +2 jam. Tidak masuk rata-rata arrival->unggah dan rasio 24 jam;
  // unggah->diterima tetap 3 jam. Asli belum diterima, batas Jumat 03-07 sudah lewat.
  const u1 = wib("2025-03-04 10:00");
  await resi("U1", u1, { cs_id: csB.id, photo_status: "DITERIMA" });
  await terima(await pod("U1", 1, plus(u1, -1), "DITERIMA"), csB.id, plus(u1, 2));

  // Di luar periode (batas tanggal WIB), keduanya belum diunggah sehingga tetap di antrean saat ini:
  // Minggu 03-02 23:30 WIB dan Sabtu 03-08 00:30 WIB (UTC-nya 03-07 17:30).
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

  // Belum tiba (arrival kosong, vendor sementara, cs A). N1 punya tautan unggah aktif: masuk
  // antrean saat ini sebagai belum diunggah. N2 tanpa tautan: belum menjadi antrean.
  await resi("N1", null, { cs_id: csA.id, vendor_id: vendorSementara });
  await resi("N2", null, { cs_id: csA.id, vendor_id: vendorSementara });
  const tautan = await service.from("pod_upload_links").insert({
    shipment_id: ids["N1"]!,
    driver_id: sopirUniair,
    status: "aktif",
    expires_at: iso(plus(kini, 24)),
  });
  if (tautan.error) throw tautan.error;
});

afterAll(async () => {
  // pods, pod_reviews, stamp_exceptions, pod_originals, dan pod_upload_links ikut terhapus
  // (cascade). Urutan dijaga: baris pengecualian penjadwal dihapus terakhir, dan tidak dihapus bila
  // resi uji gagal dihapus (agar cron tetap tidak menyentuh sisa resi uji).
  const r = await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  if (r.error) {
    console.error("Gagal menghapus resi uji T5:", r.error.message);
    throw r.error;
  }
  const galat: string[] = [];
  const v = await service.from("vendors").delete().eq("nama", VENDOR_SEMENTARA);
  if (v.error) galat.push(`vendor sementara: ${v.error.message}`);
  const k = await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
  if (k.error) galat.push(`penjadwal_kecuali_uji: ${k.error.message}`);
  if (galat.length > 0) {
    console.error("Pembersihan uji T5 tidak lengkap:", galat.join("; "));
    throw new Error(`Pembersihan uji T5 tidak lengkap: ${galat.join("; ")}`);
  }
});

const PESERTA_PERIODE = ["A1", "B3", "U1", "A4", "B1", "B2", "A2", "A3"];

describe("laporan_pod: selisih dari garis dasar untuk skenario yang diketahui", () => {
  it("admin tanpa saringan: semua resi uji dalam periode WIB", async () => {
    const l = await laporan(admin);
    const b = dasar["admin"]!;
    // Urut arrival: A1 03-03 00:30, B3 03-03 08:00, U1 03-04 10:00, A4 03-04 12:00, B1 03-05 09:00,
    // B2 03-05 15:00, A2 03-06, A3 03-07. O1 (03-02 23:30 WIB), O2 (03-08 00:30 WIB), R*, dan N*
    // di luar periode.
    expect(resiDi(l)).toEqual(PESERTA_PERIODE);
    expect(l.cs_tersembunyi).toBe(false);
    expect(l.periode).toEqual({ dari: DARI, sampai: SAMPAI });
    expect(selisih(l, b)).toEqual(
      harap({
        jumlah_resi: 8,
        // Diterima <= 24 jam: A1 (5 jam), A3 (10 jam), B3 (23 jam). A2 (32 jam), A4, B1, B2 tidak.
        // U1 (unggah sebelum arrival) tidak dinilai.
        pod_24j_pembilang: 3,
        pod_24j_pembagi: 7,
        // A1, A2, A3, A4, B1, B3 (U1 tidak).
        arrival_unggah_jumlah: 6,
        // A1, A2, A3, B3, U1.
        unggah_diterima_jumlah: 5,
        tolak: 3,
        tolak_buram: 1,
        tolak_tanpa_cap: 1,
        tolak_resi_salah: 1,
        // A3: ditolak + disetujui, A4: menunggu, B1: ditutup sistem (ditolak).
        exc_diajukan: 4,
        exc_menunggu: 1,
        exc_disetujui: 1,
        // A3 ditolak supervisor; B1 ditutup sistem saat POD-nya ditolak (tanpa pemutus).
        exc_ditolak: 1,
        exc_ditutup_sistem: 1,
        // Semua batas sudah lewat. Tepat: A1, A2, B3. Terlambat: A3. Belum: A4, B1, B2, U1.
        asli_pembilang: 3,
        asli_pembagi: 8,
      }),
    );
    // Arrival -> versi pertama: A1 2, A2 4, A3 1, A4 20, B1 3, B3 1 = 31 jam dari 6 resi.
    cekRata(l.jam_arrival_unggah, b.jam_arrival_unggah, 31, 6);
    // Unggah versi diterima -> diterima: A1 3, A2 2, A3 9, B3 18, U1 3 = 35 jam dari 5 resi.
    cekRata(l.jam_unggah_diterima, b.jam_unggah_diterima, 35, 5);
    // Antrean saat ini (tidak terikat periode): cs A = A4 menunggu; O1, R1, N1 belum diunggah
    // (N2 tanpa arrival dan tanpa tautan tidak dihitung). cs B = B1 ditolak; B2, O2 belum diunggah.
    expect(selisihAntrean(l, b, [csA.id, csB.id])).toEqual({
      [csA.id]: [1, 0, 3],
      [csB.id]: [0, 1, 2],
    });
  });

  it("baris per resi: waktu, jam, unggah sebelum arrival, dan batas kertas asli", async () => {
    const l = await laporan(admin);
    const b = (k: string) => l.baris.find((x) => x.no_resi === PREFIX + k)!;
    expect(b("A2")).toMatchObject({
      cs_nama: "CS A Contoh",
      vendor_nama: "PT Contoh Angkut Satu",
      photo_status: "DITERIMA",
      jam_arrival_unggah: 4,
      jam_unggah_diterima: 2,
      diterima_24j: false,
      unggah_sebelum_arrival: false,
      jumlah_tolak: 1,
      asli_tepat_waktu: true,
    });
    expect(new Date(b("A2").unggah_pertama_at!).getTime()).toBe(
      plus(wib("2025-03-06 10:00"), 4).getTime(),
    );
    expect(new Date(b("A2").pod_diterima_at!).getTime()).toBe(
      plus(wib("2025-03-06 10:00"), 32).getTime(),
    );
    // Kamis -> Selasa 23:59:59 WIB (melewati akhir pekan).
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
    // Unggah sebelum arrival: tanpa jam negatif, tidak dinilai untuk 24 jam.
    expect(b("U1")).toMatchObject({
      unggah_sebelum_arrival: true,
      jam_arrival_unggah: null,
      diterima_24j: null,
      jam_unggah_diterima: 3,
      asli_tepat_waktu: false,
    });
  });

  it("supervisor_cs dan admin_trucking mendapat selisih yang sama dengan admin", async () => {
    const admin_ = selisih(await laporan(admin), dasar["admin"]!);
    for (const [nama, akun] of [
      ["supervisor", supervisor],
      ["trucking", trucking],
    ] as const) {
      const l = await laporan(akun);
      expect(resiDi(l)).toEqual(PESERTA_PERIODE);
      expect(selisih(l, dasar[nama]!)).toEqual(admin_);
      expect(selisihAntrean(l, dasar[nama]!, [csA.id, csB.id])).toEqual({
        [csA.id]: [1, 0, 3],
        [csB.id]: [0, 1, 2],
      });
    }
  });

  it("saringan admin: _cs_id cs A dan _vendor_id vendor Dua", async () => {
    const a = await laporan(admin, { cs: csA.id });
    expect(resiDi(a)).toEqual(["A1", "A4", "A2", "A3"]);
    expect(selisihAntrean(a, dasar["adminCsA"]!)).toEqual({ [csA.id]: [1, 0, 3] });
    const v = await laporan(admin, { vendor: vendorDua });
    const b = dasar["adminVendorDua"]!;
    expect(resiDi(v)).toEqual(["B1"]);
    expect(selisih(v, b)).toEqual(
      harap({
        jumlah_resi: 1,
        pod_24j_pembagi: 1,
        arrival_unggah_jumlah: 1,
        tolak: 1,
        tolak_tanpa_cap: 1,
        exc_diajukan: 1,
        exc_ditutup_sistem: 1,
        asli_pembagi: 1,
      }),
    );
    cekRata(v.jam_arrival_unggah, b.jam_arrival_unggah, 3, 1);
    // Tidak ada POD vendor Dua uji yang diterima.
    cekRata(v.jam_unggah_diterima, b.jam_unggah_diterima, 0, 0);
    expect(selisihAntrean(v, b, [csA.id, csB.id])).toEqual({ [csB.id]: [0, 1, 0] });
  });

  it("resi yang baru tiba belum dinilai (tidak masuk pembagi); hasil mutlak lewat vendor sementara", async () => {
    const kini = new Date();
    const fmt = (d: Date) => new Date(d.getTime() + 7 * JAM).toISOString().slice(0, 10);
    const l = await laporan(admin, {
      dari: fmt(plus(kini, -24)),
      sampai: fmt(kini),
      vendor: vendorSementara,
    });
    // Hanya resi uji yang memakai vendor sementara, jadi angka di sini mutlak. N1/N2 tanpa arrival.
    expect(resiDi(l).sort()).toEqual(["R1", "R2"]);
    expect(l.jumlah_resi).toBe(2);
    // R1 masih dalam 24 jam dan belum diterima; batas kertas asli belum lewat.
    expect(l.pod_24j).toEqual({ pembilang: 1, pembagi: 1 });
    expect(l.asli_3_hari_kerja).toEqual({ pembilang: 1, pembagi: 1 });
    expect(l.jam_arrival_unggah).toEqual({ rata_rata: 1, jumlah: 1 });
    expect(l.jam_unggah_diterima).toEqual({ rata_rata: 1, jumlah: 1 });
    const r1 = l.baris.find((b) => b.no_resi === PREFIX + "R1")!;
    expect(r1.diterima_24j).toBeNull();
    expect(r1.asli_tepat_waktu).toBeNull();
    // Antrean saat ini: R1 dan N1 (tautan aktif); N2 tidak.
    expect(l.antrean_per_cs).toEqual([
      {
        cs_id: csA.id,
        cs_nama: "CS A Contoh",
        menunggu_verifikasi: 0,
        ditolak: 0,
        belum_diunggah: 2,
      },
    ]);
  });

  it("antrean saat ini tidak terikat periode: periode tanpa resi tetap menampilkan antrean", async () => {
    const l = await laporan(admin, {
      dari: "2025-04-01",
      sampai: "2025-04-02",
      vendor: vendorSementara,
    });
    expect(l.jumlah_resi).toBe(0);
    expect(l.baris).toEqual([]);
    expect(l.pod_24j).toEqual({ pembilang: 0, pembagi: 0 });
    expect(l.antrean_per_cs).toEqual([
      {
        cs_id: csA.id,
        cs_nama: "CS A Contoh",
        menunggu_verifikasi: 0,
        ditolak: 0,
        belum_diunggah: 2,
      },
    ]);
  });
});

describe("laporan_pod: isolasi cs dan vendor", () => {
  it("cs A hanya melihat resinya", async () => {
    const l = await laporan(csA);
    const b = dasar["csA"]!;
    expect(resiDi(l)).toEqual(["A1", "A4", "A2", "A3"]);
    expect(l.baris.every((x) => x.cs_nama === "CS A Contoh")).toBe(true);
    expect(selisih(l, b)).toEqual(
      harap({
        jumlah_resi: 4,
        // Dalam 24 jam: A1, A3.
        pod_24j_pembilang: 2,
        pod_24j_pembagi: 4,
        arrival_unggah_jumlah: 4,
        unggah_diterima_jumlah: 3,
        tolak: 1,
        tolak_buram: 1,
        exc_diajukan: 3,
        exc_menunggu: 1,
        exc_disetujui: 1,
        exc_ditolak: 1,
        asli_pembilang: 2,
        asli_pembagi: 4,
      }),
    );
    // 2 + 20 + 4 + 1 = 27 jam dari 4 resi; 3 + 2 + 9 = 14 jam dari 3 resi.
    cekRata(l.jam_arrival_unggah, b.jam_arrival_unggah, 27, 4);
    cekRata(l.jam_unggah_diterima, b.jam_unggah_diterima, 14, 3);
    expect(l.antrean_per_cs.every((a) => a.cs_id === csA.id)).toBe(true);
    expect(selisihAntrean(l, b)).toEqual({ [csA.id]: [1, 0, 3] });
  });

  it("cs B hanya melihat resinya", async () => {
    const l = await laporan(csB);
    const b = dasar["csB"]!;
    expect(resiDi(l)).toEqual(["B3", "U1", "B1", "B2"]);
    expect(selisih(l, b)).toEqual(
      harap({
        jumlah_resi: 4,
        pod_24j_pembilang: 1,
        pod_24j_pembagi: 3,
        arrival_unggah_jumlah: 2,
        unggah_diterima_jumlah: 2,
        tolak: 2,
        tolak_tanpa_cap: 1,
        tolak_resi_salah: 1,
        exc_diajukan: 1,
        exc_ditutup_sistem: 1,
        asli_pembilang: 1,
        asli_pembagi: 4,
      }),
    );
    // B1 3 + B3 1 = 4 jam dari 2 resi; B3 18 + U1 3 = 21 jam dari 2 resi.
    cekRata(l.jam_arrival_unggah, b.jam_arrival_unggah, 4, 2);
    cekRata(l.jam_unggah_diterima, b.jam_unggah_diterima, 21, 2);
    expect(l.antrean_per_cs.every((a) => a.cs_id === csB.id)).toBe(true);
    expect(selisihAntrean(l, b)).toEqual({ [csB.id]: [0, 1, 2] });
  });

  it("cs A yang menyaring cs B atau vendor Dua tidak mendapat apa pun (pembagi nol)", async () => {
    // _cs_id cs B: mutlak nol (cs A tidak pernah melihat resi cs B), termasuk semua pembagi nol.
    // _vendor_id vendor Dua: database bersama bisa berisi resi cs A milik vendor Dua, jadi yang
    // diperiksa hanya bahwa tidak ada resi uji dan tidak ada baris milik CS lain.
    for (const args of [{ cs: csB.id }, { vendor: vendorDua }]) {
      const l = await laporan(csA, args);
      expect(resiDi(l)).toEqual([]);
      if (args.cs) {
        expect(l.jumlah_resi).toBe(0);
        expect(l.baris).toEqual([]);
        expect(l.pod_24j).toEqual({ pembilang: 0, pembagi: 0 });
        expect(l.asli_3_hari_kerja).toEqual({ pembilang: 0, pembagi: 0 });
        expect(l.jam_arrival_unggah).toEqual({ rata_rata: null, jumlah: 0 });
        expect(l.jam_unggah_diterima).toEqual({ rata_rata: null, jumlah: 0 });
        expect(l.penolakan).toEqual({ jumlah: 0, per_alasan: tolakNol });
        expect(l.pengecualian_cap).toEqual({
          diajukan: 0,
          menunggu: 0,
          disetujui: 0,
          ditolak: 0,
          ditutup_sistem: 0,
        });
        expect(l.antrean_per_cs).toEqual([]);
      } else {
        // Tidak pernah ada baris cs lain.
        expect(l.antrean_per_cs.every((a) => a.cs_id === csA.id)).toBe(true);
        expect(l.baris.every((x) => x.cs_nama === "CS A Contoh")).toBe(true);
      }
    }
  });

  it("koordinator vendor hanya melihat resi vendornya, tanpa nama CS", async () => {
    const l = await laporan(vendor);
    const b = dasar["vendor"]!;
    // Vendor Satu: B2, A2, A3 (O1 dan O2 di luar periode).
    expect(resiDi(l)).toEqual(["B2", "A2", "A3"]);
    expect(l.cs_tersembunyi).toBe(true);
    expect(l.baris.every((x) => x.cs_nama === null)).toBe(true);
    expect(l.antrean_per_cs.every((a) => a.cs_id === null && a.cs_nama === null)).toBe(true);
    expect(selisih(l, b)).toEqual(
      harap({
        jumlah_resi: 3,
        pod_24j_pembilang: 1,
        pod_24j_pembagi: 3,
        arrival_unggah_jumlah: 2,
        unggah_diterima_jumlah: 2,
        tolak: 1,
        tolak_buram: 1,
        exc_diajukan: 2,
        exc_disetujui: 1,
        exc_ditolak: 1,
        asli_pembilang: 1,
        asli_pembagi: 3,
      }),
    );
    // A2 4 + A3 1 = 5 jam; A2 2 + A3 9 = 11 jam.
    cekRata(l.jam_arrival_unggah, b.jam_arrival_unggah, 5, 2);
    cekRata(l.jam_unggah_diterima, b.jam_unggah_diterima, 11, 2);
    // Antrean digabung tanpa id CS: B2, O1, O2 belum diunggah.
    expect(selisihAntrean(l, b)).toEqual({ null: [0, 0, 3] });
  });

  it("saringan vendor tidak memperluas: vendor lain kosong, saringan cs mempersempit", async () => {
    // Mutlak: koordinator vendor Satu tidak pernah melihat resi vendor lain.
    for (const args of [
      { vendor: vendorDua },
      { dari: "2026-12-01", sampai: "2026-12-31", vendor: vendorSementara },
    ]) {
      const l = await laporan(vendor, args);
      expect(l.jumlah_resi).toBe(0);
      expect(l.pod_24j).toEqual({ pembilang: 0, pembagi: 0 });
      expect(l.antrean_per_cs).toEqual([]);
    }
    const a = await laporan(vendor, { cs: csA.id });
    expect(resiDi(a)).toEqual(["A2", "A3"]);
    // O1 (cs A, vendor Satu) di antrean saat ini.
    expect(selisihAntrean(a, dasar["vendorCsA"]!)).toEqual({ null: [0, 0, 1] });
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
