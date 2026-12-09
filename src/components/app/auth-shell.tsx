import { useState, type ComponentProps, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { BrandMark } from "@/components/app/brand-mark";
import { Input } from "@/components/ui/input";

/** Kerangka halaman masuk dan atur sandi: latar gradien navy dengan kartu kaca di tengah. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="bg-app-vivid flex min-h-screen flex-col text-navy-foreground">
      <header className="mx-auto w-full max-w-7xl px-6 py-5">
        <BrandMark />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 pb-16">{children}</main>
      <footer className="pb-6 text-center text-xs text-navy-foreground/70">
        Uniair · Proof of Delivery
      </footer>
    </div>
  );
}

export const AUTH_CARD =
  "glass-strong w-full max-w-sm space-y-5 rounded-2xl p-7 text-foreground [&_input]:bg-white";

/** Input kata sandi dengan tombol tampilkan/sembunyikan. */
export function PasswordInput(props: Omit<ComponentProps<"input">, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={shown ? "text" : "password"} className="h-10 pr-11" />
      <button
        type="button"
        aria-label={shown ? "Sembunyikan sandi" : "Tampilkan sandi"}
        aria-pressed={shown}
        onClick={() => setShown((v) => !v)}
        className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
