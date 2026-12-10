// Aturan dan pemanggilan untuk aksi di panel "Trucking & POD". Aturan di sini hanya menentukan
// tombol mana yang tampil atau aktif; server (fungsi SQL dan Edge Function) tetap penentu.
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage, hasAnyRole, type Me } from "@/lib/session";
import type { AntreanRow, PengecualianRow, RejectReason } from "@/lib/trucking";

// ---------------------------------------------------------------------------
// Checklist verifikasi
// ---------------------------------------------------------------------------

/** Kunci JSON persis seperti yang diminta `terima_pod`; label dari spec (a)-(e). */
export const CHECKLIST_ITEM = [
  { key: "resi_cocok", huruf: "a", label: "Nomor resi cocok" },
  { key: "ttd_nama", huruf: "b", label: "Tanda tangan dan nama penerima ada" },
  { key: "cap", huruf: "c", label: "Cap perusahaan customer ada dan terbaca" },
  {
    key: "koli_catatan",
    huruf: "d",
    label: "Jumlah koli sesuai dan catatan kerusakan sudah dibaca",
  },
  { key: "halaman_terbaca", huruf: "e", label: "Semua halaman terbaca" },
] as const;

export type ChecklistKey = (typeof CHECKLIST_ITEM)[number]["key"];
export type Checklist = Record<ChecklistKey, boolean>;

export const CHECKLIST_KOSONG: Checklist = {
  resi_cocok: false,
  ttd_nama: false,
  cap: false,
  koli_catatan: false,
  halaman_terbaca: false,
};

/** Poin (c) digantikan pengecualian cap yang sudah disetujui supervisor. */
export function capDiganti(e: Pick<PengecualianRow, "status"> | null | undefined): boolean {
  return e?.status === "disetujui";
}

/**
 * "Terima POD" aktif bila semua poin tercentang, atau (c) diganti pengecualian yang disetujui.
 * Bila sopir melaporkan cap tidak tersedia, POD hanya bisa diterima dengan pengecualian yang
 * disetujui (sama dengan `terima_pod` di server), walau poin (c) dicentang.
 */
export function bolehTerima(c: Checklist, diganti: boolean, capTidakTersedia = false): boolean {
  if (capTidakTersedia && !diganti) return false;
  return CHECKLIST_ITEM.every(({ key }) => (key === "cap" && diganti) || c[key]);
}

/** Isi checklist yang dikirim ke server: dengan pengecualian disetujui, `cap` dikirim false. */
export function checklistKirim(c: Checklist, diganti: boolean): Checklist {
  return { ...c, cap: diganti ? false : c.cap };
}

// ---------------------------------------------------------------------------
// Hak tampil aksi per peran (server tetap memeriksa ulang)
// ---------------------------------------------------------------------------

export type IzinAksi = {
  verifikasi: boolean;
  ajukanPengecualian: boolean;
  putuskanPengecualian: boolean;
  tandaiAsli: boolean;
  tautan: boolean;
  gantiSopir: boolean;
  unggahAtasNama: boolean;
};

export function izinAksi(me: Me | null | undefined, row: AntreanRow): IzinAksi {
  const admin = hasAnyRole(me, ["admin"]);
  const supervisor = hasAnyRole(me, ["supervisor_cs"]);
  const trucking = hasAnyRole(me, ["admin_trucking"]);
  const csPemilik = !!me && hasAnyRole(me, ["cs"]) && row.cs_id === me.userId;
  const vendorPemilik =
    !!me &&
    hasAnyRole(me, ["vendor_koordinator"]) &&
    !!me.vendorId &&
    row.vendor_id === me.vendorId;
  const belumDiterima = row.photo_status !== "DITERIMA";
  const bisaUnggah = row.photo_status === "BELUM_DIUNGGAH" || row.photo_status === "DITOLAK";
  return {
    verifikasi: admin || supervisor || csPemilik,
    ajukanPengecualian: admin || supervisor || csPemilik,
    putuskanPengecualian: admin || supervisor,
    tandaiAsli:
      (admin || trucking || csPemilik) &&
      row.original_status === "BELUM_DITERIMA" &&
      !!row.arrival_at,
    tautan: (admin || trucking || supervisor || csPemilik) && belumDiterima,
    gantiSopir: (admin || trucking || csPemilik || vendorPemilik) && belumDiterima,
    unggahAtasNama: (admin || trucking || csPemilik) && bisaUnggah,
  };
}

