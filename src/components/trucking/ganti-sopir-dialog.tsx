import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, UserRoundCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useAksi } from "@/components/trucking/use-aksi";
import { sopirAktifQuery, labelPilihanSopir } from "@/lib/aksi-pod";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/session";

/**
 * Ganti sopir resi. Daftar hanya sopir aktif (RLS membatasi: vendor hanya sopir vendornya).
 * Tautan unggah lama dicabut oleh server.
 */
export function GantiSopirDialog({
  shipmentId,
  noResi,
  driverId,
  vendorId,
}: {
  shipmentId: string;
  noResi: string;
  /** Sopir saat ini (tidak ditawarkan lagi). */
  driverId: string | null;
  /** Non-null untuk koordinator vendor: hanya sopir vendornya. */
  vendorId: string | null;
}) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [pilih, setPilih] = useState("");
  const [coba, setCoba] = useState(false);
  const sopir = useQuery({ ...sopirAktifQuery(vendorId), enabled: open });
  const daftar = (sopir.data ?? []).filter((d) => d.id !== driverId);

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      setPilih("");
      setCoba(false);
      setGalat(null);
    }
  }

  async function kirim() {
    setCoba(true);
    if (!pilih) return;
    const ok = await jalankan(async () => {
      const { error } = await supabase.rpc("ganti_sopir", {
        _shipment_id: shipmentId,
        _driver_id: pilih,
      });
      if (error) throw error;
    }, "Sopir diganti. Tautan lama dicabut.");
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-white/70">
          <UserRoundCog />
          Ganti sopir
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ganti sopir {noResi}</DialogTitle>
          <DialogDescription>
            Pilih sopir aktif pengganti. Tautan unggah POD milik sopir lama langsung dicabut; sopir
            baru perlu tautan baru dari CS.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="ganti-sopir">Sopir pengganti</Label>
            <NativeSelect
              id="ganti-sopir"
              value={pilih}
              disabled={sopir.isLoading}
              onChange={(e) => setPilih(e.target.value)}
            >
              <option value="">{sopir.isLoading ? "Memuat…" : "Pilih sopir…"}</option>
              {daftar.map((d) => (
                <option key={d.id} value={d.id}>
                  {labelPilihanSopir(d)}
                </option>
              ))}
            </NativeSelect>
            {sopir.data && daftar.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Tidak ada sopir aktif lain untuk dipilih.
              </p>
            )}
          </div>
          <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
            Tautan lama dicabut dan sesi sopir lama berakhir. Foto yang sudah masuk tetap tersimpan.
          </p>
          {sopir.error && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(sopir.error)}
            </p>
          )}
          {coba && !pilih && (
            <p role="alert" className="text-sm text-destructive">
              Pilih sopir pengganti.
            </p>
          )}
          {galat && (
            <p role="alert" className="text-sm text-destructive">
              {galat}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={sibuk}>
            Batal
          </Button>
          <Button onClick={kirim} disabled={sibuk}>
            {sibuk && <Loader2 className="animate-spin" />}
            Ganti sopir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
