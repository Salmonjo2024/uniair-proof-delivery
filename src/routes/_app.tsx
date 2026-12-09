import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { LogOut } from "lucide-react";
import { BrandMark } from "@/components/app/brand-mark";
import { HeroBand } from "@/components/app/hero-band";
import { BannerSimulasi } from "@/components/pengaturan/banner-simulasi";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { modeEfektif, pengaturanQuery } from "@/lib/pesan";
import { hasAnyRole, meQuery, ROLE_LABEL, type AppRole } from "@/lib/session";
import { jumlahTugasSaya, tugasQuery } from "@/lib/tugas";
import { cn } from "@/lib/utils";

// Area staf. Hak akses data ditegakkan oleh RLS dan fungsi database; peran di sini hanya
// mengatur menu dan tombol yang ditampilkan.
export const Route = createFileRoute("/_app")({
  ssr: false,
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.fetchQuery(meQuery());
    if (!me) throw redirect({ to: "/masuk", search: { next: location.href } });
  },
  component: AppLayout,
});

const NAV: {
  to: "/resi" | "/trucking" | "/tugas" | "/vendor" | "/pengguna" | "/kotak-keluar" | "/pengaturan";
  label: string;
  roles?: AppRole[];
}[] = [
  { to: "/resi", label: "Data Resi" },
  {
    to: "/trucking",
    label: "Trucking & POD",
    roles: ["admin", "supervisor_cs", "cs", "admin_trucking", "vendor_koordinator"],
  },
  { to: "/tugas", label: "Tugas" },
  { to: "/vendor", label: "Vendor", roles: ["admin"] },
  { to: "/pengguna", label: "Pengguna", roles: ["admin"] },
  { to: "/kotak-keluar", label: "Kotak keluar", roles: ["admin"] },
  { to: "/pengaturan", label: "Pengaturan", roles: ["admin", "supervisor_cs"] },
];

function AppLayout() {
  const { data: me } = useQuery(meQuery());
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const punyaPeran = !!me && me.roles.length > 0;
  // Pengaturan hanya terbaca staf internal (RLS); koordinator vendor tidak mendapat baris.
  const pengaturan = useQuery({ ...pengaturanQuery(), enabled: punyaPeran });
  const tugas = useQuery({ ...tugasQuery("terbuka"), enabled: punyaPeran });

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        queryClient.clear();
        navigate({ to: "/masuk", search: { next: undefined } });
      }
    });
    return () => data.subscription.unsubscribe();
  }, [navigate, queryClient]);

  if (!me) return null;

  const nav = NAV.filter((n) => !n.roles || hasAnyRole(me, n.roles));
  const roleText = me.roles.map((r) => ROLE_LABEL[r]).join(", ") || "Tanpa peran";
  // Tanpa baris pengaturan (bukan staf internal) mode tidak diketahui, jadi pita tidak ditampilkan.
  const simulasi =
    !!pengaturan.data &&
    Object.keys(pengaturan.data).length > 0 &&
    modeEfektif(pengaturan.data) === "simulasi";
  const jumlahTugas = tugas.data ? jumlahTugasSaya(tugas.data.rows, me) : 0;
  // Menu panjang (admin, supervisor) baru muat sebaris di layar lebar; di bawahnya menu pindah ke
  // baris kedua supaya tidak bertabrakan dengan nama pengguna.
  const lebar = nav.length > 3;

  return (
    <div className="bg-app relative flex min-h-screen flex-col">
      <HeroBand
        className={cn(
          lebar ? "h-64 xl:h-48" : "h-64 md:h-48",
          // Pita simulasi menambah ~32px di bawah menu; pita navy ikut memanjang agar judul tetap di atas navy.
          simulasi && (lebar ? "h-72 xl:h-56" : "h-72 md:h-56"),
        )}
        sceneClassName={cn(
          "hidden xl:block right-[calc(50%-330px)] h-[106px] w-[400px]",
          simulasi ? "top-[88px]" : "top-14",
        )}
      />
      <header className="glass-nav sticky top-0 z-40 text-navy-foreground">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4">
          <BrandMark />
          <nav
            className={cn("hidden gap-1", lebar ? "xl:flex" : "md:flex")}
            aria-label="Menu utama"
          >
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} label={n.label} badge={badgeOf(n.to, jumlahTugas)} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-right leading-tight sm:block">
              <span className="block font-medium">{me.nama || me.email}</span>
              <span className="block text-xs text-navy-foreground/70">{roleText}</span>
            </span>
            <span
              aria-hidden
              className="grid size-8 place-items-center rounded-full border border-white/20 bg-white/10 text-xs font-semibold sm:hidden"
            >
              {initials(me.nama || me.email)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-9 text-navy-foreground hover:bg-white/10 hover:text-navy-foreground"
              onClick={() => supabase.auth.signOut()}
              aria-label="Keluar"
            >
              <LogOut />
              <span className="hidden sm:inline">Keluar</span>
            </Button>
          </div>
        </div>
        {nav.length > 1 && (
          <nav
            className={cn(
              "mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 pb-2",
              lebar ? "xl:hidden" : "md:hidden",
            )}
            aria-label="Menu utama"
          >
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} label={n.label} badge={badgeOf(n.to, jumlahTugas)} />
            ))}
          </nav>
        )}
        {simulasi && <BannerSimulasi />}
      </header>
      <main className="relative mx-auto w-full max-w-7xl flex-1 px-4 py-6 md:py-8">
        {me.roles.length === 0 ? (
          <div className="glass rounded-2xl p-6">
            <h1 className="text-lg font-semibold">Akun belum punya peran</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Hubungi admin agar akun Anda diberi peran.
            </p>
          </div>
        ) : (
          <Outlet />
        )}
      </main>
      <Toaster richColors position="top-right" />
    </div>
  );
}

function badgeOf(to: (typeof NAV)[number]["to"], jumlahTugas: number) {
  return to === "/tugas" && jumlahTugas > 0 ? jumlahTugas : undefined;
}

function NavLink({
  to,
  label,
  badge,
}: {
  to: (typeof NAV)[number]["to"];
  label: string;
  /** Jumlah tugas terbuka untuk saya; dibacakan sebagai bagian nama tautan. */
  badge?: number | undefined;
}) {
  return (
    <Link
      to={to}
      className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm text-navy-foreground/75 transition-colors not-data-[status=active]:hover:bg-white/10 not-data-[status=active]:hover:text-navy-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 data-[status=active]:bg-white data-[status=active]:font-medium data-[status=active]:text-navy"
    >
      {label}
      {badge !== undefined && (
        <span
          data-badge-tugas
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-300 px-1.5 text-xs font-semibold tabular-nums text-amber-950"
        >
          <span className="sr-only">, </span>
          {badge > 99 ? "99+" : badge}
          <span className="sr-only"> terbuka</span>
        </span>
      )}
    </Link>
  );
}

function initials(name: string) {
  return name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
