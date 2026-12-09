import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { StatusTone } from "@/components/app/status-badge";
import { errorMessage } from "@/lib/session";
import type { OriginalStatus, PhotoStatus } from "@/lib/shipments";

type Enums = Database["public"]["Enums"];
export type RejectReason = Enums["reject_reason"];
export type UploadSource = Enums["upload_source"];
export type ExceptionStatus = Enums["exception_status"];
export type MessageChannel = Enums["message_channel"];

// ---------------------------------------------------------------------------
// Antrean (view public.antrean_pod)
// ---------------------------------------------------------------------------

type AntreanDb = Database["public"]["Views"]["antrean_pod"]["Row"];

/** Baris antrean; kolom view bertipe nullable, kolom kunci dipastikan ada oleh `normalisasiAntrean`. */
export type AntreanRow = Omit<
  AntreanDb,
  "id" | "no_resi" | "photo_status" | "original_status" | "skor_urgensi"
> & {
  id: string;
  no_resi: string;
  photo_status: PhotoStatus;
  original_status: OriginalStatus;
  skor_urgensi: number;
};

export function normalisasiAntrean(rows: AntreanDb[]): AntreanRow[] {
  const hasil: AntreanRow[] = [];
  for (const r of rows) {
    if (!r.id || !r.no_resi || !r.photo_status || !r.original_status) continue;
    hasil.push({
      ...r,
      id: r.id,
      no_resi: r.no_resi,
      photo_status: r.photo_status,
      original_status: r.original_status,
      skor_urgensi: r.skor_urgensi ?? 0,
    });
  }
  return hasil;
}

// Kunci query. Aksi tulis (Task 4) cukup memanggil `invalidasiPod`.
export const ANTREAN_KEY = ["antrean-pod"] as const;
export const detailKey = (shipmentId: string) => ["pod-detail", shipmentId] as const;

export const antreanQuery = () =>
  queryOptions({
    queryKey: ANTREAN_KEY,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("antrean_pod").select("*").limit(2000);
      if (error) throw error;
      return normalisasiAntrean(data);
    },
  });

/** Muat ulang antrean, panel detail resi itu, dan Data Resi setelah sebuah aksi tulis. */
export async function invalidasiPod(queryClient: QueryClient, shipmentId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ANTREAN_KEY }),
    queryClient.invalidateQueries({ queryKey: detailKey(shipmentId) }),
    queryClient.invalidateQueries({ queryKey: ["shipments"] }),
  ]);
}

/**
 * Urutan antrean: paling mendesak (skor_urgensi) di atas, lalu yang paling lama tiba, lalu no resi.
 * View tidak menjamin urutan lewat PostgREST, jadi klien yang mengurutkan.
 */
export function urutkanAntrean<
  T extends Pick<AntreanRow, "skor_urgensi" | "arrival_at" | "no_resi">,
>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.skor_urgensi !== b.skor_urgensi) return b.skor_urgensi - a.skor_urgensi;
    if (a.arrival_at !== b.arrival_at) {
      if (!a.arrival_at) return 1;
      if (!b.arrival_at) return -1;
      const d = Date.parse(a.arrival_at) - Date.parse(b.arrival_at);
      if (d !== 0) return d;
    }
    return a.no_resi < b.no_resi ? -1 : a.no_resi > b.no_resi ? 1 : 0;
  });
}

export type FilterKey =
  | "semua"
  | "belum_unggah"
  | "menunggu"
  | "ditolak"
  | "diterima"
  | "pengecualian"
  | "belum_24j"
  | "hari_ini"
  | "asli_lewat";

/**
 * Status pengecualian cap pada POD terbaru yang masih menunggu verifikasi.
 * `diajukan`: CS sudah mengajukan, supervisor belum memutuskan. `belum_diajukan`: sopir melapor cap
 * tidak tersedia tetapi CS belum mengajukan (atau pengajuan sebelumnya ditolak).
 */
