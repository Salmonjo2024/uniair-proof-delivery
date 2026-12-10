import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, RotateCcw, Save } from "lucide-react";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  PENGATURAN_ANGKA,
  simpanPengaturan,
  validasiAngka,
  type DefinisiAngka,
  type Pengaturan,
} from "@/lib/pesan";
import { errorMessage } from "@/lib/session";

/** Nilai pengingat, tugas, eskalasi, dan tagihan. Tiap baris disimpan sendiri lewat `ubah_pengaturan`. */
export function NilaiPengaturan({ data }: { data: Pengaturan }) {
  return (
    <section aria-labelledby="judul-nilai" className="glass rounded-2xl p-4 sm:p-5">
      <h2 id="judul-nilai" className="text-base font-semibold text-navy">
        Batas waktu dan tagihan
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Dihitung dari waktu tiba (arrival). Perubahan berlaku pada putaran penjadwal berikutnya
        (tiap 5 menit).
      </p>
      <ul className="mt-4 divide-y divide-border/60">
        {PENGATURAN_ANGKA.map((def) => (
          <BarisAngka key={def.key} def={def} nilai={data[def.key]} />
        ))}
        <BarisTagihan nilai={data["billing_requires_original"]} />
      </ul>
    </section>
  );
}

function BarisAngka({ def, nilai }: { def: DefinisiAngka; nilai: unknown }) {
  const queryClient = useQueryClient();
  const tersimpan = typeof nilai === "number" ? String(nilai) : "";
  // Isian lokal; null berarti belum diubah (mengikuti nilai tersimpan terbaru).
  const [isian, setIsian] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nilaiIsian = isian ?? tersimpan;
  const galat = isian === null ? null : validasiAngka(def, isian);
  const berubah = isian !== null && isian.trim() !== tersimpan;
  const id = `setel-${def.key}`;

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    if (galat || !berubah) return;
    setBusy(true);
    try {
      await simpanPengaturan(queryClient, def.key, Number(nilaiIsian.trim()));
      toast.success(`${def.label} disimpan: ${nilaiIsian.trim()} ${def.satuan}.`);
      setIsian(null);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li data-setting={def.key}>
      <form
        onSubmit={simpan}
        className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0 sm:max-w-md">
          <Label htmlFor={id} className="font-medium">
            {def.label}
          </Label>
          <p className="mt-0.5 text-xs text-muted-foreground">{def.keterangan}</p>
          {galat && (
            <p role="alert" className="mt-1 text-xs text-destructive">
              {galat}
            </p>
          )}
        </div>
        <div className="flex flex-none items-center gap-2">
          <Input
            id={id}
            inputMode="numeric"
            value={nilaiIsian}
            onChange={(e) => setIsian(e.target.value)}
            aria-invalid={!!galat}
            aria-describedby={`${id}-satuan`}
            className="h-9 w-20 bg-white/90 text-right tabular-nums"
          />
          <span id={`${id}-satuan`} className="w-20 text-sm text-muted-foreground">
            {def.satuan}
          </span>
          {berubah && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={`Batalkan perubahan ${def.label}`}
              onClick={() => setIsian(null)}
            >
              <RotateCcw />
            </Button>
          )}
          <Button type="submit" size="sm" disabled={!berubah || !!galat || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />}
            Simpan
          </Button>
        </div>
      </form>
    </li>
  );
}

function BarisTagihan({ nilai }: { nilai: unknown }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  // Nilai yang menunggu konfirmasi; null berarti dialog tertutup. Teks dialog memakai nilai
  // kebalikan dari yang tersimpan (sakelar selalu mengusulkan kebalikannya).
  const [usulan, setUsulan] = useState<boolean | null>(null);
  const aktif = nilai !== false; // default server: true

  async function ubah(v: boolean) {
    setUsulan(null);
    setBusy(true);
    try {
      await simpanPengaturan(queryClient, "billing_requires_original", v);
      toast.success(
        v
          ? "Siap kirim tagihan kini mensyaratkan kertas asli diterima kantor."
          : "Siap kirim tagihan kini cukup dengan foto POD diterima.",
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li
      data-setting="billing_requires_original"
      className="flex items-center justify-between gap-3 py-3"
    >
      <div className="min-w-0 sm:max-w-md">
        <Label htmlFor="setel-billing" className="font-medium">
          Siap kirim tagihan mensyaratkan kertas asli
        </Label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Bila aktif, label &quot;Siap kirim tagihan&quot; muncul setelah foto POD diterima dan
          kertas asli diterima kantor. Bila mati, cukup foto POD diterima.
        </p>
      </div>
      <div className="flex flex-none items-center gap-2">
        {busy && <Loader2 aria-label="Menyimpan" className="size-4 animate-spin" />}
        <span className="text-sm text-muted-foreground">{aktif ? "Aktif" : "Mati"}</span>
        <Switch
          id="setel-billing"
          checked={aktif}
          disabled={busy}
          onCheckedChange={(v) => setUsulan(v)}
        />
      </div>
      <AlertDialog open={usulan !== null} onOpenChange={(o) => !o && setUsulan(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {!aktif
                ? "Wajibkan kertas asli untuk siap kirim tagihan?"
                : "Siap kirim tagihan tanpa kertas asli?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {!aktif
                ? 'Label "Siap kirim tagihan" hanya muncul setelah foto POD diterima dan kertas asli diterima kantor. Resi yang kertas aslinya belum diterima kehilangan label itu.'
                : 'Label "Siap kirim tagihan" muncul begitu foto POD diterima, walau kertas asli belum diterima kantor. Berlaku untuk semua resi.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => usulan !== null && ubah(usulan)}>
              {!aktif ? "Ya, wajibkan" : "Ya, tanpa kertas asli"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
