import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { StatusTone } from "@/components/app/status-badge";

export type PhotoStatus = Database["public"]["Enums"]["photo_status"];
export type OriginalStatus = Database["public"]["Enums"]["original_status"];

export const PHOTO_STATUS_LABEL: Record<PhotoStatus, string> = {
  BELUM_DIUNGGAH: "Belum diunggah",
  MENUNGGU_VERIFIKASI: "Menunggu verifikasi",
  DITERIMA: "Diterima",
  DITOLAK: "Ditolak",
};

export const ORIGINAL_STATUS_LABEL: Record<OriginalStatus, string> = {
  BELUM_DITERIMA: "Belum di kantor",
  DITERIMA_KANTOR: "Diterima kantor",
};

export const PHOTO_STATUS_TONE: Record<PhotoStatus, StatusTone> = {
  BELUM_DIUNGGAH: "neutral",
  MENUNGGU_VERIFIKASI: "warning",
  DITERIMA: "success",
  DITOLAK: "danger",
};

export const ORIGINAL_STATUS_TONE: Record<OriginalStatus, StatusTone> = {
  BELUM_DITERIMA: "neutral",
  DITERIMA_KANTOR: "success",
};

const SHIPMENT_COLUMNS =
  "id,no_resi,no_ti,no_job,customer,alamat,jumlah_koli,arrival_at,photo_status,original_status,is_sample,created_at,driver:drivers(nama),vendor:vendors(nama),cs:profiles(nama,email)";

// RLS menentukan baris yang kembali: cs hanya resinya, vendor_koordinator hanya resi vendornya.
export const shipmentsQuery = () =>
  queryOptions({
    queryKey: ["shipments"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shipments")
        .select(SHIPMENT_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return data;
    },
  });

export type ShipmentRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof shipmentsQuery>["queryFn"]>>
>[number];

export const vendorsQuery = () =>
  queryOptions({
    queryKey: ["vendors"],
    queryFn: async () => {
      const { data, error } = await supabase.from("vendors").select("id,nama,aktif").order("nama");
      if (error) throw error;
      return data;
    },
  });

export const profilesQuery = () =>
  queryOptions({
    queryKey: ["profiles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id,email,nama,vendor_id")
        .order("nama");
      if (error) throw error;
      return data;
    },
  });

export type ImportRowResult = {
  baris: number;
  no_resi: string;
  aksi: "baru" | "perbarui" | "gagal";
  alasan?: string;
};
export type ImportResult = {
  dry_run: boolean;
  baru: number;
  perbarui: number;
  gagal: number;
  baris: ImportRowResult[];
};

export async function importShipments(rows: object[], dryRun: boolean): Promise<ImportResult> {
  const { data, error } = await supabase.rpc("import_shipments", {
    _rows: rows as never,
    _dry_run: dryRun,
  });
  if (error) throw error;
  return data as unknown as ImportResult;
}
