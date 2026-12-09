// Pengirim antrean kiriman POD. Setiap kiriman punya ID unik (client_submission_id) yang dibuat
// sekali saat sopir menekan "Kirim POD". Semua percobaan ulang memakai ID yang sama, dan server
// menyimpan paling banyak satu kiriman per ID, sehingga kiriman tidak pernah ganda.
import { sopirApi, SopirError } from "./api";
import { store, type Kiriman } from "./store";

export type HasilProses = { perluOtp: boolean };

let berjalan: Promise<HasilProses> | null = null;

/** Mengirim semua kiriman yang belum terkirim untuk tautan ini. Hanya satu proses pada satu waktu. */
export function prosesAntrean(
  token: string,
  sesi: string | null,
  onUbah: (k: Kiriman) => void,
): Promise<HasilProses> {
  berjalan ??= jalankan(token, sesi, onUbah).finally(() => {
    berjalan = null;
  });
  return berjalan;
}

async function jalankan(
  token: string,
  sesi: string | null,
  onUbah: (k: Kiriman) => void,
): Promise<HasilProses> {
  const daftar = (await store.daftarKiriman(token)).filter((k) => k.status !== "terkirim");
  if (daftar.length === 0) return { perluOtp: false };
  if (!sesi) return { perluOtp: true };

  for (const awal of daftar) {
    let k: Kiriman = { ...awal, status: "antre", error: undefined };
    const simpan = async (perubahan: Partial<Kiriman>) => {
      k = { ...k, ...perubahan };
      await store.putKiriman(k);
      onUbah(k);
    };
    try {
      for (let i = 0; i < k.foto.length; i++) {
        const halaman = i + 1;
        if (k.terunggah.includes(halaman)) continue;
        try {
          await sopirApi.unggah(sesi, k.id, halaman, k.foto[i]!.blob);
        } catch (e) {
          // Kiriman ini mungkin sudah tersimpan di server (jawaban sebelumnya hilang di jalan).
          // Lanjut ke langkah kirim: server akan mengembalikan kiriman yang sudah ada.
          if (e instanceof SopirError && e.kode === "sudah_terkirim") break;
          throw e;
        }
        await simpan({ terunggah: [...k.terunggah, halaman] });
      }
      const hasil = await sopirApi.kirim({
        sesi,
        kiriman: k.id,
        ...k.isian,
        halaman: k.foto.map((f, i) => ({
          halaman: i + 1,
          sumber: f.sumber,
          peringatan: f.peringatan,
        })),
      });
      // Foto sudah aman di server: lepaskan blob dari HP, simpan ringkasannya saja.
      await simpan({
        status: "terkirim",
        foto: [],
        versi: hasil.versi,
        uploaded_at: hasil.uploaded_at,
      });
    } catch (e) {
      if (!(e instanceof SopirError)) {
        await simpan({ status: "antre", error: "Terjadi gangguan. Akan dicoba lagi." });
        return { perluOtp: false };
      }
      if (e.kode === "sesi_habis") {
        await simpan({ status: "antre", error: e.message });
        return { perluOtp: true };
      }
      if (e.jaringan || e.status === 429) {
        await simpan({ status: "antre", error: e.message });
        return { perluOtp: false };
      }
      await simpan({ status: "gagal", error: e.message });
    }
  }
  return { perluOtp: false };
}
