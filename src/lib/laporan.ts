// Laporan POD (Tahap 5). Angka dihitung di server oleh RPC `laporan_pod`; modul ini hanya
// memformat (persen beserta pembagi, rata-rata jam) dan menyusun CSV.
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { netralkanRumus, toCsv } from "@/lib/csv";
import { hasAnyRole, type Me } from "@/lib/session";
import {
  ORIGINAL_STATUS_LABEL,
  PHOTO_STATUS_LABEL,
  type OriginalStatus,
  type PhotoStatus,
} from "@/lib/shipments";
import { REJECT_REASON_LABEL, type RejectReason } from "@/lib/trucking";

export const BELUM_ADA_DATA = "belum ada data";

export type Rasio = { pembilang: number; pembagi: number };
export type RataJam = { rata_rata: number | null; jumlah: number };

export type AntreanCs = {
  cs_id: string | null;
  cs_nama: string | null;
  menunggu_verifikasi: number;
  ditolak: number;
  belum_diunggah: number;
};

export type BarisLaporan = {
  shipment_id: string;
  no_resi: string;
  customer: string;
  cs_nama: string | null;
  vendor_nama: string | null;
  arrival_at: string;
  photo_status: PhotoStatus;
  unggah_pertama_at: string | null;
  pod_diterima_at: string | null;
  jam_arrival_unggah: number | null;
  jam_unggah_diterima: number | null;
  /**
   * null = belum dinilai (masih dalam 24 jam sejak arrival dan belum diterima) atau tidak dinilai
   * (unggah_sebelum_arrival).
   */
  diterima_24j: boolean | null;
  /** POD versi pertama diunggah sebelum arrival: tidak masuk rata-rata arrival->unggah dan rasio 24 jam. */
  unggah_sebelum_arrival: boolean;
  jumlah_tolak: number;
  original_status: OriginalStatus;
  batas_asli: string;
  asli_diterima_at: string | null;
  /** null = belum dinilai (batas 3 hari kerja belum lewat dan kertas asli belum diterima). */
  asli_tepat_waktu: boolean | null;
};

export type Laporan = {
  periode: { dari: string; sampai: string };
  filter: { cs_id: string | null; vendor_id: string | null };
  /** true untuk koordinator vendor: nama dan id CS tidak dikirim server. */
  cs_tersembunyi: boolean;
  jumlah_resi: number;
  pod_24j: Rasio;
  jam_arrival_unggah: RataJam;
  jam_unggah_diterima: RataJam;
  penolakan: { jumlah: number; per_alasan: Record<RejectReason, number> };
  /** ditolak: diputuskan supervisor; ditutup_sistem: ditutup otomatis karena POD-nya ditolak. */
  pengecualian_cap: {
    diajukan: number;
    menunggu: number;
    disetujui: number;
    ditolak: number;
    ditutup_sistem: number;
  };
  asli_3_hari_kerja: Rasio;
  antrean_per_cs: AntreanCs[];
  baris: BarisLaporan[];
};

export type FilterLaporan = {
  dari: string;
  sampai: string;
  csId: string | null;
  vendorId: string | null;
};

export const laporanQuery = (f: FilterLaporan) =>
  queryOptions({
    queryKey: ["laporan_pod", f.dari, f.sampai, f.csId, f.vendorId],
    queryFn: async (): Promise<Laporan> => {
      const { data, error } = await supabase.rpc("laporan_pod", {
        _dari: f.dari,
        _sampai: f.sampai,
        ...(f.csId ? { _cs_id: f.csId } : {}),
        ...(f.vendorId ? { _vendor_id: f.vendorId } : {}),
      });
      if (error) throw error;
      return data as unknown as Laporan;
    },
  });

/**
 * Pilihan saringan CS: CS yang punya resi (cs_id hanya bisa diisi akun berperan cs). Diambil dari
 * resi karena supervisor_cs dan admin_trucking tidak bisa membaca peran pengguna lain lewat RLS.
 */
export const pilihanCsQuery = () =>
  queryOptions({
    queryKey: ["laporan_pod", "pilihan_cs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shipments")
        .select("cs_id, cs:profiles(nama,email)")
        .not("cs_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return pilihanCs(data);
    },
  });

/** Daftar CS unik dari baris resi, urut nama. */
export function pilihanCs(
  rows: { cs_id: string | null; cs: { nama: string; email: string } | null }[],
): { id: string; nama: string }[] {
  const peta = new Map<string, string>();
  for (const r of rows) {
    if (r.cs_id && !peta.has(r.cs_id)) peta.set(r.cs_id, r.cs?.nama || r.cs?.email || "CS");
  }
  return [...peta]
    .map(([id, nama]) => ({ id, nama }))
    .sort((a, b) => a.nama.localeCompare(b.nama, "id"));
}

