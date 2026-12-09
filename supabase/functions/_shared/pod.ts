// Helper bersama Edge Function `sopir` (sopir lewat tautan) dan `pod-staf` (staf, atas nama
// sopir): membaca JSON, membaca dan memvalidasi JPEG mentah, membaca isian kiriman POD, membuang
// badan permintaan yang tidak dibaca, dan memeriksa apakah kiriman sudah tercatat.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export const MAX_BYTES = 5 * 1024 * 1024;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const BUCKET = "pod-photos";

// Pesan untuk kode yang sama di kedua fungsi.
export const PESAN_POD: Record<string, string> = {
  sudah_terkirim: "POD untuk resi ini sudah terkirim dan sedang diperiksa CS.",
  jumlah_halaman: "Kirim 1 sampai 10 halaman foto.",
  nama_penerima: "Isi nama penerima.",
  alasan_tanpa_cap: "Tulis alasan customer tidak bisa memberi cap.",
  halaman_tidak_valid: "Data halaman foto tidak lengkap. Coba kirim ulang.",
  kiriman_tidak_valid: "Kiriman tidak valid.",
  terlalu_cepat: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.",
  format: "Foto harus JPEG.",
  ukuran: "Foto terlalu besar (maks. 5 MB).",
  cap: 'Centang "POD sudah ditandatangani dan dicap" atau pilih "Customer tidak bisa memberi cap".',
};

export type Gagal = { kode: string; status: number };

export async function bacaJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

// Badan JPEG mentah: content-type image/jpeg, ukuran 1 byte..5 MB (header dan isi), dan isi
// diawali magic byte FF D8 FF (bukan hanya header).
export async function bacaJpeg(req: Request): Promise<Uint8Array | Gagal> {
  if ((req.headers.get("content-type") ?? "").split(";")[0]!.trim() !== "image/jpeg") {
    return { kode: "format", status: 415 };
  }
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BYTES) {
    return { kode: "ukuran", status: 413 };
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return { kode: "ukuran", status: 413 };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return { kode: "format", status: 415 };
  }
  return bytes;
}

export function bacaLokasi(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const lat = Number(o["lat"]);
  const lng = Number(o["lng"]);
  const akurasi = Number(o["akurasi"]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat, lng, ...(Number.isFinite(akurasi) && akurasi >= 0 ? { akurasi } : {}) };
}

export type HalamanMasuk = { halaman: number; sumber: string; peringatan: string[] };

export type IsianKiriman = {
  kiriman: string;
  capTidakTersedia: boolean;
  halaman: HalamanMasuk[];
  namaPenerima: string;
  catatan: string | null;
  alasanTanpaCap: string | null;
  lokasi: Record<string, number> | null;
};

// Isian kirim POD: kiriman (uuid), cap XOR cap_tidak_tersedia (aturan bisnis 4), 1..10 halaman.
// sumber halaman ditentukan pemanggil (sopir: kamera/galeri; staf: atas_nama_sopir).
export function bacaIsianKiriman(
  body: Record<string, unknown> | null,
  sumber: (h: Record<string, unknown>) => string,
): IsianKiriman | Gagal {
  const kiriman = body?.["kiriman"];
  if (typeof kiriman !== "string" || !UUID_RE.test(kiriman)) {
    return { kode: "kiriman_tidak_valid", status: 400 };
  }
  const capOk = body?.["cap_ok"] === true;
  const capTidakTersedia = body?.["cap_tidak_tersedia"] === true;
  if (capOk === capTidakTersedia) return { kode: "cap", status: 400 };
  const halamanRaw = Array.isArray(body?.["halaman"]) ? (body!["halaman"] as unknown[]) : [];
  const halaman = halamanRaw.map((h) => {
    const o = (h ?? {}) as Record<string, unknown>;
    return {
      halaman: Number(o["halaman"]),
      sumber: sumber(o),
      peringatan: Array.isArray(o["peringatan"])
        ? (o["peringatan"] as unknown[]).filter((p): p is string => p === "buram" || p === "gelap")
        : [],
    };
  });
  if (halaman.length < 1 || halaman.length > 10) return { kode: "jumlah_halaman", status: 400 };
  return {
    kiriman,
    capTidakTersedia,
    halaman,
    namaPenerima: typeof body?.["nama_penerima"] === "string" ? body["nama_penerima"] : "",
    catatan: typeof body?.["catatan"] === "string" ? body["catatan"].slice(0, 1000) : null,
    alasanTanpaCap:
      typeof body?.["alasan_tanpa_cap"] === "string"
        ? body["alasan_tanpa_cap"].slice(0, 500)
        : null,
    lokasi: bacaLokasi(body?.["lokasi"]),
  };
}

// Klien HTTP menunggu badan permintaan terkirim habis sebelum membaca jawaban. Bila fungsi menjawab
// lebih awal (401, 403, 409, 413, 429, dll.) tanpa membaca badan foto, unggahan besar menggantung.
// Badan yang belum dibaca dibuang dulu, dibatasi 8 MB agar tidak membaca tanpa batas.
const BATAS_BUANG = 8 * 1024 * 1024;
export async function buangBadan(req: Request): Promise<void> {
  if (req.bodyUsed || !req.body) return;
  const reader = req.body.getReader();
  let dibaca = 0;
  try {
    while (dibaca <= BATAS_BUANG) {
      const { done, value } = await reader.read();
      if (done) return;
      dibaca += value.byteLength;
    }
    await reader.cancel();
  } catch {
    // Koneksi diputus klien: tidak ada yang perlu dibuang lagi.
  }
}

// Kiriman (client_submission_id) yang sudah tercatat sebagai POD: fotonya tidak boleh ditimpa
// (aturan bisnis 8; storage juga menolak lewat trigger pod_photos_lindungi_tercatat).
export async function kirimanTercatat(db: SupabaseClient, kiriman: string): Promise<boolean> {
  const { data, error } = await db.from("pods").select("id").eq("client_submission_id", kiriman);
  if (error) throw new Error(`pods: ${error.message}`);
  return (data ?? []).length > 0;
}
