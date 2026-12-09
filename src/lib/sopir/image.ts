// Pengolahan foto di HP: dikecilkan menjadi JPEG dengan sisi terpanjang 2000 px, lalu diperiksa
// apakah gelap atau buram. Pemeriksaan hanya peringatan; sopir tetap boleh mengirim.
import type { Peringatan } from "./store";

export const SISI_MAKS = 2000;
const SISI_ANALISIS = 400;
// Ambang heuristik, disetel pada foto dokumen kertas. Perlu dicek ulang saat uji lapangan.
export const AMBANG_GELAP = 60; // rata-rata luminans 0-255
export const AMBANG_BURAM = 60; // varians Laplacian pada gambar 400 px

export function ukuranTarget(lebar: number, tinggi: number, maks = SISI_MAKS) {
  const skala = Math.min(1, maks / Math.max(lebar, tinggi));
  return { lebar: Math.round(lebar * skala), tinggi: Math.round(tinggi * skala) };
}

/** Rata-rata luminans dan varians Laplacian dari data RGBA. */
export function analisisPiksel(data: Uint8ClampedArray, lebar: number, tinggi: number) {
  const n = lebar * tinggi;
  const abu = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const v = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
    abu[i] = v;
    total += v;
  }
  let jumlah = 0;
  let jumlahKuadrat = 0;
  let k = 0;
  for (let y = 1; y < tinggi - 1; y++) {
    for (let x = 1; x < lebar - 1; x++) {
      const i = y * lebar + x;
      const lap = abu[i - lebar]! + abu[i + lebar]! + abu[i - 1]! + abu[i + 1]! - 4 * abu[i]!;
      jumlah += lap;
      jumlahKuadrat += lap * lap;
      k++;
    }
  }
  const rata = k ? jumlah / k : 0;
  return {
    luminans: n ? total / n : 0,
    ketajaman: k ? jumlahKuadrat / k - rata * rata : 0,
  };
}

export function peringatanDari(s: { luminans: number; ketajaman: number }): Peringatan[] {
  const hasil: Peringatan[] = [];
  if (s.luminans < AMBANG_GELAP) hasil.push("gelap");
  if (s.ketajaman < AMBANG_BURAM) hasil.push("buram");
  return hasil;
}

async function bukaGambar(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Safari lama: jatuh ke elemen <img>.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function kanvas(lebar: number, tinggi: number) {
  const c = document.createElement("canvas");
  c.width = lebar;
  c.height = tinggi;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Kanvas tidak tersedia");
  return { c, ctx };
}

export async function prosesFoto(file: Blob): Promise<{ blob: Blob; peringatan: Peringatan[] }> {
  const img = await bukaGambar(file);
  const asli = { lebar: img.width, tinggi: img.height };
  if (!asli.lebar || !asli.tinggi) throw new Error("File bukan gambar yang bisa dibaca");

  const t = ukuranTarget(asli.lebar, asli.tinggi);
  const besar = kanvas(t.lebar, t.tinggi);
  besar.ctx.fillStyle = "#fff";
  besar.ctx.fillRect(0, 0, t.lebar, t.tinggi);
  besar.ctx.drawImage(img, 0, 0, t.lebar, t.tinggi);
  const blob = await new Promise<Blob>((resolve, reject) =>
    besar.c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Gagal mengubah foto"))),
      "image/jpeg",
      0.85,
    ),
  );

  const a = ukuranTarget(asli.lebar, asli.tinggi, SISI_ANALISIS);
  const kecil = kanvas(a.lebar, a.tinggi);
  kecil.ctx.drawImage(img, 0, 0, a.lebar, a.tinggi);
  const stat = analisisPiksel(
    kecil.ctx.getImageData(0, 0, a.lebar, a.tinggi).data,
    a.lebar,
    a.tinggi,
  );
  if ("close" in img) img.close();

  return { blob, peringatan: peringatanDari(stat) };
}
