// Penyimpanan lokal halaman sopir. Foto dan isian disimpan di IndexedDB agar tidak hilang saat
// offline, saat sesi habis, atau saat halaman dimuat ulang. Token sesi disimpan di localStorage.

export type Peringatan = "buram" | "gelap";

export type Foto = {
  id: string;
  blob: Blob;
  sumber: "kamera" | "galeri";
  peringatan: Peringatan[];
};

export type Lokasi = { lat: number; lng: number; akurasi?: number };

export type Isian = {
  nama_penerima: string;
  catatan: string;
  cap_ok: boolean;
  cap_tidak_tersedia: boolean;
  alasan_tanpa_cap: string;
  lokasi: Lokasi | null;
};

export const ISIAN_KOSONG: Isian = {
  nama_penerima: "",
  catatan: "",
  cap_ok: false,
  cap_tidak_tersedia: false,
  alasan_tanpa_cap: "",
  lokasi: null,
};

export type Draf = { token: string; foto: Foto[]; isian: Isian; diubah: number };

export type StatusKiriman = "antre" | "terkirim" | "gagal";

/** Satu kiriman yang sudah ditekan "Kirim POD". id = client_submission_id di server. */
export type Kiriman = {
  id: string;
  token: string;
  foto: Foto[];
  isian: Isian;
  terunggah: number[];
  dibuat: number;
  status: StatusKiriman;
  error?: string | undefined;
  versi?: number | undefined;
  uploaded_at?: string | undefined;
};

const DB_NAME = "uniair-sopir";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("draf")) db.createObjectStore("draf", { keyPath: "token" });
      if (!db.objectStoreNames.contains("kiriman")) {
        db.createObjectStore("kiriman", { keyPath: "id" }).createIndex("token", "token");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
const db = () => (dbPromise ??= openDb());

async function tx<T>(
  store: "draf" | "kiriman",
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const store = {
  getDraf: (token: string) => tx<Draf>("draf", "readonly", (s) => s.get(token)),
  putDraf: (draf: Draf) => tx("draf", "readwrite", (s) => void s.put(draf)),
  hapusDraf: (token: string) => tx("draf", "readwrite", (s) => void s.delete(token)),
  daftarKiriman: async (token: string) =>
    (
      (await tx<Kiriman[]>("kiriman", "readonly", (s) => s.index("token").getAll(token))) ?? []
    ).sort((a, b) => a.dibuat - b.dibuat),
  putKiriman: (k: Kiriman) => tx("kiriman", "readwrite", (s) => void s.put(k)),
  hapusKiriman: (id: string) => tx("kiriman", "readwrite", (s) => void s.delete(id)),
};

// ---------------------------------------------------------------- sesi
const SESI_KEY = (token: string) => `uniair-sopir:sesi:${token}`;
export const TERAKHIR_KEY = "uniair-sopir:tautan-terakhir";

export function bacaSesi(token: string): string | null {
  try {
    const raw = localStorage.getItem(SESI_KEY(token));
    if (!raw) return null;
    const { sesi, expires_at } = JSON.parse(raw) as { sesi: string; expires_at: string };
    return new Date(expires_at).getTime() > Date.now() ? sesi : null;
  } catch {
    return null;
  }
}

export function simpanSesi(token: string, sesi: string, expires_at: string) {
  localStorage.setItem(SESI_KEY(token), JSON.stringify({ sesi, expires_at }));
}

export function hapusSesi(token: string) {
  localStorage.removeItem(SESI_KEY(token));
}
