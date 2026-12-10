// Pengaturan, mode pesan, templat pesan, hari libur, dan kotak keluar simulasi (Tahap 4).
// Aturan di sini hanya untuk tampilan dan validasi awal; fungsi SQL (`ubah_pengaturan`,
// `ubah_templat_pesan`, `tambah_hari_libur`, `hapus_hari_libur`) tetap penentu.
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";
import type { StatusTone } from "@/components/app/status-badge";

type Enums = Database["public"]["Enums"];
export type MessageStatus = Enums["message_status"];

// ---------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------

export type Pengaturan = Record<string, Json>;

export const PENGATURAN_KEY = ["pengaturan"] as const;

/** Semua baris `settings` sebagai objek key -> value. RLS: hanya staf internal yang dapat membaca. */
export const pengaturanQuery = () =>
  queryOptions({
    queryKey: PENGATURAN_KEY,
    staleTime: 30_000,
    refetchInterval: 120_000,
    queryFn: async (): Promise<Pengaturan> => {
      const { data, error } = await supabase.from("settings").select("key,value");
      if (error) throw error;
      return Object.fromEntries(data.map((r) => [r.key, r.value]));
    },
  });

export type DefinisiAngka = {
  key: string;
  label: string;
  satuan: string;
  min: number;
  max: number;
  keterangan: string;
};

/** Rentang sama dengan `ubah_pengaturan` di server. */
export const PENGATURAN_ANGKA: DefinisiAngka[] = [
  {
    key: "link_valid_days",
    label: "Masa berlaku tautan unggah",
    satuan: "hari",
    min: 1,
    max: 30,
    keterangan: "Tautan sopir berlaku sampai POD diterima, paling lama sekian hari setelah tiba.",
  },
  {
    key: "wa_fallback_minutes",
    label: "Tunggu WhatsApp sebelum SMS",
    satuan: "menit",
    min: 1,
    max: 120,
    keterangan: "SMS dikirim bila WhatsApp belum berstatus terkirim dalam waktu ini.",
  },
  {
    key: "remind_upload_hours",
    label: "Pengingat unggah ke sopir",
    satuan: "jam",
    min: 1,
    max: 720,
    keterangan: "Sejak tiba dan POD belum diunggah.",
  },
  {
    key: "cs_task_hours",
    label: "Tugas ke CS",
    satuan: "jam",
    min: 1,
    max: 720,
    keterangan:
      "Sejak tiba dan POD belum diterima. Koordinator vendor juga diingatkan bila sopir vendor belum mengunggah atau fotonya ditolak.",
  },
  {
    key: "escalate_hours",
    label: "Eskalasi ke supervisor CS dan admin trucking",
    satuan: "jam",
    min: 1,
    max: 720,
    keterangan: "Sejak tiba dan POD belum diterima.",
  },
  {
    key: "original_remind_workdays",
    label: "Pengingat kertas asli ke sopir dan vendor",
    satuan: "hari kerja",
    min: 1,
    max: 30,
    keterangan: "Lewat sekian hari kerja setelah hari tiba tanpa kertas asli.",
  },
  {
    key: "original_task_workdays",
    label: "Tugas kertas asli ke CS dan admin trucking",
    satuan: "hari kerja",
    min: 1,
    max: 30,
    keterangan: "Lewat sekian hari kerja setelah hari tiba tanpa kertas asli.",
  },
];

/** Pesan galat untuk isian angka, atau null bila boleh disimpan. */
export function validasiAngka(
  def: Pick<DefinisiAngka, "min" | "max">,
  isian: string,
): string | null {
  const t = isian.trim();
  if (!/^\d{1,6}$/.test(t)) return `Isi bilangan bulat ${def.min} sampai ${def.max}.`;
  const n = Number(t);
  if (n < def.min || n > def.max) return `Isi bilangan bulat ${def.min} sampai ${def.max}.`;
  return null;
}

export type ModePesan = "simulasi" | "langsung" | "ditahan";

/**
 * Mode efektif, sama dengan `private.mode_pesan()`: `langsung` hanya bila setting `langsung`,
 * penyedia siap, dan waktu aktif tercatat; setting `langsung` tanpa itu berarti `ditahan`
 * (tidak ada pesan). Setting yang tidak ada dianggap simulasi, seperti di server.
 */
export function modeEfektif(p: Pengaturan): ModePesan {
  const m = p["mode_pesan"];
  if (m !== "langsung") return "simulasi";
  return p["penyedia_siap"] === true && p["pesan_langsung_sejak"] != null ? "langsung" : "ditahan";
}

export const MODE_EFEKTIF_KEY = ["mode-pesan-efektif"] as const;

/**
 * Mode efektif lewat RPC `mode_pesan_efektif` (semua pengguna yang masuk, termasuk koordinator
 * vendor yang tidak bisa membaca tabel settings). Dipakai pita simulasi di layout staf.
 */
