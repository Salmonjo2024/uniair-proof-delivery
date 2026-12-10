import { useQuery } from "@tanstack/react-query";
import { TautanDialog } from "@/components/resi/tautan-dialog";
import { AsliDialog } from "@/components/trucking/asli-dialog";
import { GantiSopirDialog } from "@/components/trucking/ganti-sopir-dialog";
import type { KonteksAksi } from "@/components/trucking/panel-detail";
import { PengecualianCap } from "@/components/trucking/pengecualian";
import { UnggahAtasNama } from "@/components/trucking/unggah-atas-nama";
import { Verifikasi } from "@/components/trucking/verifikasi";
import { Judul } from "@/components/trucking/umum";
import { supabase } from "@/integrations/supabase/client";
import { izinAksi } from "@/lib/aksi-pod";
import { hasAnyRole, type Me } from "@/lib/session";
import { detailKey } from "@/lib/trucking";

/**
 * Isi slot aksi panel detail. Tombol yang tampil mengikuti peran dan kepemilikan resi (`izinAksi`);
 * server memeriksa ulang setiap aksi, jadi ini hanya untuk menyembunyikan yang pasti ditolak.
 */
export function AksiPanel({ ctx, me }: { ctx: KonteksAksi; me: Me | null | undefined }) {
  const { row, terbaru, pengecualianTerbaru } = ctx;
  const isAdmin = hasAnyRole(me, ["admin"]);
  // Hanya admin yang melihat OTP simulasi di dialog tautan, dan hanya untuk resi contoh.
  const contoh = useQuery({
    queryKey: [...detailKey(row.id), "contoh"],
    enabled: isAdmin,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shipments")
        .select("is_sample")
        .eq("id", row.id)
        .maybeSingle();
      if (error) throw error;
      return data?.is_sample ?? false;
    },
  });

  if (!me) return null;
  const izin = izinAksi(me, row);
  // Koordinator vendor murni hanya boleh memilih sopir vendornya.
  const vendorSaja =
    hasAnyRole(me, ["vendor_koordinator"]) &&
    !hasAnyRole(me, ["admin", "supervisor_cs", "cs", "admin_trucking"]);
  const menunggu = terbaru?.status === "MENUNGGU_VERIFIKASI";
  const tampilVerifikasi = menunggu && izin.verifikasi && !!terbaru;
  const tampilPengecualian =
    menunggu &&
    !!terbaru &&
    (izin.ajukanPengecualian || izin.putuskanPengecualian || pengecualianTerbaru !== null);
  const lainnya = izin.tandaiAsli || izin.tautan || izin.gantiSopir || izin.unggahAtasNama;
  if (!tampilVerifikasi && !tampilPengecualian && !lainnya) return null;

  const pengajuanTerbuka = pengecualianTerbaru?.status === "diajukan";
  const kartuPengecualian = tampilPengecualian && terbaru && (
    <PengecualianCap
      shipmentId={row.id}
      pod={terbaru}
      pengecualian={pengecualianTerbaru}
      bolehAjukan={izin.ajukanPengecualian}
      bolehPutuskan={izin.putuskanPengecualian}
      userId={me.userId}
    />
  );

  return (
    <div className="space-y-3">
      {/* Pengajuan yang menunggu keputusan tampil paling atas agar supervisor langsung melihatnya. */}
      {pengajuanTerbuka && kartuPengecualian}
      {tampilVerifikasi && terbaru && (
        <Verifikasi
          key={terbaru.id}
          shipmentId={row.id}
          pod={terbaru}
          pengecualian={pengecualianTerbaru}
        />
      )}
      {!pengajuanTerbuka && kartuPengecualian}
      {lainnya && (
        <div className="space-y-2">
          <Judul>Aksi lain</Judul>
          <div className="flex flex-wrap gap-2">
            {izin.tandaiAsli && (
              <AsliDialog shipmentId={row.id} noResi={row.no_resi} namaDefault={me.nama} />
            )}
            {izin.tautan && (
              <TautanDialog
                isAdmin={isAdmin}
                shipment={{
                  id: row.id,
                  no_resi: row.no_resi,
                  is_sample: contoh.data ?? false,
                  driver: row.sopir_nama ? { nama: row.sopir_nama } : null,
                }}
              />
            )}
            {izin.gantiSopir && (
              <GantiSopirDialog
                shipmentId={row.id}
                noResi={row.no_resi}
                driverId={row.driver_id}
                vendorId={vendorSaja ? me.vendorId : null}
              />
            )}
            {izin.unggahAtasNama && <UnggahAtasNama shipmentId={row.id} noResi={row.no_resi} />}
          </div>
        </div>
      )}
    </div>
  );
}
