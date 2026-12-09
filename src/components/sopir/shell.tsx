import type { ReactNode } from "react";
import { WifiOff } from "lucide-react";
import { BrandMark } from "@/components/app/brand-mark";
import { FotoKredit, HeroBand } from "@/components/app/hero-band";

/** Kerangka halaman sopir: mobile-first (360-430 px), teks minimal 14 px, tombol minimal 48 px. */
export function SopirShell({ children, online }: { children: ReactNode; online: boolean }) {
  return (
    <div className="bg-app relative flex min-h-dvh flex-col text-[15px]">
      <HeroBand className="h-44" />
      <header className="glass-nav sticky top-0 z-30 text-navy-foreground">
        <div className="mx-auto flex h-14 max-w-md items-center justify-between px-4">
          <BrandMark />
          <span className="text-sm text-navy-foreground/80">Unggah POD</span>
        </div>
        {!online && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 bg-warning px-4 py-1.5 text-sm font-medium text-white"
          >
            <WifiOff aria-hidden className="size-4" />
            Tidak ada sinyal. Data tetap tersimpan di HP.
          </div>
        )}
      </header>
      <main className="relative mx-auto w-full max-w-md flex-1 space-y-4 px-4 py-5">
        {children}
      </main>
      <footer className="relative mx-auto w-full max-w-md px-4 pb-5">
        <FotoKredit />
      </footer>
    </div>
  );
}

export function Kartu({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`glass rounded-2xl p-4 ${className}`}>{children}</section>;
}
