// Tugas dari penjadwal (Tahap 4). Tugas dibuat dan ditutup otomatis oleh server; layar hanya
// membaca. RLS `tasks_select`: admin dan supervisor_cs melihat semua, peran lain hanya tugas untuk
// dirinya atau perannya.
import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { hasAnyRole, ROLE_LABEL, type AppRole, type Me } from "@/lib/session";
import type { StatusTone } from "@/components/app/status-badge";

export type StatusTugas = "terbuka" | "selesai";

export const JENIS_TUGAS: Record<string, { label: string; keterangan: string; tone: StatusTone }> =
  {
    cs_24j: {
      label: "POD belum diterima",
      keterangan: "Lewat batas tugas CS sejak tiba, POD belum diterima.",
      tone: "warning",
    },
    vendor_belum_unggah: {
      label: "Sopir vendor belum unggah",
      keterangan: "Sopir vendor belum mengunggah POD atau fotonya ditolak.",
      tone: "warning",
    },
    eskalasi_48j: {
      label: "Eskalasi POD",
      keterangan: "Lewat batas eskalasi sejak tiba, POD belum diterima.",
      tone: "danger",
    },
    asli_3hk: {
      label: "Kertas asli lewat batas",
      keterangan: "Lewat batas hari kerja, kertas asli belum diterima kantor.",
      tone: "danger",
    },
  };

export function labelJenis(jenis: string) {
  return JENIS_TUGAS[jenis] ?? { label: jenis, keterangan: "", tone: "neutral" as StatusTone };
}

export type TugasRow = {
  id: string;
  jenis: string;
  status: string;
  created_at: string;
  closed_at: string | null;
  assigned_user: string | null;
  assigned_role: AppRole | null;
  shipment_id: string | null;
  shipment: { no_resi: string; customer: string } | null;
};

/** Awalan semua query tugas (daftar terbuka/selesai dan badge nav). */
export const TUGAS_KEY = ["tugas"] as const;
export const tugasKey = (status: StatusTugas) => [...TUGAS_KEY, status] as const;

/**
 * Tugas berstatus tertentu yang boleh dibaca (RLS). Terbuka: semua (dipakai juga badge nav);
 * selesai: 200 terakhir. Nama penerima tugas diambil terpisah karena `assigned_user` merujuk
 * auth.users, bukan profiles.
 */
export const tugasQuery = (status: StatusTugas) =>
  queryOptions({
    queryKey: tugasKey(status),
    refetchInterval: 60_000,
    queryFn: async (): Promise<{ rows: TugasRow[]; nama: Record<string, string> }> => {
      const { data, error } = await supabase
        .from("tasks")
        .select(
          "id,jenis,status,created_at,closed_at,assigned_user,assigned_role,shipment_id,shipment:shipments!tasks_shipment_id_fkey(no_resi,customer)",
        )
        .eq("status", status)
        .order(status === "terbuka" ? "created_at" : "closed_at", { ascending: false })
        .limit(status === "terbuka" ? 1000 : 200);
      if (error) throw error;
      const rows = data as TugasRow[];
      const ids = [...new Set(rows.map((r) => r.assigned_user).filter((x): x is string => !!x))];
      const nama: Record<string, string> = {};
      if (ids.length) {
        // RLS profiles: staf internal membaca semua, vendor hanya dirinya. Kosong pun tidak apa.
        const p = await supabase.from("profiles").select("id,nama,email").in("id", ids);
        for (const r of p.data ?? []) nama[r.id] = r.nama || r.email;
      }
      return { rows, nama };
    },
  });

/** Tugas untuk saya: ditugaskan ke saya, atau ke salah satu peran saya tanpa pengguna tertentu. */
export function untukSaya(
  t: Pick<TugasRow, "assigned_user" | "assigned_role">,
  me: Pick<Me, "userId" | "roles"> | null | undefined,
): boolean {
  if (!me) return false;
  if (t.assigned_user) return t.assigned_user === me.userId;
  return !!t.assigned_role && me.roles.includes(t.assigned_role);
}

/** Admin dan supervisor CS boleh melihat tugas semua orang (RLS); peran lain hanya miliknya. */
export function bolehLihatSemua(me: Pick<Me, "roles"> | null | undefined): boolean {
  return hasAnyRole(me, ["admin", "supervisor_cs"]);
}

export type Cakupan = "saya" | "semua";

export function saringTugas<T extends TugasRow>(
  rows: readonly T[],
  me: Pick<Me, "userId" | "roles"> | null | undefined,
  cakupan: Cakupan,
  q = "",
): T[] {
  const needle = q.trim().toLowerCase();
  return rows.filter(
    (t) =>
      (cakupan === "semua" || untukSaya(t, me)) &&
      (!needle ||
        [t.shipment?.no_resi, t.shipment?.customer, labelJenis(t.jenis).label].some((v) =>
          v?.toLowerCase().includes(needle),
        )),
  );
}

/** Jumlah tugas terbuka untuk saya (badge nav). */
export function jumlahTugasSaya(
  rows: readonly Pick<TugasRow, "assigned_user" | "assigned_role" | "status">[],
  me: Pick<Me, "userId" | "roles"> | null | undefined,
): number {
  return rows.filter((t) => t.status === "terbuka" && untukSaya(t, me)).length;
}

/** "Saya", nama pengguna, atau "Peran Supervisor CS". */
export function labelPenerima(
  t: Pick<TugasRow, "assigned_user" | "assigned_role">,
  me: Pick<Me, "userId"> | null | undefined,
  nama: Record<string, string>,
): string {
  if (t.assigned_user) {
    if (me && t.assigned_user === me.userId) return "Saya";
    return nama[t.assigned_user] ?? "Pengguna lain";
  }
  return t.assigned_role ? `Peran ${ROLE_LABEL[t.assigned_role]}` : "-";
}
