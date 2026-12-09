import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Loader2, MapPinCheck, PackageSearch, Search } from "lucide-react";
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
import { PageHeader } from "@/components/app/page-header";
import { StatusBadge } from "@/components/app/status-badge";
import { AddShipmentDialog } from "@/components/resi/add-dialog";
import { ImportDialog } from "@/components/resi/import-dialog";
import { TautanDialog } from "@/components/resi/tautan-dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage, formatWib, hasAnyRole, meQuery } from "@/lib/session";
import {
  ORIGINAL_STATUS_LABEL,
  ORIGINAL_STATUS_TONE,
  PHOTO_STATUS_LABEL,
  PHOTO_STATUS_TONE,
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

type Filter = "semua" | "belum_tiba" | "belum_unggah" | "menunggu" | "ditolak";

const FILTERS: { key: Filter; label: string; test: (s: ShipmentRow) => boolean }[] = [
  { key: "semua", label: "Semua", test: () => true },
  { key: "belum_tiba", label: "Belum tiba", test: (s) => !s.arrival_at },
  {
    key: "belum_unggah",
    label: "Belum diunggah",
    test: (s) => !!s.arrival_at && s.photo_status === "BELUM_DIUNGGAH",
  },
  {
    key: "menunggu",
    label: "Menunggu verifikasi",
    test: (s) => s.photo_status === "MENUNGGU_VERIFIKASI",
  },
  { key: "ditolak", label: "Ditolak", test: (s) => s.photo_status === "DITOLAK" },
];

function ResiPage() {
  const { data: me } = useQuery(meQuery());
  const shipments = useQuery(shipmentsQuery());
  const isMobile = useIsMobile();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("semua");
  const canManage = hasAnyRole(me, ["admin", "admin_trucking"]);
  const canLink = hasAnyRole(me, ["admin", "admin_trucking", "supervisor_cs", "cs"]);
  const isAdmin = hasAnyRole(me, ["admin"]);
  const aksi = { canManage, canLink, isAdmin };

  const all = useMemo(() => shipments.data ?? [], [shipments.data]);
  const counts = useMemo(
    () =>
      Object.fromEntries(FILTERS.map((f) => [f.key, all.filter(f.test).length])) as Record<
        Filter,
        number
      >,
    [all],
  );
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const test = FILTERS.find((f) => f.key === filter)!.test;
    return all.filter(
      (s) =>
        test(s) &&
        (!needle ||
          [s.no_resi, s.no_ti, s.no_job, s.customer, s.driver?.nama, s.vendor?.nama]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(needle))),
    );
  }, [all, q, filter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Resi"
        description={shipments.data ? `${all.length} resi yang dapat Anda lihat` : "Memuat…"}
        actions={
          canManage && (
            <>
              <AddShipmentDialog />
              <ImportDialog />
            </>
          )
        }
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Cari resi"
            placeholder="Cari no resi, job, customer, sopir…"
            className="glass h-10 pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label="Saring status"
          className="glass flex gap-1 overflow-x-auto rounded-xl p-1"
        >
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-white/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-navy aria-pressed:text-navy-foreground aria-pressed:shadow-sm"
            >
              {f.label}
              <span className="rounded-full bg-black/5 px-1.5 text-xs tabular-nums [[aria-pressed=true]_&]:bg-white/20">
                {counts[f.key]}
              </span>
            </button>
          ))}
        </div>
      </div>

      {shipments.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(shipments.error)}
        </p>
      )}

      {shipments.isLoading ? (
        <div className="glass grid place-items-center rounded-xl py-16 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : rows.length === 0 ? (
        <div className="glass rounded-xl px-6 py-14 text-center">
          <PackageSearch aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
          <p className="mt-3 text-sm text-muted-foreground">
            {q || filter !== "semua" ? "Tidak ada resi yang cocok." : "Belum ada resi."}
          </p>
        </div>
      ) : isMobile ? (
        <ul className="glass divide-y divide-border/70 overflow-hidden rounded-xl">
          {rows.map((s) => (
            <ShipmentItem key={s.id} s={s} aksi={aksi} />
          ))}
        </ul>
      ) : (
        <div className="glass overflow-hidden rounded-xl">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>No resi</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Koli</TableHead>
                  <TableHead>Sopir</TableHead>
                  <TableHead>CS</TableHead>
                  <TableHead>Tiba</TableHead>
                  <TableHead>Status</TableHead>
                  {canLink && (
                    <TableHead>
                      <span className="sr-only">Aksi</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((s) => (
                  <TableRow key={s.id} data-resi={s.no_resi} className="hover:bg-white/60">
                    <TableCell className="whitespace-nowrap">
                      <ResiCode s={s} />
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {s.no_ti ?? "—"} · {s.no_job ?? "—"}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-48 max-w-64">
                      <div className="truncate font-medium" title={s.customer}>
                        {s.customer}
                      </div>
                      <div className="truncate text-xs text-muted-foreground" title={s.alamat}>
                        {s.alamat}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s.jumlah_koli}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      <DriverText s={s} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {s.cs?.nama || s.cs?.email || (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm tabular-nums">
                      <ArrivalCell s={s} canManage={canManage} />
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadges s={s} />
                      </div>
                    </TableCell>
                    {canLink && (
                      <TableCell className="text-right">
                        {s.photo_status !== "DITERIMA" && (
                          <TautanDialog shipment={s} isAdmin={isAdmin} />
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}

function ResiCode({ s }: { s: ShipmentRow }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono text-xs font-semibold text-navy">{s.no_resi}</span>
      {s.is_sample && (
        <span className="rounded-full border border-border bg-muted/80 px-1.5 text-[11px] text-muted-foreground">
          contoh
        </span>
      )}
    </span>
  );
}

function DriverText({ s }: { s: ShipmentRow }) {
  if (!s.driver) return <span className="text-muted-foreground">Belum ada sopir</span>;
  return (
    <>
      <div>{s.driver.nama}</div>
      <div className="text-xs text-muted-foreground">{s.vendor?.nama ?? "Uniair"}</div>
    </>
  );
}

function StatusBadges({ s }: { s: ShipmentRow }) {
  return (
    <>
      <StatusBadge tone={PHOTO_STATUS_TONE[s.photo_status]}>
        Foto: {PHOTO_STATUS_LABEL[s.photo_status]}
      </StatusBadge>
      <StatusBadge tone={ORIGINAL_STATUS_TONE[s.original_status]}>
        {ORIGINAL_STATUS_LABEL[s.original_status]}
      </StatusBadge>
    </>
  );
}

/** Waktu tiba; bila belum tiba, admin langsung bisa menandainya dari sel ini. */
function ArrivalCell({ s, canManage }: { s: ShipmentRow; canManage: boolean }) {
  if (s.arrival_at) return <>{formatWib(s.arrival_at)}</>;
  if (canManage) return <MarkArrivedButton shipment={s} />;
  return <span className="text-muted-foreground">Belum tiba</span>;
}

type Aksi = { canManage: boolean; canLink: boolean; isAdmin: boolean };

/** Baris resi di HP: identitas dan status di atas, rincian sebagai teks abu, aksi di bawah. */
function ShipmentItem({ s, aksi }: { s: ShipmentRow; aksi: Aksi }) {
  const showLink = aksi.canLink && s.photo_status !== "DITERIMA";
  const showArrive = aksi.canManage && !s.arrival_at;
  return (
    <li data-resi={s.no_resi} className="space-y-2 px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <ResiCode s={s} />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {s.jumlah_koli} koli
        </span>
      </div>
      <div className="min-w-0">
        <div className="truncate font-medium">{s.customer}</div>
        <div className="truncate text-sm text-muted-foreground">{s.alamat}</div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <StatusBadges s={s} />
      </div>
      <dl className="space-y-0.5 text-xs text-muted-foreground">
        <div>
          <dt className="sr-only">Sopir</dt>
          <dd>
            {s.driver ? `${s.driver.nama} · ${s.vendor?.nama ?? "Uniair"}` : "Belum ada sopir"}
          </dd>
        </div>
        <div>
          <dt className="sr-only">Tiba dan CS</dt>
          <dd className="tabular-nums">
            {s.arrival_at ? `Tiba ${formatWib(s.arrival_at)}` : "Belum tiba"} · CS:{" "}
            {s.cs?.nama || s.cs?.email || "—"}
          </dd>
        </div>
        <div>
          <dt className="sr-only">TI / Job</dt>
          <dd className="font-mono">
            {s.no_ti ?? "—"} · {s.no_job ?? "—"}
          </dd>
        </div>
      </dl>
      {(showLink || showArrive) && (
        <div className="flex gap-2 pt-1">
          {showLink && (
            <TautanDialog shipment={s} isAdmin={aksi.isAdmin} triggerClassName="h-11 flex-1" />
          )}
          {showArrive && <MarkArrivedButton shipment={s} className="h-11 flex-1" />}
        </div>
      )}
    </li>
  );
}

function MarkArrivedButton({ shipment, className }: { shipment: ShipmentRow; className?: string }) {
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