export function statusPengecualianAntrean(
  r: Pick<AntreanRow, "photo_status" | "pengecualian_status" | "pod_cap_tidak_tersedia">,
): "diajukan" | "disetujui" | "belum_diajukan" | null {
  if (r.photo_status !== "MENUNGGU_VERIFIKASI") return null;
  if (r.pengecualian_status === "diajukan") return "diajukan";
  if (r.pengecualian_status === "disetujui") return "disetujui";
  if (r.pod_cap_tidak_tersedia === true) return "belum_diajukan";
  return null;
}

/** Label kecil untuk antrean dan panel; kosong bila POD tidak terkait pengecualian cap. */
export function labelPengecualianAntrean(
  r: Pick<AntreanRow, "photo_status" | "pengecualian_status" | "pod_cap_tidak_tersedia">,
): { label: string; tone: StatusTone } | null {
  switch (statusPengecualianAntrean(r)) {
    case "diajukan":
      return { label: "Pengecualian cap: menunggu supervisor", tone: "warning" };
    case "disetujui":
      return { label: "Pengecualian cap disetujui", tone: "success" };
    case "belum_diajukan":
      return { label: "Cap tidak ada: menunggu pengajuan CS", tone: "warning" };
    default:
      return null;
  }
}

export const FILTER_ANTREAN: Record<
  FilterKey,
  { label: string; test: (r: AntreanRow) => boolean }
> = {
  semua: { label: "Semua", test: () => true },
  belum_unggah: { label: "Belum diunggah", test: (r) => r.photo_status === "BELUM_DIUNGGAH" },
  menunggu: { label: "Menunggu verifikasi", test: (r) => r.photo_status === "MENUNGGU_VERIFIKASI" },
  ditolak: { label: "Ditolak", test: (r) => r.photo_status === "DITOLAK" },
  diterima: { label: "Diterima", test: (r) => r.photo_status === "DITERIMA" },
  pengecualian: {
    label: "Pengecualian cap",
    test: (r) => {
      const s = statusPengecualianAntrean(r);
      return s === "diajukan" || s === "belum_diajukan";
    },
  },
  belum_24j: {
    label: "Belum diunggah lewat 24 jam",
    test: (r) => r.belum_unggah_lewat_24j === true,
  },
  hari_ini: { label: "Diterima hari ini", test: (r) => r.diterima_hari_ini === true },
  asli_lewat: { label: "Kertas asli lewat batas", test: (r) => r.asli_lewat_batas === true },
};

export const FILTER_CHIPS: FilterKey[] = [
  "semua",
  "belum_unggah",
  "menunggu",
  "ditolak",
  "diterima",
];

/** Kartu ringkasan, urut seperti di brief. Klik kartu = menyaring antrean. */
export const KARTU_RINGKASAN: { key: FilterKey; label: string; tone: StatusTone }[] = [
  { key: "menunggu", label: "Menunggu verifikasi", tone: "warning" },
  { key: "belum_24j", label: "Belum diunggah > 24 jam", tone: "danger" },
  { key: "ditolak", label: "Ditolak, menunggu unggah ulang", tone: "danger" },
  { key: "pengecualian", label: "Pengecualian cap menunggu", tone: "warning" },
  { key: "hari_ini", label: "Diterima hari ini", tone: "success" },
  { key: "asli_lewat", label: "Kertas asli lewat batas", tone: "warning" },
];

export function hitungFilter(rows: readonly AntreanRow[]): Record<FilterKey, number> {
  const out = {} as Record<FilterKey, number>;
  for (const key of Object.keys(FILTER_ANTREAN) as FilterKey[]) {
    out[key] = rows.filter(FILTER_ANTREAN[key].test).length;
  }
  return out;
}

