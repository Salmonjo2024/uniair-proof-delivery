import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, MapPinCheck } from "lucide-react";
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
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/session";
import type { ShipmentRow } from "@/lib/shipments";
import { cn } from "@/lib/utils";

/** Tandai resi tiba memakai jam server, dengan konfirmasi karena tidak bisa diubah dari layar. */
export function MarkArrivedButton({
  shipment,
  className,
}: {
  shipment: ShipmentRow;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    const { error } = await supabase.rpc("mark_arrived", { _shipment_id: shipment.id });
    setBusy(false);
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    toast.success(`${shipment.no_resi} ditandai tiba.`);
    await queryClient.invalidateQueries({ queryKey: ["shipments"] });
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          className={cn("bg-white/70", className)}
        >
          {busy ? <Loader2 className="animate-spin" /> : <MapPinCheck />}
          Tandai tiba
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Tandai {shipment.no_resi} tiba?</AlertDialogTitle>
          <AlertDialogDescription>
            Waktu tiba diisi dengan jam server saat ini dan tidak bisa diubah dari layar ini. Waktu
            ini menjadi dasar batas unggah POD dan kertas asli.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Batal</AlertDialogCancel>
          <AlertDialogAction onClick={confirm}>Tandai tiba</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