/** Pengaju tidak boleh memutuskan pengajuannya sendiri. */
export function bolehPutuskan(
  me: Pick<Me, "userId"> | null | undefined,
  e: Pick<PengecualianRow, "status" | "diajukan_oleh">,
): boolean {
  return !!me && e.status === "diajukan" && e.diajukan_oleh !== me.userId;
}

// ---------------------------------------------------------------------------
// Validasi isian
// ---------------------------------------------------------------------------

/** Pesan galat untuk dialog Tolak, atau null bila boleh dikirim. */
export function validasiTolak(alasan: RejectReason | "", catatan: string): string | null {
  if (!alasan) return "Pilih alasan penolakan.";
  if (alasan === "lainnya" && !catatan.trim()) return "Alasan lainnya wajib disertai catatan.";
  if (catatan.trim().length > 1000) return "Catatan maksimal 1000 karakter.";
  return null;
}

export function validasiPengajuan(alasan: string, ada: boolean): string | null {
  if (!alasan.trim()) return "Isi alasan pengecualian cap.";
  if (alasan.trim().length > 1000) return "Alasan maksimal 1000 karakter.";
  if (!ada) return "Pilih foto bukti pengganti cap.";
  return null;
}

export const MAKS_HALAMAN = 10;

export function validasiUnggahAtasNama(i: {
  jumlahFoto: number;
  penerima: string;
  tanpaCap: boolean;
  alasanTanpaCap: string;
}): string | null {
  if (i.jumlahFoto < 1) return "Pilih minimal satu foto.";
  if (i.jumlahFoto > MAKS_HALAMAN) return `Maksimal ${MAKS_HALAMAN} halaman.`;
  if (!i.penerima.trim()) return "Isi nama penerima.";
  if (i.penerima.trim().length > 120) return "Nama penerima maksimal 120 karakter.";
  if (i.tanpaCap && !i.alasanTanpaCap.trim()) return "Isi alasan cap tidak tersedia.";
  if (i.alasanTanpaCap.trim().length > 500) return "Alasan maksimal 500 karakter.";
  return null;
}

// ---------------------------------------------------------------------------
// Tanggal-jam WIB untuk "Tandai asli diterima"
// ---------------------------------------------------------------------------

const WIB_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Nilai untuk `<input type="datetime-local">` (waktu dinding WIB, tanpa zona), mis. "2026-12-10T14:05". */
export function inputWib(d: Date): string {
  const p = Object.fromEntries(WIB_PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p["year"]}-${p["month"]}-${p["day"]}T${p["hour"]}:${p["minute"]}`;
}

/** Ubah nilai `datetime-local` (diartikan sebagai WIB) menjadi ISO UTC; null bila tidak valid. */
export function wibKeIso(nilai: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(nilai)) return null;
  const d = new Date(`${nilai}:00+07:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function validasiAsli(i: { diterimaIso: string | null; penerima: string; cocok: boolean }) {
  if (!i.diterimaIso) return "Isi tanggal dan jam kertas asli diterima.";
  if (!i.penerima.trim()) return "Isi nama penerima kertas asli.";
  if (i.penerima.trim().length > 120) return "Nama penerima maksimal 120 karakter.";
  if (!i.cocok) return 'Centang "Cocok dengan foto" setelah membandingkan kertas dengan foto POD.';
  return null;
}

// ---------------------------------------------------------------------------
// Pemanggilan Edge Function pod-staf
// ---------------------------------------------------------------------------

export class GalatAksi extends Error {
  constructor(
    message: string,
    public kode: string | null,
    public status: number | null,
  ) {
    super(message);
  }
}

/** Ubah galat `functions.invoke` menjadi `GalatAksi` dengan pesan Indonesia dari server. */
export async function bacaGalat(error: unknown): Promise<GalatAksi> {
  if (
    error &&
    typeof error === "object" &&
    "context" in error &&
    error.context instanceof Response
  ) {
    const body = (await error.context.json().catch(() => null)) as {
      error?: string;
      kode?: string;
    } | null;
    return new GalatAksi(
      body?.error ?? errorMessage(error),
      body?.kode ?? null,
      error.context.status,
    );
  }
  return new GalatAksi(errorMessage(error), null, null);
}

async function panggil<T>(
  aksi: string,
  opsi: { body: unknown; headers?: Record<string, string> },
): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`pod-staf?aksi=${aksi}`, {
    body: opsi.body as Blob | Record<string, unknown>,
    ...(opsi.headers ? { headers: opsi.headers } : {}),
  });
  if (error) throw await bacaGalat(error);
  return data as T;
}