/** Cari di no resi, job, TI, customer, dan nama sopir (tanpa membedakan huruf besar/kecil). */
export function cariAntrean<T extends AntreanRow>(rows: readonly T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((r) =>
    [r.no_resi, r.no_job, r.no_ti, r.customer, r.sopir_nama]
      .filter((v): v is string => !!v)
      .some((v) => v.toLowerCase().includes(needle)),
  );
}

// ---------------------------------------------------------------------------
// Label tampilan
// ---------------------------------------------------------------------------

/** "26 j" untuk di bawah 3 hari, selebihnya "3 hr 5 j". Tanpa arrival: "—". */
export function formatLama(jam: number | null | undefined): string {
  if (jam === null || jam === undefined || !Number.isFinite(jam) || jam < 0) return "—";
  const total = Math.floor(jam);
  if (total < 1) return "< 1 j";
  if (total < 72) return `${total} j`;
  const hari = Math.floor(total / 24);
  const sisa = total % 24;
  return sisa ? `${hari} hr ${sisa} j` : `${hari} hr`;
}

/** Sopir internal berlabel "Uniair"; sopir vendor memakai nama vendornya. */
export function labelSopir(r: Pick<AntreanRow, "sopir_nama" | "sopir_vendor" | "vendor_nama">): {
  nama: string | null;
  asal: string | null;
} {
  if (!r.sopir_nama) return { nama: null, asal: null };
  return { nama: r.sopir_nama, asal: r.sopir_vendor ? (r.vendor_nama ?? "Vendor") : "Uniair" };
}

export type LabelAsli = {
  label: string;
  tone: StatusTone;
  tambahan: { label: string; tone: StatusTone } | null;
};

export function labelKertasAsli(
  r: Pick<AntreanRow, "original_status" | "asli_lewat_batas" | "siap_tagih">,
): LabelAsli {
  const diterima = r.original_status === "DITERIMA_KANTOR";
  let tambahan: LabelAsli["tambahan"] = null;
  if (r.siap_tagih) tambahan = { label: "Siap kirim tagihan", tone: "success" };
  else if (!diterima && r.asli_lewat_batas) tambahan = { label: "Lewat batas", tone: "danger" };
  return {
    label: diterima ? "Diterima kantor" : "Belum di kantor",
    tone: diterima ? "success" : "neutral",
    tambahan,
  };
}

export const REJECT_REASON_LABEL: Record<RejectReason, string> = {
  buram: "Foto buram",
  halaman_kurang: "Halaman kurang",
  tanpa_tanda_tangan: "Tanpa tanda tangan",
  tanpa_cap: "Tanpa cap",
  resi_salah: "Resi salah",
  lainnya: "Lainnya",
};

export const UPLOAD_SOURCE_LABEL: Record<UploadSource, string> = {
  kamera: "Kamera",
  galeri: "Galeri",
  atas_nama_sopir: "Diunggah staf atas nama sopir",
};

export const CHANNEL_LABEL: Record<MessageChannel, string> = {
  whatsapp: "WhatsApp",
  sms: "SMS",
  simulasi: "Simulasi",
};

export const PERINGATAN_LABEL: Record<string, string> = {
  buram: "Terdeteksi buram",
  gelap: "Terdeteksi gelap",
};

export const CHECKLIST_LABEL: Record<string, string> = {
  resi_cocok: "No resi cocok",
  ttd_nama: "Tanda tangan dan nama penerima",
  cap: "Cap",
  koli_catatan: "Koli dan catatan",
  halaman_terbaca: "Semua halaman terbaca",
};

export const EXCEPTION_STATUS_LABEL: Record<ExceptionStatus, string> = {
  diajukan: "Menunggu keputusan supervisor",
  disetujui: "Disetujui",
  ditolak: "Ditolak",
};

export const EXCEPTION_STATUS_TONE: Record<ExceptionStatus, StatusTone> = {
  diajukan: "warning",
  disetujui: "success",
  ditolak: "danger",
};

