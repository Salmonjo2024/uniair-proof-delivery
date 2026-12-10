import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/session";
import { invalidasiPod } from "@/lib/trucking";

/**
 * Menjalankan satu aksi tulis pada sebuah resi: status sibuk, galat dari server (ditampilkan apa adanya),
 * toast berhasil atau gagal, lalu (berhasil maupun gagal) memuat ulang antrean, panel detail, dan tugas.
 */
export function useAksi(shipmentId: string) {
  const queryClient = useQueryClient();
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);

  async function jalankan(fn: () => Promise<unknown>, pesanBerhasil: string): Promise<boolean> {
    setSibuk(true);
    setGalat(null);
    try {
      await fn();
      toast.success(pesanBerhasil);
      return true;
    } catch (e) {
      const pesan = errorMessage(e);
      setGalat(pesan);
      toast.error(pesan);
      return false;
    } finally {
      setSibuk(false);
      // Juga saat gagal: server mungkin sudah berubah (mis. aksi orang lain), tampilan perlu segar.
      await invalidasiPod(queryClient, shipmentId);
    }
  }

  return { sibuk, galat, setGalat, jalankan };
}
