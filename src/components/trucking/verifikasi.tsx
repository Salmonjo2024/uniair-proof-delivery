import { useState } from "react";
import { CheckCheck, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Judul } from "@/components/trucking/umum";
import { TolakDialog } from "@/components/trucking/tolak-dialog";
import { useAksi } from "@/components/trucking/use-aksi";
import { supabase } from "@/integrations/supabase/client";
import {
  bolehTerima,
  capDiganti,
  CHECKLIST_ITEM,
  CHECKLIST_KOSONG,
  checklistKirim,
  type Checklist,
  type ChecklistKey,
} from "@/lib/aksi-pod";
import type { PengecualianRow, PodDetailFoto } from "@/lib/trucking";

/**
 * Checklist (a)-(e), "Terima POD", dan "Tolak" untuk versi POD terbaru. Tombol terima aktif bila semua
 * poin tercentang atau (c) diganti pengecualian yang sudah disetujui. Server tetap memeriksa ulang
 * dan galatnya ditampilkan apa adanya.
 */
export function Verifikasi({
  shipmentId,
  pod,
  pengecualian,
}: {
  shipmentId: string;
  pod: PodDetailFoto;
  pengecualian: PengecualianRow | null;
}) {
  const { sibuk, galat, jalankan } = useAksi(shipmentId);
  const [cek, setCek] = useState<Checklist>(CHECKLIST_KOSONG);
  const diganti = capDiganti(pengecualian);
  const aktif = bolehTerima(cek, diganti, pod.cap_tidak_tersedia);

  function terima() {
    return jalankan(async () => {
      const { error } = await supabase.rpc("terima_pod", {
        _pod_id: pod.id,
        _checklist: checklistKirim(cek, diganti),
      });
      if (error) throw error;
    }, "POD diterima.");
  }

  return (
    <section aria-label="Verifikasi POD" className="glass space-y-3 rounded-xl p-3">
      <Judul>Verifikasi versi {pod.versi}</Judul>
      <ul className="space-y-2">
        {CHECKLIST_ITEM.map(({ key, huruf, label }) => {
          const id = `cek-${key}`;
          if (key === "cap" && diganti) {
            return (
              <li key={key} className="flex items-start gap-2 text-sm" data-cek="cap-diganti">
                <CheckCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                <span>
                  <span className="font-medium">({huruf}) Cap</span> diganti pengecualian yang
                  disetujui {pengecualian?.diputuskan_nama ?? "supervisor"}
                </span>
              </li>
            );
          }
          return (
            <li key={key} className="flex items-start gap-2">
              <Checkbox
                id={id}
                className="mt-0.5"
                checked={cek[key]}
                disabled={sibuk}
                onCheckedChange={(v) =>
                  setCek((c) => ({ ...c, [key as ChecklistKey]: v === true }))
                }
              />
              <Label htmlFor={id} className="cursor-pointer text-sm font-normal leading-snug">
                ({huruf}) {label}
              </Label>
            </li>
          );
        })}
      </ul>
      {pod.cap_tidak_tersedia && !diganti && (
        <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
          Sopir melaporkan cap tidak tersedia. Tombol Terima POD baru aktif setelah pengecualian cap
          disetujui supervisor.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={terima} disabled={!aktif || sibuk}>
          {sibuk ? <Loader2 className="animate-spin" /> : <CheckCheck />}
          Terima POD
        </Button>
        <TolakDialog
          shipmentId={shipmentId}
          podId={pod.id}
          versi={pod.versi}
          pengecualianTerbuka={pengecualian?.status === "diajukan"}
        />
      </div>
      {galat && (
        <p role="alert" className="text-sm text-destructive">
          {galat}
        </p>
      )}
    </section>
  );
}
