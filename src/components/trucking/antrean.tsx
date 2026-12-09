import { PackageSearch } from "lucide-react";
import { StatusBadge } from "@/components/app/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PHOTO_STATUS_LABEL, PHOTO_STATUS_TONE } from "@/lib/shipments";
import { formatLama, labelKertasAsli, labelSopir, type AntreanRow } from "@/lib/trucking";
import { cn } from "@/lib/utils";

type Props = {
  rows: AntreanRow[];
  isMobile: boolean;
  dipilih: string | null;
  onBuka: (row: AntreanRow) => void;
  /** Teks saat tidak ada baris. */
  kosong: string;
};

export function Antrean({ rows, isMobile, dipilih, onBuka, kosong }: Props) {
  if (rows.length === 0) {
    return (
      <div className="glass rounded-xl px-6 py-14 text-center">
        <PackageSearch aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
        <p className="mt-3 text-sm text-muted-foreground">{kosong}</p>
      </div>
    );
  }
  return isMobile ? (
    <ul className="space-y-3">
      {rows.map((r) => (
        <KartuAntrean key={r.id} r={r} dipilih={dipilih === r.id} onBuka={onBuka} />
      ))}
    </ul>
  ) : (
    <TabelAntrean rows={rows} dipilih={dipilih} onBuka={onBuka} />
  );
}

function TabelAntrean({
  rows,
  dipilih,
  onBuka,
}: {
  rows: AntreanRow[];
  dipilih: string | null;
  onBuka: (row: AntreanRow) => void;
}) {
  return (
    <div className="glass overflow-hidden rounded-xl">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader className="bg-white/50">
            <TableRow className="hover:bg-transparent">
              <TableHead>No resi</TableHead>
              <TableHead>Job / TI</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Sopir</TableHead>
              <TableHead>Foto</TableHead>
              <TableHead className="text-right">Sejak tiba</TableHead>
              <TableHead>Kertas asli</TableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const sopir = labelSopir(r);
              const asli = labelKertasAsli(r);
              return (
                <TableRow
                  key={r.id}
                  data-resi={r.no_resi}
                  data-state={dipilih === r.id ? "selected" : undefined}
                  className="hover:bg-white/60"
                >
                  <TableCell className="whitespace-nowrap py-2 font-mono text-xs font-semibold text-navy">
                    {r.no_resi}
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-2 font-mono text-xs">
                    <div>{r.no_job ?? "—"}</div>
                    <div className="text-muted-foreground">{r.no_ti ?? "—"}</div>
                  </TableCell>
                  <TableCell className="max-w-56 py-2">
                    <div className="truncate font-medium" title={r.customer ?? undefined}>
                      {r.customer ?? "—"}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap py-2 text-sm">
                    {sopir.nama ? (
                      <>
                        <div>{sopir.nama}</div>
                        <div className="text-xs text-muted-foreground">{sopir.asal}</div>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Belum ada sopir</span>
                    )}
                  </TableCell>
                  <TableCell className="py-2">
                    <StatusBadge tone={PHOTO_STATUS_TONE[r.photo_status]}>
                      {PHOTO_STATUS_LABEL[r.photo_status]}
                    </StatusBadge>
                  </TableCell>
                  <TableCell
                    className={cn(
                      "whitespace-nowrap py-2 text-right text-sm tabular-nums",
                      r.belum_unggah_lewat_24j && "font-semibold text-destructive",
                    )}
                  >
                    {formatLama(r.jam_sejak_arrival)}
                  </TableCell>
                  <TableCell className="py-2">
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge tone={asli.tone}>{asli.label}</StatusBadge>
                      {asli.tambahan && (
                        <StatusBadge tone={asli.tambahan.tone}>{asli.tambahan.label}</StatusBadge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="py-2 text-right">
                    <TombolBuka r={r} onBuka={onBuka} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function TombolBuka({ r, onBuka }: { r: AntreanRow; onBuka: (row: AntreanRow) => void }) {
  return (
    <button
      type="button"
      onClick={() => onBuka(r)}
      aria-label={`Buka detail ${r.no_resi}`}
      className="inline-flex h-8 items-center rounded-md border border-border bg-white/70 px-3 text-sm font-medium text-navy transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      Buka
    </button>
  );
}

function KartuAntrean({
  r,
  dipilih,
  onBuka,
}: {
  r: AntreanRow;
  dipilih: boolean;
  onBuka: (row: AntreanRow) => void;
}) {
  const sopir = labelSopir(r);
  const asli = labelKertasAsli(r);
  return (
    <li
      data-resi={r.no_resi}
      className={cn("glass space-y-3 rounded-xl p-4", dipilih && "ring-2 ring-navy/60")}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="font-mono text-xs font-semibold text-navy">{r.no_resi}</span>
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums text-muted-foreground",
            r.belum_unggah_lewat_24j && "font-semibold text-destructive",
          )}
        >
          Sejak tiba: {formatLama(r.jam_sejak_arrival)}
        </span>
      </div>
      <div className="min-w-0 font-medium">{r.customer ?? "—"}</div>
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge tone={PHOTO_STATUS_TONE[r.photo_status]}>
          Foto: {PHOTO_STATUS_LABEL[r.photo_status]}
        </StatusBadge>
        <StatusBadge tone={asli.tone}>{asli.label}</StatusBadge>
        {asli.tambahan && (
          <StatusBadge tone={asli.tambahan.tone}>{asli.tambahan.label}</StatusBadge>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Sopir</dt>
          <dd>
            {sopir.nama ? (
              <>
                {sopir.nama} <span className="text-muted-foreground">({sopir.asal})</span>
              </>
            ) : (
              <span className="text-muted-foreground">Belum ada sopir</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Job / TI</dt>
          <dd className="font-mono text-xs">
            {r.no_job ?? "—"} / {r.no_ti ?? "—"}
          </dd>
        </div>
      </dl>
      <button
        type="button"
        onClick={() => onBuka(r)}
        className="h-11 w-full rounded-md border border-border bg-white/70 text-sm font-medium text-navy transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Buka detail
      </button>
    </li>
  );
}