/** Unggah bukti pengganti cap (JPEG); mengembalikan path untuk `ajukan_pengecualian_cap`. */
export async function unggahBukti(shipmentId: string, jpeg: Blob): Promise<string> {
  const r = await panggil<{ path: string }>("bukti", {
    body: jpeg,
    headers: { "Content-Type": "image/jpeg", "x-shipment": shipmentId },
  });
  return r.path;
}

export type HalamanStaf = { blob: Blob; peringatan: string[] };

export type IsianAtasNama = {
  shipmentId: string;
  /** client_submission_id: dibuat sekali per pengisian dan dipakai ulang di semua percobaan. */
  kiriman: string;
  halaman: HalamanStaf[];
  namaPenerima: string;
  catatan: string;
  tanpaCap: boolean;
  alasanTanpaCap: string;
};

/**
 * Unggah halaman satu per satu lalu catat kiriman atas nama sopir. Seperti klien sopir
 * (`pengirim.ts`): bila `unggah` menjawab 409 `sudah_terkirim` (kiriman ini sudah tercatat, jawaban
 * sebelumnya hilang), berhenti mengunggah dan langsung `kirim`; server mengembalikan kiriman yang ada
 * dengan `ulang: true`.
 */
export async function kirimAtasNama(
  i: IsianAtasNama,
  onHalaman?: (selesai: number) => void,
): Promise<{ versi: number; ulang: boolean }> {
  for (let n = 0; n < i.halaman.length; n++) {
    try {
      await panggil("unggah", {
        body: i.halaman[n]!.blob,
        headers: {
          "Content-Type": "image/jpeg",
          "x-shipment": i.shipmentId,
          "x-kiriman": i.kiriman,
          "x-halaman": String(n + 1),
        },
      });
      onHalaman?.(n + 1);
    } catch (e) {
      if (e instanceof GalatAksi && e.kode === "sudah_terkirim") break;
      throw e;
    }
  }
  const r = await panggil<{ versi: number; ulang?: boolean }>("kirim", {
    body: {
      shipment_id: i.shipmentId,
      kiriman: i.kiriman,
      nama_penerima: i.namaPenerima.trim(),
      ...(i.catatan.trim() ? { catatan: i.catatan.trim() } : {}),
      cap_ok: !i.tanpaCap,
      cap_tidak_tersedia: i.tanpaCap,
      ...(i.tanpaCap ? { alasan_tanpa_cap: i.alasanTanpaCap.trim() } : {}),
      halaman: i.halaman.map((h, n) => ({ halaman: n + 1, peringatan: h.peringatan })),
    },
  });
  return { versi: r.versi, ulang: r.ulang === true };
}

// ---------------------------------------------------------------------------
// Daftar sopir aktif untuk "Ganti sopir"
// ---------------------------------------------------------------------------

export type SopirPilihan = {
  id: string;
  nama: string;
  hp: string;
  vendor_id: string | null;
  vendor: { nama: string } | null;
};

/** Sopir aktif yang boleh dilihat peran ini (RLS); `vendorId` mempersempit ke sopir satu vendor. */
export const sopirAktifQuery = (vendorId: string | null) =>
  queryOptions({
    queryKey: ["sopir-aktif", vendorId],
    queryFn: async (): Promise<SopirPilihan[]> => {
      let q = supabase
        .from("drivers")
        .select("id,nama,hp,vendor_id,vendor:vendors(nama)")
        .eq("aktif", true)
        .order("nama");
      if (vendorId) q = q.eq("vendor_id", vendorId);
      const { data, error } = await q;
      if (error) throw error;
      return data;
    },
  });

/** "Nama (Uniair, …0001)": empat digit terakhir HP membedakan sopir bernama sama. */
export function labelPilihanSopir(d: Pick<SopirPilihan, "nama" | "hp" | "vendor">): string {
  return `${d.nama} (${d.vendor?.nama ?? "Uniair"}, …${d.hp.slice(-4)})`;
}
