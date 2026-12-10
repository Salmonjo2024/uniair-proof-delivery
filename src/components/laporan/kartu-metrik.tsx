import type { ReactNode } from "react";
import { BELUM_ADA_DATA } from "@/lib/laporan";
import { cn } from "@/lib/utils";

/**
 * Kartu satu angka laporan. Persentase selalu disertai pembaginya ("12 dari 15"); bila pembagi
 * nol, nilainya "belum ada data" dengan huruf lebih kecil dan abu-abu.
 */
export function KartuMetrik({
  id,
  judul,
  nilai,
  detail,
  keterangan,
}: {
  id: string;
  judul: string;
  nilai: string;
  detail: string;
  keterangan?: ReactNode;
}) {
  const kosong = nilai === BELUM_ADA_DATA;
  return (
    <section
      data-metrik={id}
      aria-labelledby={`metrik-${id}`}
      className="glass flex min-w-0 flex-col rounded-2xl p-4"
    >
      <h2 id={`metrik-${id}`} className="text-sm leading-snug text-muted-foreground">
        {judul}
      </h2>
      <p
        data-nilai
        className={cn(
          "mt-1 font-semibold tabular-nums",
          kosong ? "text-base text-muted-foreground" : "text-3xl text-navy",
        )}
      >
        {nilai}
      </p>
      <p data-detail className="text-sm tabular-nums text-foreground/80">
        {detail}
      </p>
      {keterangan && <p className="mt-2 text-xs text-muted-foreground">{keterangan}</p>}
    </section>
  );
}

/** Daftar angka berlabel (penolakan per alasan, pengecualian cap). */
export function DaftarAngka({
  id,
  judul,
  baris,
  total,
}: {
  id: string;
  judul: string;
  baris: { label: string; nilai: number }[];
  total?: { label: string; nilai: number };
}) {
  return (
    <section
      data-metrik={id}
      aria-labelledby={`metrik-${id}`}
      className="glass min-w-0 rounded-2xl p-4"
    >
      <h2 id={`metrik-${id}`} className="text-sm text-muted-foreground">
        {judul}
      </h2>
      <dl className="mt-2 divide-y divide-border/60 text-sm">
        {baris.map((b) => (
          <div key={b.label} className="flex items-center justify-between gap-3 py-1.5">
            <dt className="min-w-0">{b.label}</dt>
            <dd
              className={cn(
                "tabular-nums font-medium",
                b.nilai === 0 && "font-normal text-muted-foreground",
              )}
            >
              {b.nilai}
            </dd>
          </div>
        ))}
        {total && (
          <div className="flex items-center justify-between gap-3 pt-2 font-semibold">
            <dt>{total.label}</dt>
            <dd className="tabular-nums">{total.nilai}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
