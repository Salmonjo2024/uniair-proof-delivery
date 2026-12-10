import { Inbox } from "lucide-react";
import { RowTable, rowTd, rowTh, rowTr } from "@/components/app/row-table";
import { useMediaQuery } from "@/hooks/use-media-query";
import { namaCs, type AntreanCs } from "@/lib/laporan";
import { cn } from "@/lib/utils";

const KOLOM = [
  { key: "menunggu_verifikasi", label: "Menunggu verifikasi" },
  { key: "ditolak", label: "Ditolak, menunggu unggah ulang" },
  { key: "belum_diunggah", label: "Belum diunggah" },
] as const;

const total = (a: AntreanCs) => a.menunggu_verifikasi + a.ditolak + a.belum_diunggah;

/**
 * Antrean terbuka per CS saat ini (tidak terikat periode, tetap mengikuti saringan CS dan vendor).
 * Tabel di layar lebar, kartu di HP.
 */
export function AntreanPerCs({ rows, tersembunyi }: { rows: AntreanCs[]; tersembunyi: boolean }) {
  const tabel = useMediaQuery("(min-width: 768px)");

  return (
    <section aria-labelledby="judul-antrean-cs" className="space-y-3">
      <div>
        <h2 id="judul-antrean-cs" className="text-base font-semibold">
          Antrean saat ini (tidak terikat periode)
        </h2>
        <p className="text-sm text-muted-foreground">
          Semua resi terbuka per CS sekarang, termasuk yang tiba sebelum periode: menunggu
          verifikasi, ditolak menunggu unggah ulang, dan belum diunggah (sudah tiba atau punya
          tautan aktif).
          {tersembunyi && " Nama CS tidak ditampilkan untuk koordinator vendor."}
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="glass rounded-2xl px-6 py-10 text-center">
          <Inbox aria-hidden className="mx-auto size-7 text-muted-foreground/70" />
          <p className="mt-2 text-sm text-muted-foreground">
            Tidak ada antrean terbuka pada periode ini.
          </p>
        </div>
      ) : tabel ? (
        <RowTable>
          <thead>
            <tr>
              <th className={rowTh}>CS</th>
              {KOLOM.map((k) => (
                <th key={k.key} className={cn(rowTh, "text-right")}>
                  {k.label}
                </th>
              ))}
              <th className={cn(rowTh, "text-right")}>Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.cs_id ?? "-"} className={rowTr} data-antrean-cs={a.cs_id ?? ""}>
                <td className={cn(rowTd, "font-medium")}>{namaCs(a, tersembunyi)}</td>
                {KOLOM.map((k) => (
                  <td
                    key={k.key}
                    className={cn(
                      rowTd,
                      "text-right tabular-nums",
                      a[k.key] === 0 && "text-muted-foreground",
                    )}
                  >
                    {a[k.key]}
                  </td>
                ))}
                <td className={cn(rowTd, "text-right font-semibold tabular-nums")}>{total(a)}</td>
              </tr>
            ))}
          </tbody>
        </RowTable>
      ) : (
        <ul className="grid gap-2">
          {rows.map((a) => (
            <li
              key={a.cs_id ?? "-"}
              className="glass min-w-0 rounded-2xl p-4"
              data-antrean-cs={a.cs_id ?? ""}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 break-words font-medium">{namaCs(a, tersembunyi)}</span>
                <span className="text-sm text-muted-foreground">
                  Total <span className="font-semibold text-foreground">{total(a)}</span>
                </span>
              </div>
              <dl className="mt-2 grid gap-1 text-sm">
                {KOLOM.map((k) => (
                  <div key={k.key} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{k.label}</dt>
                    <dd className="tabular-nums">{a[k.key]}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
