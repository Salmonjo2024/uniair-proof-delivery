// Klien Edge Function `sopir`. Halaman sopir tidak memakai klien Supabase dan tidak pernah
// mengakses database atau storage secara langsung.

const BASE = `${import.meta.env["VITE_SUPABASE_URL"]}/functions/v1/sopir`;
const KEY = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string;

export class SopirError extends Error {
  constructor(
    public kode: string,
    message: string,
    public status: number,
    public sisa?: number,
  ) {
    super(message);
  }
  /** Gagal karena jaringan (offline atau sinyal putus), bukan karena ditolak server. */
  get jaringan() {
    return this.status === 0 || this.status >= 500;
  }
}

export type PhotoStatus = "BELUM_DIUNGGAH" | "MENUNGGU_VERIFIKASI" | "DITERIMA" | "DITOLAK";

export type ResiSopir = {
  no_resi: string;
  penerima: string;
  alamat: string;
  jumlah_koli: number;
  vendor: string | null;
  arrival_at: string | null;
  photo_status: PhotoStatus;
  original_status: "BELUM_DITERIMA" | "DITERIMA_KANTOR";
  original_deadline: string | null;
  original_diterima_at: string | null;
  boleh_unggah: boolean;
  kiriman_terakhir: {
    versi: number;
    uploaded_at: string;
    status: PhotoStatus;
    halaman: number;
    alasan_tolak: string | null;
    catatan_tolak: string | null;
    diterima_at: string | null;
  } | null;
};

export type HalamanKirim = { halaman: number; sumber: "kamera" | "galeri"; peringatan: string[] };

export type KirimPayload = {
  sesi: string;
  kiriman: string;
  nama_penerima: string;
  catatan: string;
  cap_ok: boolean;
  cap_tidak_tersedia: boolean;
  alasan_tanpa_cap: string;
  lokasi: { lat: number; lng: number; akurasi?: number } | null;
  halaman: HalamanKirim[];
};

async function post<T>(aksi: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}?aksi=${aksi}`, {
      method: "POST",
      ...init,
      headers: { apikey: KEY, ...(init.headers ?? {}) },
    });
  } catch {
    throw new SopirError(
      "offline",
      "Tidak ada sinyal. Data tersimpan di HP dan akan dikirim lagi.",
      0,
    );
  }
  const body = (await res.json().catch(() => null)) as
    (T & { kode?: string; error?: string; sisa?: number }) | null;
  if (!res.ok || !body) {
    throw new SopirError(
      body?.kode ?? "server",
      body?.error ?? "Terjadi gangguan. Coba lagi sebentar lagi.",
      res.status,
      body?.sisa,
    );
  }
  return body;
}

const postJson = <T>(aksi: string, body: unknown) =>
  post<T>(aksi, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const sopirApi = {
  buka: (token: string) => postJson<{ tujuan: string }>("buka", { token }),
  kirimOtp: (token: string) =>
    postJson<{ tujuan: string; berlaku_detik: number }>("kirim_otp", { token }),
  cekOtp: (token: string, kode: string) =>
    postJson<{ sesi: string; expires_at: string }>("cek_otp", { token, kode }),
  status: (sesi: string) => postJson<{ resi: ResiSopir }>("status", { sesi }),
  unggah: (sesi: string, kiriman: string, halaman: number, foto: Blob) =>
    post<{ ukuran: number }>("unggah", {
      headers: {
        "Content-Type": "image/jpeg",
        "x-sesi": sesi,
        "x-kiriman": kiriman,
        "x-halaman": String(halaman),
      },
      body: foto,
    }),
  kirim: (payload: KirimPayload) =>
    postJson<{ versi: number; uploaded_at: string; ulang: boolean }>("kirim", payload),
};