export const modeEfektifQuery = () =>
  queryOptions({
    queryKey: MODE_EFEKTIF_KEY,
    staleTime: 30_000,
    refetchInterval: 120_000,
    queryFn: async (): Promise<ModePesan | null> => {
      const { data, error } = await supabase.rpc("mode_pesan_efektif");
      if (error) throw error;
      return data === "simulasi" || data === "langsung" || data === "ditahan" ? data : null;
    },
  });

export const MODE_LABEL: Record<ModePesan, { label: string; tone: StatusTone }> = {
  simulasi: { label: "Simulasi", tone: "warning" },
  langsung: { label: "Langsung", tone: "success" },
  ditahan: { label: "Ditahan", tone: "danger" },
};

/** Ubah satu pengaturan lewat RPC lalu muat ulang pengaturan (dan antrean yang bergantung padanya). */
export async function simpanPengaturan(queryClient: QueryClient, key: string, value: Json) {
  const { error } = await supabase.rpc("ubah_pengaturan", { _key: key, _value: value });
  if (error) throw error;
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: PENGATURAN_KEY }),
    queryClient.invalidateQueries({ queryKey: MODE_EFEKTIF_KEY }),
    queryClient.invalidateQueries({ queryKey: ["antrean-pod"] }),
  ]);
}

// ---------------------------------------------------------------------------
// Hari libur
// ---------------------------------------------------------------------------

export type HariLibur = { tanggal: string; keterangan: string };

export const HARI_LIBUR_KEY = ["hari-libur"] as const;

export const hariLiburQuery = () =>
  queryOptions({
    queryKey: HARI_LIBUR_KEY,
    queryFn: async (): Promise<HariLibur[]> => {
      const { data, error } = await supabase
        .from("holidays")
        .select("tanggal,keterangan")
        .order("tanggal");
      if (error) throw error;
      return urutLibur(data);
    },
  });

/** Urut tanggal naik (format `YYYY-MM-DD` bisa dibandingkan sebagai teks). */
export function urutLibur<T extends { tanggal: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}

