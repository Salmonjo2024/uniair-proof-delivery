import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { akhirPekan, formatTanggal, HARI_LIBUR_KEY, hariLiburQuery } from "@/lib/pesan";
import { errorMessage } from "@/lib/session";

/** Kelola hari libur (admin). Hari kerja = Senin-Jumat dikurangi daftar ini. */
export function HariLibur() {
  const queryClient = useQueryClient();
  const libur = useQuery(hariLiburQuery());
  const [tanggal, setTanggal] = useState("");
  const [keterangan, setKeterangan] = useState("");
  const [busy, setBusy] = useState(false);

  async function invalidasi() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: HARI_LIBUR_KEY }),
      // Batas kertas asli di antrean dihitung dengan hari libur.
      queryClient.invalidateQueries({ queryKey: ["antrean-pod"] }),
    ]);
  }

  async function tambah(e: React.FormEvent) {
    e.preventDefault();
    if (!tanggal) return;
    setBusy(true);
    const { error } = await supabase.rpc("tambah_hari_libur", {
      _tanggal: tanggal,
      _keterangan: keterangan.trim(),
    });
    setBusy(false);
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    toast.success(`${formatTanggal(tanggal)} ditambahkan ke hari libur.`);
    setTanggal("");
    setKeterangan("");
    await invalidasi();
  }

  async function hapus(t: string) {
    const { error } = await supabase.rpc("hapus_hari_libur", { _tanggal: t });
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    toast.success(`${formatTanggal(t)} dihapus dari hari libur.`);
    await invalidasi();
  }

  return (
    <section aria-labelledby="judul-libur" className="glass rounded-2xl p-4 sm:p-5">
      <h2 id="judul-libur" className="text-base font-semibold text-navy">
        Hari libur
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Hari kerja dihitung Senin–Jumat dikurangi tanggal di bawah ini, mulai hari setelah tiba. Isi
        libur nasional dan cuti bersama periode pilot.
      </p>

      <form onSubmit={tambah} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="libur-tanggal">Tanggal</Label>
          <Input
            id="libur-tanggal"
            type="date"
            required
            value={tanggal}
            onChange={(e) => setTanggal(e.target.value)}
            className="h-9 bg-white/90 sm:w-44"
          />
        </div>
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="libur-keterangan">Keterangan (opsional)</Label>
          <Input
            id="libur-keterangan"
            maxLength={200}
            placeholder="mis. Tahun Baru"
            value={keterangan}
            onChange={(e) => setKeterangan(e.target.value)}
            className="h-9 bg-white/90"
          />
        </div>
        <Button type="submit" disabled={busy || !tanggal}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus />}
          Tambah
        </Button>
      </form>
      {tanggal && akhirPekan(tanggal) && (
        <p className="mt-2 text-xs text-warning">
          {formatTanggal(tanggal)} jatuh di akhir pekan, yang memang sudah bukan hari kerja.
        </p>
      )}

      {libur.error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {errorMessage(libur.error)}
        </p>
      )}
      {libur.isLoading ? (
        <div className="grid place-items-center py-8 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : libur.data && libur.data.length > 0 ? (
        <ul className="mt-4 space-y-1.5" aria-label="Daftar hari libur">
          {libur.data.map((h) => (
            <li
              key={h.tanggal}
              data-libur={h.tanggal}
              className="glass-row flex items-center justify-between gap-3 rounded-xl py-2 pl-4 pr-2"
            >
              <div className="min-w-0">
                <div className="font-medium">{formatTanggal(h.tanggal)}</div>
                {h.keterangan && (
                  <div className="break-words text-xs text-muted-foreground">{h.keterangan}</div>
                )}
              </div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Hapus hari libur ${formatTanggal(h.tanggal)}`}
                  >
                    <Trash2 />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Hapus {formatTanggal(h.tanggal)}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Tanggal ini kembali dihitung sebagai hari kerja bila jatuh pada Senin–Jumat.
                      Batas kertas asli resi yang terdampak bisa maju.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Batal</AlertDialogCancel>
                    <AlertDialogAction onClick={() => hapus(h.tanggal)}>Hapus</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-xl bg-warning/10 p-3 text-sm text-warning">
          Belum ada hari libur. Hari kerja dihitung Senin–Jumat saja.
        </p>
      )}
    </section>
  );
}
