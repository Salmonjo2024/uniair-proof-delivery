import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Loader2, MapPinCheck, Search } from "lucide-react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AddShipmentDialog } from "@/components/resi/add-dialog";
import { ImportDialog } from "@/components/resi/import-dialog";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage, formatWib, hasAnyRole, meQuery } from "@/lib/session";
import {
  ORIGINAL_STATUS_LABEL,
  PHOTO_STATUS_LABEL,
  shipmentsQuery,
  type ShipmentRow,
} from "@/lib/shipments";

export const Route = createFileRoute("/_app/resi")({
  head: () => ({
    meta: [
      { title: "Data Resi — Uniair POD" },
      { name: "description", content: "Daftar resi dan impor data" },
    ],
  }),
  component: ResiPage,
});

function ResiPage() {
  const { data: me } = useQuery(meQuery());
  const shipments = useQuery(shipmentsQuery());
  const [q, setQ] = useState("");
  const canManage = hasAnyRole(me, ["admin", "admin_trucking"]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return shipments.data ?? [];
    return (shipments.data ?? []).filter((s) =>
      [s.no_resi, s.no_ti, s.no_job, s.customer, s.driver?.nama, s.vendor?.nama]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(needle)),
    );
  }, [shipments.data, q]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Data Resi</h1>
          <p className="text-sm text-muted-foreground">
            {shipments.data ? `${shipments.data.length} resi yang dapat Anda lihat` : "Memuat…"}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <AddShipmentDialog />
            <ImportDialog />
          </div>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Cari resi"
          placeholder="Cari no resi, job, customer, sopir…"
          className="pl-9"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {shipments.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(shipments.error)}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>No resi</TableHead>
              <TableHead>TI / Job</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Koli</TableHead>
              <TableHead>Sopir</TableHead>
              <TableHead>CS</TableHead>
              <TableHead>Tiba</TableHead>
              <TableHead>Foto POD</TableHead>
              <TableHead>Kertas asli</TableHead>
              {canManage && <TableHead className="w-32">Aksi</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shipments.isLoading && (
              <TableRow>
                <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                  <Loader2 className="mx-auto animate-spin" aria-label="Memuat" />
                </TableCell>
              </TableRow>
            )}
            {!shipments.isLoading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={10} className="py-10 text-center text-muted-foreground">
                  {q ? "Tidak ada resi yang cocok." : "Belum ada resi."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((s) => (
              <TableRow key={s.id} data-resi={s.no_resi}>
                <TableCell className="whitespace-nowrap font-mono text-xs font-medium">
                  {s.no_resi}
                  {s.is_sample && (
                    <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground">
                      contoh
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  <div>{s.no_ti ?? "—"}</div>
                  <div className="text-muted-foreground">{s.no_job ?? "—"}</div>
                </TableCell>
                <TableCell>
                  <div className="font-medium">{s.customer}</div>
                  <div className="max-w-xs truncate text-xs text-muted-foreground" title={s.alamat}>
                    {s.alamat}
                  </div>
                </TableCell>
                <TableCell className="text-right">{s.jumlah_koli}</TableCell>
                <TableCell className="text-sm">
                  {s.driver ? (
                    <>
                      <div>{s.driver.nama}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.vendor?.nama ?? "Uniair"}
                      </div>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Belum ada sopir</span>
                  )}
                </TableCell>
                <TableCell className="text-sm">
                  {s.cs?.nama || s.cs?.email || <span className="text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-sm">
                  {s.arrival_at ? (
                    formatWib(s.arrival_at)
                  ) : (
                    <span className="text-muted-foreground">Belum tiba</span>
                  )}
                </TableCell>
                <TableCell className="text-sm">{PHOTO_STATUS_LABEL[s.photo_status]}</TableCell>
                <TableCell className="text-sm">
                  {ORIGINAL_STATUS_LABEL[s.original_status]}
                </TableCell>
                {canManage && (
                  <TableCell>{!s.arrival_at && <MarkArrivedButton shipment={s} />}</TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function MarkArrivedButton({ shipment }: { shipment: ShipmentRow }) {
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
        <Button size="sm" variant="outline" disabled={busy}>
          <MapPinCheck />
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