const TGL = new Intl.DateTimeFormat("id-ID", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "2027-01-01" menjadi "Jumat, 1 Januari 2027" (tanggal kalender, tanpa geser zona waktu). */
export function formatTanggal(tanggal: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return tanggal;
  const d = new Date(`${tanggal}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? tanggal : TGL.format(d);
}

/** Akhir pekan tidak perlu dicatat: hari kerja sudah Senin-Jumat. */
export function akhirPekan(tanggal: string): boolean {
  const d = new Date(`${tanggal}T00:00:00Z`).getUTCDay();
  return d === 0 || d === 6;
}

// ---------------------------------------------------------------------------
// Templat pesan
// ---------------------------------------------------------------------------

export type Templat = Database["public"]["Tables"]["message_templates"]["Row"];

export const TEMPLAT_KEY = ["templat-pesan"] as const;

export const templatQuery = () =>
  queryOptions({
    queryKey: TEMPLAT_KEY,
    queryFn: async (): Promise<Templat[]> => {
      const { data, error } = await supabase.from("message_templates").select("*").order("kode");
      if (error) throw error;
      return urutTemplat(data);
    },
  });

/** Nama dan kapan templat dipakai, urut sesuai alur pengiriman. */
export const TEMPLAT_INFO: Record<string, { nama: string; kapan: string }> = {
  tautan_sopir: {
    nama: "Tautan unggah ke sopir",
    kapan: "Otomatis saat resi punya TI dan sopir, atau saat tautan diterbitkan ulang.",
  },
  otp: { nama: "Kode OTP sopir", kapan: "Saat sopir membuka tautan dan meminta kode." },
  ingat_unggah: {
    nama: "Pengingat unggah",
    kapan: "Beberapa jam setelah tiba, POD belum diunggah.",
  },
  unggah_ulang: { nama: "Permintaan unggah ulang", kapan: "Saat CS menolak foto POD." },
  ingat_asli: {
    nama: "Pengingat kertas asli ke sopir",
    kapan: "Lewat batas hari kerja tanpa kertas asli.",
  },
  vendor_belum_unggah: {
    nama: "Pengingat ke koordinator vendor",
    kapan: "Sopir vendor belum mengunggah atau fotonya ditolak setelah batas tugas CS.",
  },
  vendor_ingat_asli: {
    nama: "Kertas asli ke koordinator vendor",
    kapan: "Lewat batas hari kerja tanpa kertas asli dari sopir vendor.",
  },
};

const URUT_TEMPLAT = Object.keys(TEMPLAT_INFO);

export function urutTemplat<T extends { kode: string }>(rows: readonly T[]): T[] {
  const pos = (k: string) => {
    const i = URUT_TEMPLAT.indexOf(k);
    return i === -1 ? URUT_TEMPLAT.length : i;
  };
  return [...rows].sort((a, b) => pos(a.kode) - pos(b.kode) || a.kode.localeCompare(b.kode));
}

/** Data contoh fiktif untuk pratinjau (bukan data resi sungguhan). */
export const CONTOH_PRATINJAU: Record<string, string> = {
  no_resi: "RS-CONTOH-001",
  customer: "PT Contoh Sejahtera",
  tautan: "https://uniair-proof-delivery.lovable.app/p/contoh",
  batas: "14/12/2026 23:59 WIB",
  kode: "123456",
  alasan: "foto buram",
};

export const MAKS_TEMPLAT = 1000;

/** Placeholder di isi templat, urut kemunculan, tanpa duplikat. Pola sama dengan server. */
export function placeholderDi(isi: string): string[] {
  const hasil: string[] = [];
  for (const m of isi.matchAll(/\{([^{}]*)\}/g)) {
    if (!hasil.includes(m[1]!)) hasil.push(m[1]!);
  }
  return hasil;
}

/** Galat templat seperti `ubah_templat_pesan`, atau null bila boleh disimpan. */
export function periksaTemplat(
  isi: string,
  t: Pick<Templat, "placeholder" | "wajib">,
): string | null {
  const v = isi.trim();
  if (!v) return "Isi templat wajib diisi.";
  if (v.length > MAKS_TEMPLAT) return `Isi templat maksimal ${MAKS_TEMPLAT} karakter.`;
  const asing = placeholderDi(v).filter((p) => !t.placeholder.includes(p));
  if (asing.length) {
    return `Placeholder ${asing.map((p) => `{${p}}`).join(", ")} tidak dikenal untuk templat ini.`;
  }
  const kurang = t.wajib.filter((p) => !v.includes(`{${p}}`));
  if (kurang.length) return `Templat ini wajib memuat ${kurang.map((p) => `{${p}}`).join(", ")}.`;
  return null;
}

/**
 * Pratinjau seperti `private.isi_templat`: setiap `{nama}` yang dikenal diganti nilai contoh
 * (kurung kurawal di nilai menjadi kurung biasa); mode simulasi menambah awalan `[SIMULASI] `.
 */
export function isiPratinjau(
  isi: string,
  placeholder: readonly string[],
  contoh: Record<string, string> = CONTOH_PRATINJAU,
  simulasi = false,
): string {
  let v = isi.trim();
  for (const p of placeholder) {
    const nilai = (contoh[p] ?? `(${p})`).replace(/\{/g, "(").replace(/\}/g, ")");
    v = v.split(`{${p}}`).join(nilai);
  }
  return simulasi ? `[SIMULASI] ${v}` : v;
}

export async function simpanTemplat(queryClient: QueryClient, kode: string, isi: string) {
  const { error } = await supabase.rpc("ubah_templat_pesan", { _kode: kode, _isi: isi });
  if (error) throw error;
  await queryClient.invalidateQueries({ queryKey: TEMPLAT_KEY });
}

// ---------------------------------------------------------------------------
// Kotak keluar simulasi (RLS messages_outbox: admin, saluran simulasi, resi contoh saja)
// ---------------------------------------------------------------------------

export const KOTAK_KELUAR_KEY = ["kotak-keluar"] as const;

/** Pesan saluran simulasi untuk resi contoh, terbaru di atas. */
export const kotakKeluarQuery = () =>
  queryOptions({
    queryKey: KOTAK_KELUAR_KEY,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages_outbox")
        .select(
          "id,penerima,templat,isi,status,error,upaya,created_at,sent_at,shipment_id,shipment:shipments!messages_outbox_shipment_id_fkey!inner(no_resi,is_sample)",
        )
        .eq("saluran", "simulasi")
        .eq("shipment.is_sample", true)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });

export type PesanKeluar = Awaited<
  ReturnType<NonNullable<ReturnType<typeof kotakKeluarQuery>["queryFn"]>>
>[number];

export const STATUS_PESAN: Record<MessageStatus, { label: string; tone: StatusTone }> = {
  antre: { label: "Antre", tone: "info" },
  terkirim: { label: "Terkirim (simulasi)", tone: "success" },
  gagal: { label: "Gagal", tone: "danger" },
};

/** Saring kotak keluar menurut status dan kata kunci (resi, penerima, templat, isi). */
export function saringPesan<
  T extends Pick<PesanKeluar, "status" | "penerima" | "templat" | "isi"> & {
    shipment: { no_resi: string } | null;
  },
>(rows: readonly T[], status: MessageStatus | "semua", q: string): T[] {
  const needle = q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (status === "semua" || r.status === status) &&
      (!needle ||
        [r.shipment?.no_resi, r.penerima, r.templat, r.isi].some((v) =>
          v?.toLowerCase().includes(needle),
        )),
  );
}
