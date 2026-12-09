import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type AppRole = Database["public"]["Enums"]["app_role"];

export const ROLE_LABEL: Record<AppRole, string> = {
  admin: "Admin",
  supervisor_cs: "Supervisor CS",
  cs: "CS",
  admin_trucking: "Admin Trucking",
  vendor_koordinator: "Koordinator Vendor",
};

export const ALL_ROLES = Object.keys(ROLE_LABEL) as AppRole[];

export type Me = {
  userId: string;
  email: string;
  nama: string;
  vendorId: string | null;
  roles: AppRole[];
};

/** Pengguna yang sedang masuk beserta perannya, atau null bila belum masuk. */
export const meQuery = () =>
  queryOptions({
    queryKey: ["me"],
    staleTime: 60_000,
    queryFn: async (): Promise<Me | null> => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) return null;
      const userId = data.user.id;
      const [profile, roles] = await Promise.all([
        supabase.from("profiles").select("email,nama,vendor_id").eq("id", userId).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", userId),
      ]);
      if (profile.error) throw profile.error;
      if (roles.error) throw roles.error;
      return {
        userId,
        email: profile.data?.email ?? data.user.email ?? "",
        nama: profile.data?.nama ?? "",
        vendorId: profile.data?.vendor_id ?? null,
        roles: roles.data.map((r) => r.role),
      };
    },
  });

export function hasAnyRole(me: Pick<Me, "roles"> | null | undefined, wanted: AppRole[]): boolean {
  return !!me && me.roles.some((r) => wanted.includes(r));
}

/** Pesan galat yang aman ditampilkan, termasuk galat dari RPC Postgres. */
export function errorMessage(error: unknown): string {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "Terjadi kesalahan. Coba lagi.";
}

/** Hanya izinkan tujuan internal agar parameter next tidak bisa dipakai untuk open redirect. */
export function safeNext(next: unknown, fallback = "/resi"): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//")
    ? next
    : fallback;
}

const wib = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatWib(iso: string | null | undefined): string {
  return iso ? `${wib.format(new Date(iso))} WIB` : "";
}