/** Pengecualian yang sudah diputuskan tanpa `diputuskan_oleh` ditutup otomatis oleh sistem (POD ditolak). */
export function pemutusPengecualian(
  ex: { status: ExceptionStatus; diputuskan_oleh: string | null; diputuskan_at: string | null },
  namaPemutus?: string | null,
): string | null {
  if (ex.status === "diajukan") return null;
  if (!ex.diputuskan_oleh) return "Ditutup sistem";
  return namaPemutus || "Supervisor";
}

export type Lokasi = { lat: number; lng: number; akurasi?: number };

export function bacaLokasi(v: unknown): Lokasi | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const lat = o["lat"];
  const lng = o["lng"];
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const akurasi = o["akurasi"];
  return typeof akurasi === "number" && Number.isFinite(akurasi)
    ? { lat, lng, akurasi }
    : { lat, lng };
}

export function formatLokasi(l: Lokasi): string {
  const koordinat = `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}`;
  return l.akurasi === undefined
    ? koordinat
    : `${koordinat} (akurasi ± ${Math.round(l.akurasi)} m)`;
}

// ---------------------------------------------------------------------------
// Detail resi: foto (Edge Function pod-staf) + riwayat keputusan (tabel, lewat RLS)
// ---------------------------------------------------------------------------

export type PodFile = {
  id: string;
  halaman: number;
  sumber: UploadSource;
  peringatan: string[];
  ukuran: number;
  signed_url: string | null;
};

export type PodDetailFoto = {
  id: string;
  shipment_id: string;
  versi: number;
  status: PhotoStatus;
  sumber: UploadSource;
  uploaded_at: string;
  uploaded_by: string | null;
  link_id: string | null;
  nama_penerima: string;
  catatan: string | null;
  cap_tidak_tersedia: boolean;
  alasan_tanpa_cap: string | null;
  lokasi: unknown;
  files: PodFile[];
};

export type ReviewRow = {
  id: string;
  pod_id: string;
  keputusan: string;
  alasan_tolak: RejectReason | null;
  catatan: string | null;
  checklist: Record<string, unknown>;
  exception_id: string | null;
  reviewer_id: string;
  created_at: string;
  reviewer_nama: string | null;
};

export type PengecualianRow = {
  id: string;
  pod_id: string;
  status: ExceptionStatus;
  alasan: string;
  bukti_path: string | null;
  diajukan_oleh: string;
  diajukan_nama: string | null;
  diputuskan_oleh: string | null;
  diputuskan_nama: string | null;
  diputuskan_at: string | null;
  catatan_keputusan: string | null;
  created_at: string;
};

export type TautanRow = { id: string; saluran: MessageChannel | null; versi: number };

export type DetailPod = {
  pods: PodDetailFoto[];
  reviews: ReviewRow[];
  pengecualian: PengecualianRow[];
  tautan: TautanRow[];
};

export const DETAIL_KOSONG: DetailPod = { pods: [], reviews: [], pengecualian: [], tautan: [] };

/**
 * Gabungkan foto (pod-staf) dan riwayat (tabel). Keduanya independen: foto yang sudah dimuat
 * tetap tampil walau riwayat masih dimuat atau gagal, dan sebaliknya.
 */
export function gabungDetail(
  foto: PodDetailFoto[] | undefined,
  riwayat: Omit<DetailPod, "pods"> | undefined,
): DetailPod {
  return {
    reviews: riwayat?.reviews ?? DETAIL_KOSONG.reviews,
    pengecualian: riwayat?.pengecualian ?? DETAIL_KOSONG.pengecualian,
    tautan: riwayat?.tautan ?? DETAIL_KOSONG.tautan,
    pods: foto ?? DETAIL_KOSONG.pods,
  };
}

/** Galat dari Edge Function: pesan Indonesia ada di body `error`. */
export async function pesanGalatFungsi(error: unknown): Promise<string> {
  if (
    error &&
    typeof error === "object" &&
    "context" in error &&
    error.context instanceof Response
  ) {
    const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return body.error;
  }
  return errorMessage(error);
}

