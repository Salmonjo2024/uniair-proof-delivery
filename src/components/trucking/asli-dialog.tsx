import { useState } from "react";
import { FileCheck2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAksi } from "@/components/trucking/use-aksi";
import { supabase } from "@/integrations/supabase/client";
import { inputWib, validasiAsli, wibKeIso } from "@/lib/aksi-pod";

/** Catat kertas POD asli sudah diterima kantor: tanggal-jam (WIB), penerima, dan "cocok dengan foto". */
export function AsliDialog({
  shipmentId,
  noResi,
  namaDefault,
}: {
  shipmentId: string;
  noResi: string;
  namaDefault: string;
}) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [waktu, setWaktu] = useState("");
  const [penerima, setPenerima] = useState("");
  const [cocok, setCocok] = useState(false);
  const [coba, setCoba] = useState(false);
  const iso = wibKeIso(waktu);
  const salah = validasiAsli({ diterimaIso: iso, penerima, cocok });

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      setWaktu(inputWib(new Date()));
      setPenerima(namaDefault);
      setCocok(false);
      setCoba(false);
      setGalat(null);
    }
  }

  async function kirim() {
    setCoba(true);
    if (salah || !iso) return;
    const ok = await jalankan(async () => {
      const { error } = await supabase.rpc("tandai_asli_diterima", {
        _shipment_id: shipmentId,
        _diterima_at: iso,
        _penerima: penerima.trim(),
        _cocok_dengan_foto: cocok,
      });
      if (error) throw error;
    }, "Kertas asli dicatat diterima kantor.");
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-white/70">
          <FileCheck2 />
          Tandai asli diterima
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Tandai kertas asli diterima</DialogTitle>
          <DialogDescription>
            Catat kertas POD asli resi {noResi} yang sudah sampai di kantor. Pencatatan hanya bisa
            dilakukan satu kali.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="asli-waktu">Tanggal dan jam diterima (WIB)</Label>
            <Input
              id="asli-waktu"
              type="datetime-local"
              value={waktu}
              onChange={(e) => setWaktu(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="asli-penerima">Penerima di kantor</Label>
            <Input
              id="asli-penerima"
              maxLength={120}
              value={penerima}
              onChange={(e) => setPenerima(e.target.value)}
            />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="asli-cocok"
              className="mt-0.5"
              checked={cocok}
              onCheckedChange={(v) => setCocok(v === true)}
            />
            <Label htmlFor="asli-cocok" className="cursor-pointer text-sm font-normal leading-snug">
              Cocok dengan foto POD
            </Label>
          </div>
          {coba && salah && (
            <p role="alert" className="text-sm text-destructive">
              {salah}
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
            Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