/** Halaman laporan: staf internal dan koordinator vendor (server membatasi ke vendornya). */
export function bolehLihatLaporan(me: Pick<Me, "roles"> | null | undefined): boolean {
  return hasAnyRole(me, ["admin", "supervisor_cs", "cs", "admin_trucking", "vendor_koordinator"]);
}

/** Saringan CS hanya berguna bagi peran yang melihat resi semua CS. */
export function bolehSaringCs(me: Pick<Me, "roles"> | null | undefined): boolean {
  return hasAnyRole(me, ["admin", "supervisor_cs", "admin_trucking"]);
}

/** Saringan vendor untuk staf internal; koordinator vendor selalu hanya vendornya. */
export function bolehSaringVendor(me: Pick<Me, "roles"> | null | undefined): boolean {
  return hasAnyRole(me, ["admin", "supervisor_cs", "cs", "admin_trucking"]);
}

const WIB_MS = 7 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** Tanggal WIB (YYYY-MM-DD) dari sebuah waktu. WIB tidak punya musim panas, jadi cukup +7 jam. */
export function tanggalWib(d: Date): string {
  const w = new Date(d.getTime() + WIB_MS);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}`;
}

/** Default periode: 30 hari terakhir (hari ini WIB termasuk). */
export function periodeDefault(now = new Date()): { dari: string; sampai: string } {
  return {
    dari: tanggalWib(new Date(now.getTime() - 29 * 86_400_000)),
    sampai: tanggalWib(now),
  };
}

/** Pesan validasi periode di layar (server memeriksa ulang), atau null bila valid. */
export function validasiPeriode(dari: string, sampai: string): string | null {
  const pola = /^\d{4}-\d{2}-\d{2}$/;
  if (!pola.test(dari) || !pola.test(sampai)) return "Isi tanggal awal dan akhir periode";
  if (dari > sampai) return "Tanggal awal periode tidak boleh setelah tanggal akhir";
  const hari = (Date.parse(sampai) - Date.parse(dari)) / 86_400_000 + 1;
  if (hari > 366) return "Periode laporan maksimal 366 hari";
  return null;
}

const angka1 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });

/** Persen dengan satu desimal, atau null bila pembagi nol. */
export function persen(r: Rasio): number | null {
  return r.pembagi > 0 ? Math.round((r.pembilang / r.pembagi) * 1000) / 10 : null;
}

/** Teks persen untuk kartu: "80%" atau "belum ada data", dengan keterangan "12 dari 15". */
export function formatRasio(r: Rasio): { nilai: string; detail: string } {
  const p = persen(r);
  if (p === null) return { nilai: BELUM_ADA_DATA, detail: "0 dari 0" };
  return { nilai: `${angka1.format(p)}%`, detail: `${r.pembilang} dari ${r.pembagi}` };
}

/** Rata-rata jam untuk kartu: "5,2 jam" atau "belum ada data", dengan jumlah resi. */
export function formatRataJam(r: RataJam): { nilai: string; detail: string } {
  if (r.jumlah === 0 || r.rata_rata === null) return { nilai: BELUM_ADA_DATA, detail: "0 resi" };
  return { nilai: `${angka1.format(r.rata_rata)} jam`, detail: `dari ${r.jumlah} resi` };
}

/** Waktu WIB untuk CSV: "YYYY-MM-DD HH:MM" (mudah diurutkan di Excel). */
export function waktuCsv(iso: string | null | undefined): string {
  if (!iso) return "";
  const w = new Date(new Date(iso).getTime() + WIB_MS);
  return `${tanggalWib(new Date(iso))} ${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
}

const yaTidak = (v: boolean | null) => (v === null ? "belum dinilai" : v ? "ya" : "tidak");
const dalam24j = (b: BarisLaporan) =>
  b.unggah_sebelum_arrival ? "tidak dinilai (unggah sebelum arrival)" : yaTidak(b.diterima_24j);
const persenCsv = (r: Rasio) => {
  const p = persen(r);
  return p === null ? BELUM_ADA_DATA : `${p}%`;
};

export const KOLOM_CSV_RESI = [
  "no_resi",
  "customer",
  "cs",
  "vendor",
  "arrival_wib",
  "status_foto",
  "unggah_pertama_wib",
  "pod_diterima_wib",
  "jam_arrival_ke_unggah",
  "jam_unggah_ke_diterima",
  "diterima_dalam_24_jam",
  "jumlah_penolakan",
  "status_kertas_asli",
  "batas_kertas_asli_wib",
  "kertas_asli_diterima_wib",
  "kertas_asli_dalam_3_hari_kerja",
] as const;

