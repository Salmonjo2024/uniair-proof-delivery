import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/client";
import { hasAnyRole, meQuery, ROLE_LABEL, type AppRole } from "@/lib/session";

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

const NAV: { to: "/resi" | "/vendor" | "/pengguna"; label: string; roles?: AppRole[] }[] = [
  { to: "/resi", label: "Data Resi" },
  { to: "/vendor", label: "Vendor", roles: ["admin"] },
  { to: "/pengguna", label: "Pengguna", roles: ["admin"] },
];

function AppLayout() {
  const { data: me } = useQuery(meQuery());
  const queryClient = useQueryClient();
  const navigate = useNavigate();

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

  return (
    <div className="flex min-h-screen flex-col bg-muted/30">
      <header className="bg-navy text-navy-foreground">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="text-lg font-semibold">Uniair POD</span>
          <nav className="flex gap-1" aria-label="Menu utama">
            {NAV.filter((n) => !n.roles || hasAnyRole(me, n.roles)).map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="rounded-md px-3 py-1.5 text-sm text-navy-foreground/80 hover:bg-white/10 hover:text-navy-foreground"
                activeProps={{ className: "bg-white/15 text-navy-foreground" }}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-right sm:block">
              <span className="block font-medium">{me.nama || me.email}</span>
              <span className="block text-xs text-navy-foreground/70">
                {me.roles.map((r) => ROLE_LABEL[r]).join(", ") || "Tanpa peran"}
              </span>
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="text-navy-foreground hover:bg-white/10 hover:text-navy-foreground"
              onClick={() => supabase.auth.signOut()}
            >
              <LogOut />
              Keluar
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {me.roles.length === 0 ? (
          <div className="rounded-lg border bg-background p-6">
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
