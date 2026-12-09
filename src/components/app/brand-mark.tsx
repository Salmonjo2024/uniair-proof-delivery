import { PackageCheck } from "lucide-react";

/** Logo teks Uniair POD untuk latar gelap (header dan halaman masuk). */
export function BrandMark() {
  return (
    <span className="flex items-center gap-2.5">
      <span
        aria-hidden
        className="grid size-8 place-items-center rounded-lg border border-white/25 bg-white/15 shadow-[inset_0_1px_0_oklch(1_0_0/0.3)]"
      >
        <PackageCheck className="size-4.5" />
      </span>
      <span className="font-semibold tracking-tight">Uniair POD</span>
    </span>
  );
}
