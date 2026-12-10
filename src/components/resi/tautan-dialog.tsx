import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Link2, Link2Off, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage, formatWib } from "@/lib/session";
import { bacaGalat } from "@/lib/aksi-pod";
import { invalidasiPod } from "@/lib/trucking";
import { cn } from "@/lib/utils";

/** Resi yang dibutuhkan dialog: baris Data Resi (`ShipmentRow`) maupun baris antrean Trucking & POD. */
export type TautanTarget = {
  id: string;
  no_resi: string;
  is_sample: boolean;
  driver: { nama: string } | null;
};

/** Tautan unggah POD untuk sopir: terbitkan, salin, terbitkan ulang, cabut. */
export function TautanDialog({
  shipment,
  isAdmin,
  triggerClassName,
}: {
  shipment: TautanTarget;
  isAdmin: boolean;
  triggerClassName?: string;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<"buat" | "ulang" | "cabut" | null>(null);
  const [disalin, setDisalin] = useState(false);

  // Mode simulasi (sebelum adapter WhatsApp/SMS di Tahap 4): admin bisa membaca OTP data contoh.
  const otp = useQuery({
    queryKey: ["otp-simulasi", shipment.id],
    enabled: open && isAdmin && shipment.is_sample,
    refetchInterval: open ? 5000 : false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages_outbox")
        .select("isi,created_at")
        .eq("shipment_id", shipment.id)
        .eq("saluran", "simulasi")
        .eq("templat", "otp")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  async function terbitkan(ulang: boolean) {
    setBusy(ulang ? "ulang" : "buat");
    const { data, error } = await supabase.functions.invoke("tautan-sopir", {
      body: { shipment_id: shipment.id, ulang },
    });
    setBusy(null);
    if (error) {
      toast.error((await bacaGalat(error)).message);
      return;
    }
    setUrl((data as { url: string }).url);
    setDisalin(false);
    if (ulang) {
      toast.success(
        "Tautan baru diterbitkan dan akan dikirim otomatis ke sopir. Tautan lama tidak berlaku lagi.",
      );
    }
  }

  async function cabut() {
    setBusy("cabut");
    const { error } = await supabase.rpc("cabut_tautan_sopir", { _shipment_id: shipment.id });
    setBusy(null);
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    setUrl(null);
    toast.success("Tautan dicabut. Sopir tidak bisa lagi membuka tautan ini.");
    await invalidasiPod(queryClient, shipment.id);
  }

  async function salin() {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setDisalin(true);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setUrl(null);
      }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className={cn("glass-row", triggerClassName)}
          disabled={!shipment.driver}
          title={shipment.driver ? undefined : "Resi belum punya sopir"}
        >
          <Link2 />
          Tautan
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Tautan sopir {shipment.no_resi}</DialogTitle>
          <DialogDescription>
            Sopir {shipment.driver?.nama ?? "—"} membuka tautan ini lalu memasukkan kode OTP. Satu
            tautan aktif per resi; terbitkan ulang membuat tautan lama tidak berlaku. Tautan yang
            ditampilkan atau diterbitkan ulang di sini juga dikirim otomatis ke sopir lewat WhatsApp
            (SMS bila WhatsApp gagal) dalam beberapa menit; pada mode simulasi pesannya muncul di
            Kotak keluar.
          </DialogDescription>
        </DialogHeader>

        {url ? (
          <div className="flex gap-2">
            <Input readOnly value={url} aria-label="Tautan sopir" className="font-mono text-xs" />
            <Button type="button" variant="outline" onClick={salin} aria-label="Salin tautan">
              {disalin ? <Check /> : <Copy />}
            </Button>
          </div>
        ) : (
          <Button onClick={() => terbitkan(false)} disabled={busy !== null}>
            {busy === "buat" ? <Loader2 className="animate-spin" /> : <Link2 />}
            Tampilkan tautan
          </Button>
        )}

        {isAdmin && shipment.is_sample && (
          <div className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
            <div className="font-medium text-warning">Mode simulasi (data contoh)</div>
            {otp.data ? (
              <p>
                OTP terakhir: <span className="font-mono">{otp.data.isi}</span>{" "}
                <span className="text-muted-foreground">({formatWib(otp.data.created_at)})</span>
              </p>
            ) : (
              <p className="text-muted-foreground">Belum ada OTP terkirim.</p>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
          <Button variant="outline" onClick={() => terbitkan(true)} disabled={busy !== null}>
            {busy === "ulang" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Terbitkan ulang
          </Button>
          <Button
            variant="outline"
            className="text-destructive"
            onClick={cabut}
            disabled={busy !== null}
          >
            {busy === "cabut" ? <Loader2 className="animate-spin" /> : <Link2Off />}
            Cabut tautan
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
