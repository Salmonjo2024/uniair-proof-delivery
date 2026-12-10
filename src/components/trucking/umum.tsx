import type { ReactNode } from "react";
import { StatusBadge } from "@/components/app/status-badge";
import { PHOTO_STATUS_LABEL, PHOTO_STATUS_TONE } from "@/lib/shipments";
import {
  labelKertasAsli,
  labelPengecualianAntrean,
  labelSopir,
  type AntreanRow,
} from "@/lib/trucking";

/**
 * Nama sopir dan asalnya ("Uniair" atau nama vendor), atau "Belum ada sopir".
 * `tumpuk`: nama di atas, asal di bawah (tabel). `sebaris`: "Nama (Asal)" (kartu dan panel).
 */
export function InfoSopir({
  row,
  tata = "sebaris",
}: {
  row: Pick<AntreanRow, "sopir_nama" | "sopir_vendor" | "vendor_nama">;
  tata?: "tumpuk" | "sebaris";
}) {
  const sopir = labelSopir(row);
  if (!sopir.nama) return <span className="text-muted-foreground">Belum ada sopir</span>;
  return tata === "tumpuk" ? (
    <>
      <div>{sopir.nama}</div>
      <div className="text-xs text-muted-foreground">{sopir.asal}</div>
    </>
  ) : (
    <>
      {sopir.nama} <span className="text-muted-foreground">({sopir.asal})</span>
    </>
  );
}

/** Status foto, kertas asli, label "Siap kirim tagihan" atau "Lewat batas", dan status pengecualian cap. */
export function BarisStatusResi({ row }: { row: AntreanRow }) {
  const asli = labelKertasAsli(row);
  const kecuali = labelPengecualianAntrean(row);
  return (
    <div className="flex flex-wrap gap-1.5">
      <StatusBadge tone={PHOTO_STATUS_TONE[row.photo_status]}>
        Foto: {PHOTO_STATUS_LABEL[row.photo_status]}
      </StatusBadge>
      <StatusBadge tone={asli.tone}>{asli.label}</StatusBadge>
      {asli.tambahan && <StatusBadge tone={asli.tambahan.tone}>{asli.tambahan.label}</StatusBadge>}
      {kecuali && <StatusBadge tone={kecuali.tone}>{kecuali.label}</StatusBadge>}
    </div>
  );
}

export function Judul({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}
