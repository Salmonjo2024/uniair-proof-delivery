import { useState } from "react";
import { Loader2, RotateCcw } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useAksi } from "@/components/trucking/use-aksi";
import { supabase } from "@/integrations/supabase/client";
import { validasiTolak } from "@/lib/aksi-pod";
import { REJECT_REASON_LABEL, type RejectReason } from "@/lib/trucking";

/** Tolak POD: wajib memilih alasan; "Lainnya" wajib catatan. Sopir lalu diminta mengunggah ulang. */
export function TolakDialog({
  shipmentId,
  podId,
  versi,
  pengecualianTerbuka,
}: {
  shipmentId: string;
  podId: string;
  versi: number;
  /** Ada pengajuan pengecualian cap yang belum diputuskan (ditutup otomatis oleh server). */
  pengecualianTerbuka: boolean;
}) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [alasan, setAlasan] = useState<RejectReason | "">("");
  const [catatan, setCatatan] = useState("");
  const [coba, setCoba] = useState(false);
  const salah = validasiTolak(alasan, catatan);

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      setAlasan("");
      setCatatan("");
      setCoba(false);
      setGalat(null);
    }
  }

  async function kirim() {
    setCoba(true);
    if (salah || !alasan) return;
    const ok = await jalankan(async () => {
      const { error } = await supabase.rpc("tolak_pod", {
        _pod_id: podId,
        _alasan: alasan,
        _catatan: catatan.trim(),
      });
      if (error) throw error;
    }, "POD ditolak. Sopir diminta mengunggah ulang.");
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-white/70 text-destructive">
          <RotateCcw />
          Tolak
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Tolak POD versi {versi}</DialogTitle>
          <DialogDescription>
            Sopir akan diminta mengunggah ulang POD lewat tautan yang sama. Versi ini tetap
            tersimpan di riwayat.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="tolak-alasan">Alasan penolakan</Label>
            <NativeSelect
              id="tolak-alasan"
              value={alasan}
              onChange={(e) => setAlasan(e.target.value as RejectReason | "")}
            >
              <option value="">Pilih alasan…</option>
              {(Object.keys(REJECT_REASON_LABEL) as RejectReason[]).map((k) => (
                <option key={k} value={k}>
                  {REJECT_REASON_LABEL[k]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tolak-catatan">
              Catatan{" "}
              <span className="font-normal text-muted-foreground">
                {alasan === "lainnya" ? "(wajib)" : "(opsional)"}
              </span>
            </Label>
            <Textarea
              id="tolak-catatan"
              rows={3}
              maxLength={1000}
              value={catatan}
              onChange={(e) => setCatatan(e.target.value)}
              placeholder="Pesan untuk sopir, mis. foto ulang bagian cap"
            />
          </div>
          {pengecualianTerbuka && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
              Pengajuan pengecualian cap yang masih terbuka ikut ditutup. Versi baru perlu pengajuan
              baru.
            </p>
          )}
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
          <Button variant="destructive" onClick={kirim} disabled={sibuk}>
            {sibuk && <Loader2 className="animate-spin" />}
            Tolak POD
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
