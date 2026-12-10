import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { pilihanCsQuery, type FilterLaporan } from "@/lib/laporan";
import { vendorsQuery } from "@/lib/shipments";
import { cn } from "@/lib/utils";

/** Saringan periode (tanggal arrival WIB), CS, dan vendor. CS/vendor hanya untuk peran yang berhak. */
export function FilterLaporanBar({
  nilai,
  onUbah,
  saringCs,
  saringVendor,
  galat,
}: {
  nilai: FilterLaporan;
  onUbah: (f: FilterLaporan) => void;
  saringCs: boolean;
  saringVendor: boolean;
  galat: string | null;
}) {
  const cs = useQuery({ ...pilihanCsQuery(), enabled: saringCs });
  const vendors = useQuery({ ...vendorsQuery(), enabled: saringVendor });
  const kolom = 2 + (saringCs ? 1 : 0) + (saringVendor ? 1 : 0);

  return (
    <section aria-label="Saringan laporan" className="glass rounded-2xl p-4">
      <div
        className={cn(
          "grid gap-3 sm:grid-cols-2",
          kolom === 3 && "lg:grid-cols-3",
          kolom === 4 && "lg:grid-cols-4",
        )}
      >
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="laporan-dari">Arrival dari (WIB)</Label>
          <Input
            id="laporan-dari"
            type="date"
            value={nilai.dari}
            max={nilai.sampai || undefined}
            onChange={(e) => onUbah({ ...nilai, dari: e.target.value })}
            aria-invalid={!!galat}
            className="bg-white/90"
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="laporan-sampai">Sampai (WIB)</Label>
          <Input
            id="laporan-sampai"
            type="date"
            value={nilai.sampai}
            min={nilai.dari || undefined}
            onChange={(e) => onUbah({ ...nilai, sampai: e.target.value })}
            aria-invalid={!!galat}
            className="bg-white/90"
          />
        </div>
        {saringCs && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="laporan-cs">CS</Label>
            <NativeSelect
              id="laporan-cs"
              value={nilai.csId ?? ""}
              onChange={(e) => onUbah({ ...nilai, csId: e.target.value || null })}
              className="bg-white/90"
            >
              <option value="">Semua CS</option>
              {(cs.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nama}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        {saringVendor && (
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="laporan-vendor">Vendor</Label>
            <NativeSelect
              id="laporan-vendor"
              value={nilai.vendorId ?? ""}
              onChange={(e) => onUbah({ ...nilai, vendorId: e.target.value || null })}
              className="bg-white/90"
            >
              <option value="">Semua vendor</option>
              {(vendors.data ?? []).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nama}
                  {v.aktif ? "" : " (nonaktif)"}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>
      {galat && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {galat}
        </p>
      )}
    </section>
  );
}
