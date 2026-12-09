import { StatusBadge } from "@/components/app/status-badge";
import { BuktiPengganti } from "@/components/trucking/bukti-pengganti";
import { Judul } from "@/components/trucking/umum";
import { formatWib } from "@/lib/session";
import {
  CHECKLIST_LABEL,
  EXCEPTION_STATUS_LABEL,
  EXCEPTION_STATUS_TONE,
  pemutusPengecualian,
  REJECT_REASON_LABEL,
  type PengecualianRow,
  type PodDetailFoto,
  type ReviewRow,
} from "@/lib/trucking";

/** Keputusan verifikasi (terima/tolak) dan pengecualian cap milik satu versi POD. */
export function KeputusanVersi({
  pod,
  reviews,
  pengecualian,
}: {
  pod: PodDetailFoto;
  reviews: ReviewRow[];
  pengecualian: PengecualianRow[];
}) {
  return (
    <section aria-label={`Keputusan versi ${pod.versi}`} className="space-y-3">
      <Judul>Keputusan versi {pod.versi}</Judul>
      {reviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">Belum ada keputusan verifikasi.</p>
      ) : (
        <ul className="space-y-2">
          {reviews.map((r) => (
            <li key={r.id} className="glass space-y-1.5 rounded-lg p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusBadge tone={r.keputusan === "terima" ? "success" : "danger"}>
                  {r.keputusan === "terima" ? "Diterima" : "Ditolak"}
                </StatusBadge>
                <span className="text-xs text-muted-foreground">{formatWib(r.created_at)}</span>
              </div>
              <p className="text-xs text-muted-foreground">oleh {r.reviewer_nama ?? "—"}</p>
              {r.alasan_tolak && <p>Alasan: {REJECT_REASON_LABEL[r.alasan_tolak]}</p>}
              {r.catatan && <p>Catatan: {r.catatan}</p>}
              {r.keputusan === "terima" && (
                <ul className="text-xs text-muted-foreground">
                  {Object.entries(CHECKLIST_LABEL).map(([k, label]) => (
                    <li key={k}>
                      {r.checklist[k] === true ? "Ya" : "Tidak"}: {label}
                      {k === "cap" && r.checklist[k] !== true && r.exception_id
                        ? " (pengecualian disetujui)"
                        : ""}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {pengecualian.length > 0 && (
        <div className="space-y-2">
          <Judul>Pengecualian cap</Judul>
          <ul className="space-y-2">
            {pengecualian.map((e) => (
              <PengecualianItem key={e.id} e={e} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function PengecualianItem({ e }: { e: PengecualianRow }) {
  const pemutus = pemutusPengecualian(e, e.diputuskan_nama);
  return (
    <li data-pengecualian={e.status} className="glass space-y-1.5 rounded-lg p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusBadge tone={EXCEPTION_STATUS_TONE[e.status]}>
          {EXCEPTION_STATUS_LABEL[e.status]}
        </StatusBadge>
        <span className="text-xs text-muted-foreground">{formatWib(e.created_at)}</span>
      </div>
      <p className="text-xs text-muted-foreground">diajukan oleh {e.diajukan_nama ?? "—"}</p>
      <p>Alasan: {e.alasan}</p>
      {pemutus && (
        <p className="text-xs text-muted-foreground">
          {e.status === "disetujui" ? "Disetujui" : "Ditolak"} oleh {pemutus}
          {e.diputuskan_at ? `, ${formatWib(e.diputuskan_at)}` : ""}
        </p>
      )}
      {e.catatan_keputusan && <p>Catatan keputusan: {e.catatan_keputusan}</p>}
      {e.bukti_path && <BuktiPengganti exceptionId={e.id} />}
    </li>
  );
}