/**
 * Isi CSV laporan (pemisah koma; BOM ditambah saat diunduh): blok metrik, blok antrean per CS
 * saat ini (tidak terikat periode), lalu satu baris per resi dalam periode. Blok dipisah satu baris
 * kosong. Sel teks bebas dinetralkan dengan netralkanRumus (cegah injeksi rumus Excel).
 */
export function csvLaporan(
  l: Laporan,
  label: { cs: string; vendor: string } = { cs: "Semua", vendor: "Semua" },
): string {
  type Sel = string | number | null | undefined;
  const metrik: Sel[][] = [
    ["Periode arrival (WIB)", `${l.periode.dari} s.d. ${l.periode.sampai}`],
    ["Saringan CS", netralkanRumus(label.cs)],
    ["Saringan vendor", netralkanRumus(label.vendor)],
    ["Jumlah resi", l.jumlah_resi],
    [
      "POD diterima dalam 24 jam sejak arrival",
      persenCsv(l.pod_24j),
      l.pod_24j.pembilang,
      l.pod_24j.pembagi,
    ],
    [
      "Rata-rata jam arrival ke diunggah (versi pertama)",
      l.jam_arrival_unggah.rata_rata ?? BELUM_ADA_DATA,
      "",
      "",
      l.jam_arrival_unggah.jumlah,
    ],
    [
      "Rata-rata jam diunggah ke diterima (versi yang diterima)",
      l.jam_unggah_diterima.rata_rata ?? BELUM_ADA_DATA,
      "",
      "",
      l.jam_unggah_diterima.jumlah,
    ],
    ["Penolakan (semua alasan)", l.penolakan.jumlah],
    ...(Object.keys(REJECT_REASON_LABEL) as RejectReason[]).map((a): Sel[] => [
      `Penolakan: ${REJECT_REASON_LABEL[a]}`,
      l.penolakan.per_alasan[a] ?? 0,
    ]),
    ["Pengecualian cap diajukan", l.pengecualian_cap.diajukan],
    ["Pengecualian cap menunggu keputusan", l.pengecualian_cap.menunggu],
    ["Pengecualian cap disetujui", l.pengecualian_cap.disetujui],
    ["Pengecualian cap ditolak supervisor", l.pengecualian_cap.ditolak],
    ["Pengecualian cap ditutup otomatis (POD ditolak)", l.pengecualian_cap.ditutup_sistem],
    [
      "Kertas asli diterima dalam 3 hari kerja",
      persenCsv(l.asli_3_hari_kerja),
      l.asli_3_hari_kerja.pembilang,
      l.asli_3_hari_kerja.pembagi,
    ],
  ];
  const antrean: Sel[][] = l.antrean_per_cs.map((a) => [
    netralkanRumus(namaCs(a, l.cs_tersembunyi)),
    a.menunggu_verifikasi,
    a.ditolak,
    a.belum_diunggah,
  ]);
  const resi: Sel[][] = l.baris.map((b) => [
    // Teks bebas dinetralkan dari rumus Excel; sel angka (jam, jumlah) tidak disentuh.
    netralkanRumus(b.no_resi),
    netralkanRumus(b.customer),
    netralkanRumus(b.cs_nama),
    netralkanRumus(b.vendor_nama),
    waktuCsv(b.arrival_at),
    PHOTO_STATUS_LABEL[b.photo_status] ?? b.photo_status,
    waktuCsv(b.unggah_pertama_at),
    waktuCsv(b.pod_diterima_at),
    b.jam_arrival_unggah,
    b.jam_unggah_diterima,
    dalam24j(b),
    b.jumlah_tolak,
    ORIGINAL_STATUS_LABEL[b.original_status] ?? b.original_status,
    waktuCsv(b.batas_asli),
    waktuCsv(b.asli_diterima_at),
    yaTidak(b.asli_tepat_waktu),
  ]);
  return [
    toCsv(["metrik", "nilai", "pembilang", "pembagi", "jumlah_data"], metrik),
    toCsv(
      [
        "antrean_cs_saat_ini",
        "menunggu_verifikasi",
        "ditolak_menunggu_unggah_ulang",
        "belum_diunggah",
      ],
      antrean,
    ),
    toCsv([...KOLOM_CSV_RESI], resi),
  ].join("\r\n\r\n");
}

/** Nama CS di tabel antrean. */
export function namaCs(a: Pick<AntreanCs, "cs_id" | "cs_nama">, tersembunyi: boolean): string {
  if (tersembunyi) return "Semua CS";
  if (!a.cs_id) return "Tanpa CS";
  return a.cs_nama || "CS tanpa nama";
}

export function namaFileCsv(l: Pick<Laporan, "periode">): string {
  return `laporan-pod-${l.periode.dari}-sd-${l.periode.sampai}.csv`;
}
