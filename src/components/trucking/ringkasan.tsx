import { cn } from "@/lib/utils";
import { KARTU_RINGKASAN, type FilterKey } from "@/lib/trucking";
import type { StatusTone } from "@/components/app/status-badge";

const ANGKA: Record<StatusTone, string> = {
  neutral: "text-foreground",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
};

/** Kartu angka di atas antrean. Klik kartu menyaring antrean; klik lagi melepas saringan. */
export function Ringkasan({
  jumlah,
  aktif,
  onPilih,
  sembunyikan = [],
}: {
  jumlah: Record<FilterKey, number>;
  aktif: FilterKey;
  onPilih: (key: FilterKey) => void;
  /** Kartu yang tidak bisa dihitung untuk peran ini (mis. vendor tanpa data penerimaan). */
  sembunyikan?: FilterKey[];
}) {
  const kartu = KARTU_RINGKASAN.filter((k) => !sembunyikan.includes(k.key));
  return (
    <div
      role="group"
      aria-label="Ringkasan antrean"
      className={cn(
        "grid grid-cols-2 gap-3 md:grid-cols-3",
        kartu.length >= 6
          ? "xl:grid-cols-6"
          : kartu.length === 5
            ? "xl:grid-cols-5"
            : "xl:grid-cols-4",
      )}
    >
      {kartu.map((k) => (
        <button
          key={k.key}
          type="button"
          data-ringkasan={k.key}
          aria-pressed={aktif === k.key}
          onClick={() => onPilih(aktif === k.key ? "semua" : k.key)}
          className="glass rounded-xl p-3 text-left transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-navy aria-pressed:ring-2 aria-pressed:ring-navy/60 md:p-4"
        >
          <span
            className={cn(
              "block text-2xl font-semibold tabular-nums md:text-3xl",
              jumlah[k.key] > 0 ? ANGKA[k.tone] : "text-muted-foreground",
            )}
          >
            {jumlah[k.key]}
          </span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground md:text-sm">
            {k.label}
          </span>
        </button>
      ))}
    </div>
  );
}
