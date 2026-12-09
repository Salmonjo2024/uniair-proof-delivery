import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Tabel baris-kartu: tiap baris kartu putih di atas sumur abu, tanpa garis antarbaris.
 * Pakai <th className={rowTh}>, <tr className={rowTr}> dan <td className={rowTd}>.
 */
export function RowTable({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto rounded-2xl bg-black/[0.035] px-2 pb-1 pt-3", className)}>
      <table className="w-full border-separate border-spacing-y-1.5 text-sm">{children}</table>
    </div>
  );
}

export const rowTh = "px-3 pb-1 text-left text-xs font-normal text-muted-foreground first:pl-4";
export const rowTr = "[&>td]:transition-colors hover:[&>td]:bg-white/70";
export const rowTd =
  "bg-card px-3 py-3 align-middle first:rounded-l-xl first:pl-4 last:rounded-r-xl";