/** Foto semua versi sebuah resi. Hanya staf internal; vendor_koordinator mendapat 403, jangan dipanggil. */
export const fotoPodQuery = (shipmentId: string) =>
  queryOptions({
    queryKey: [...detailKey(shipmentId), "foto"] as const,
    // Tautan bertanda tangan berlaku 300 detik; muat ulang sebelum kedaluwarsa.
    staleTime: 3 * 60_000,
    refetchInterval: 4 * 60_000,
    gcTime: 4 * 60_000,
    queryFn: async (): Promise<PodDetailFoto[]> => {
      const { data, error } = await supabase.functions.invoke("pod-staf?aksi=foto", {
        body: { shipment_id: shipmentId },
      });
      if (error) throw new Error(await pesanGalatFungsi(error));
      return (data as { pods: PodDetailFoto[] }).pods ?? [];
    },
  });

/** Keputusan review, pengecualian cap, dan saluran tautan untuk resi ini (dibaca lewat RLS). */
export const riwayatPodQuery = (shipmentId: string) =>
  queryOptions({
    queryKey: [...detailKey(shipmentId), "riwayat"] as const,
    queryFn: async (): Promise<Omit<DetailPod, "pods">> => {
      const podsRes = await supabase
        .from("pods")
        .select("id,link_id")
        .eq("shipment_id", shipmentId);
      if (podsRes.error) throw podsRes.error;
      const podIds = podsRes.data.map((p) => p.id);
      const linkIds = [...new Set(podsRes.data.map((p) => p.link_id))].filter(
        (v): v is string => !!v,
      );
      if (podIds.length === 0) return { reviews: [], pengecualian: [], tautan: [] };

      const [reviews, exceptions, links] = await Promise.all([
        supabase
          .from("pod_reviews")
          .select(
            "id,pod_id,keputusan,alasan_tolak,catatan,checklist,exception_id,reviewer_id,created_at",
          )
          .in("pod_id", podIds)
          .order("created_at", { ascending: false }),
        supabase
          .from("stamp_exceptions")
          .select(
            "id,pod_id,status,alasan,bukti_path,diajukan_oleh,diputuskan_oleh,diputuskan_at,catatan_keputusan,created_at",
          )
          .in("pod_id", podIds)
          .order("created_at", { ascending: false }),
        linkIds.length
          ? supabase.from("pod_upload_links").select("id,saluran,versi").in("id", linkIds)
          : Promise.resolve({ data: [] as TautanRow[], error: null }),
      ]);
      if (reviews.error) throw reviews.error;
      if (exceptions.error) throw exceptions.error;
      if (links.error) throw links.error;

      const userIds = [
        ...new Set([
          ...reviews.data.map((r) => r.reviewer_id),
          ...exceptions.data.flatMap((e) => [e.diajukan_oleh, e.diputuskan_oleh]),
        ]),
      ].filter((v): v is string => !!v);
      const names = new Map<string, string>();
      if (userIds.length) {
        const { data, error } = await supabase
          .from("profiles")
          .select("id,nama,email")
          .in("id", userIds);
        if (error) throw error;
        for (const p of data) names.set(p.id, p.nama || p.email);
      }

      return {
        reviews: reviews.data.map((r) => ({
          ...r,
          checklist: (r.checklist ?? {}) as Record<string, unknown>,
          reviewer_nama: names.get(r.reviewer_id) ?? null,
        })),
        pengecualian: exceptions.data.map((e) => ({
          ...e,
          diajukan_nama: names.get(e.diajukan_oleh) ?? null,
          diputuskan_nama: e.diputuskan_oleh ? (names.get(e.diputuskan_oleh) ?? null) : null,
        })),
        tautan: links.data,
      };
    },
  });
