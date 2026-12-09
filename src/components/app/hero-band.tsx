import { cn } from "@/lib/utils";

/**
 * Foto truk kargo bernada navy di belakang bagian atas halaman. Dekoratif: tidak dibaca
 * pembaca layar, dan kartu di atasnya tetap putih buram sehingga kontras teks tidak berubah.
 * Foto berlisensi CC BY 4.0; kreditnya wajib tampil lewat <FotoKredit />.
 */
export function HeroBand({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-0 top-0 overflow-hidden bg-navy",
        className,
      )}
    >
      <img
        src="/bg/truk-kargo.jpg"
        alt=""
        width={1600}
        height={1066}
        decoding="async"
        className="size-full object-cover object-[50%_23%] opacity-35 mix-blend-luminosity grayscale"
      />
      {/* Lapisan navy agar teks putih di atas foto selalu terbaca (kontras >= 4.5:1). */}
      <div className="absolute inset-0 bg-navy/55" />
    </div>
  );
}

export const FOTO_KREDIT = {
  judul: "FAW Trucks in Indonesia",
  pembuat: "Sulthan Naufal",
  lisensi: "CC BY 4.0",
  lisensiUrl: "https://creativecommons.org/licenses/by/4.0/",
  sumber: "https://commons.wikimedia.org/w/index.php?curid=179138743",
} as const;

/** Kredit foto latar, wajib menurut lisensi CC BY 4.0. */
export function FotoKredit({ className }: { className?: string }) {
  const k = FOTO_KREDIT;
  return (
    <p className={cn("text-[11px] text-muted-foreground", className)}>
      Foto latar:{" "}
      <a
        href={k.sumber}
        target="_blank"
        rel="noreferrer"
        className="underline-offset-2 hover:underline"
      >
        “{k.judul}”
      </a>{" "}
      oleh {k.pembuat},{" "}
      <a
        href={k.lisensiUrl}
        target="_blank"
        rel="noreferrer"
        className="underline-offset-2 hover:underline"
      >
        {k.lisensi}
      </a>
      , via Wikimedia Commons
    </p>
  );
}
