import { FlaskConical } from "lucide-react";

export const TEKS_SIMULASI = "Mode simulasi: pesan tidak dikirim ke sopir sungguhan.";

/**
 * Pita kuning di bawah menu staf selama mode pesan efektif = simulasi. Teks gelap di atas kuning
 * (kontras tinggi) supaya tetap terbaca di atas pita navy dan tidak menutupi menu.
 */
export function BannerSimulasi() {
  return (
    <div
      role="status"
      data-banner="simulasi"
      className="border-t border-amber-200/60 bg-amber-300 text-amber-950"
    >
      <p className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-1.5 text-xs font-medium sm:text-sm">
        <FlaskConical aria-hidden className="size-4 flex-none" />
        <span>{TEKS_SIMULASI}</span>
      </p>
    </div>
  );
}
