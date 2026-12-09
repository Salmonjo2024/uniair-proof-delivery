import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, ImageOff, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { StatusBadge } from "@/components/app/status-badge";
import { PenampilFoto } from "@/components/trucking/penampil-foto";
import { supabase } from "@/integrations/supabase/client";
import { formatWib } from "@/lib/session";
import { PHOTO_STATUS_LABEL, PHOTO_STATUS_TONE } from "@/lib/shipments";
import {
  bacaLokasi,
  CHANNEL_LABEL,
  CHECKLIST_LABEL,
  EXCEPTION_STATUS_LABEL,
  EXCEPTION_STATUS_TONE,
  formatLama,
  formatLokasi,
  gabungDetail,
  fotoPodQuery,
  labelKertasAsli,
  labelSopir,
  pemutusPengecualian,
  pesanGalatFungsi,
  REJECT_REASON_LABEL,
  riwayatPodQuery,
  UPLOAD_SOURCE_LABEL,
  type AntreanRow,
  type DetailPod,
  type PengecualianRow,
  type PodDetailFoto,
  type ReviewRow,
} from "@/lib/trucking";

/**
 * Bahan untuk slot aksi (Task 4). Isi diambil dari query yang kuncinya `detailKey(row.id)`;
 * setelah aksi tulis panggil `invalidasiPod(queryClient, row.id)` dari `@/lib/trucking`.
 */
export type KonteksAksi = {
  row: AntreanRow;
  /** Semua versi POD (terbaru dulu) beserta review, pengecualian, dan tautan. Kosong sambil dimuat. */
  detail: DetailPod;
  /** Versi POD terbaru, atau null bila belum ada POD. */
  terbaru: PodDetailFoto | null;
  /** Pengecualian cap terbaru milik versi terbaru, atau null. */
  pengecualianTerbaru: PengecualianRow | null;
  /** Versi yang sedang ditampilkan di panel (bisa versi lama). */
  versiDipilih: PodDetailFoto | null;
  /** False untuk vendor_koordinator: tanpa foto dan tanpa aksi verifikasi. */
  bolehLihatFoto: boolean;
  memuat: boolean;
};

/** Tautan bukti berumur 300 detik; dibuang sedikit lebih awal. */
const BUKTI_UMUR_MS = 280_000;

export type RenderAksi = (ctx: KonteksAksi) => ReactNode;

export function PanelDetail({
  row,
  memuatRow,
  open,
  onOpenChange,
  bolehLihatFoto,
  aksi,
}: {
  row: AntreanRow | undefined;
  /** Daftar antrean masih dimuat, jadi `row` belum bisa dicari. */
  memuatRow: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bolehLihatFoto: boolean;
  /** Slot aksi: dirender di kolom kanan, di bawah ringkasan resi. Diisi Task 4. */
  aksi?: RenderAksi | undefined;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-full lg:max-w-5xl"
      >
        {row ? (
          <IsiPanel key={row.id} row={row} bolehLihatFoto={bolehLihatFoto} aksi={aksi} />
        ) : (
          <>
            <SheetTitle className="sr-only">Detail resi</SheetTitle>
            <SheetDescription className="sr-only">
              Detail resi dan bukti pengiriman
            </SheetDescription>
            <div className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground">
              {memuatRow ? (
                <Loader2 className="animate-spin" aria-label="Memuat" />
              ) : (
                "Resi tidak ditemukan atau tidak bisa Anda lihat."
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function IsiPanel({
  row,
  bolehLihatFoto,
  aksi,
}: {
  row: AntreanRow;
  bolehLihatFoto: boolean;
  aksi?: RenderAksi | undefined;
}) {
  // Vendor mendapat 403 dari pod-staf dan baris POD kosong dari RLS: jangan dipanggil sama sekali.
  const foto = useQuery({ ...fotoPodQuery(row.id), enabled: bolehLihatFoto });
  const riwayat = useQuery({ ...riwayatPodQuery(row.id), enabled: bolehLihatFoto });
  const [pilihan, setPilihan] = useState<string | null>(null);

  const detail: DetailPod = useMemo(
    () => gabungDetail(foto.data, riwayat.data),
    [foto.data, riwayat.data],
  );
  const terbaru = detail.pods[0] ?? null;
  const versiDipilih = detail.pods.find((p) => p.id === pilihan) ?? terbaru;
  const pengecualianTerbaru = terbaru
    ? (detail.pengecualian.find((e) => e.pod_id === terbaru.id) ?? null)
    : null;
  const memuat = bolehLihatFoto && (foto.isLoading || riwayat.isLoading);

  const slot = aksi?.({
    row,
    detail,
    terbaru,
    pengecualianTerbaru,
    versiDipilih,
    bolehLihatFoto,
    memuat,
  });

  const sopir = labelSopir(row);

  return (
    <>
      <div className="border-b border-border bg-white/60 px-5 py-4 pr-12">
        <SheetTitle className="font-mono text-base text-navy" data-resi={row.no_resi}>
          {row.no_resi}
        </SheetTitle>
        <SheetDescription className="mt-0.5 truncate">
          {row.customer ?? "—"} · {row.jumlah_koli ?? 0} koli
        </SheetDescription>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:overflow-hidden">
        <section
          aria-label="Foto POD"
          className="space-y-3 p-5 lg:min-h-0 lg:overflow-y-auto lg:border-r lg:border-border"
        >
          {!bolehLihatFoto ? (
            <div className="glass flex items-start gap-3 rounded-xl p-4 text-sm text-muted-foreground">
              <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
              <p>
                Koordinator vendor hanya melihat status resi. Foto POD hanya bisa dilihat staf
                Uniair.
              </p>
            </div>
          ) : foto.isLoading ? (
            <div className="glass grid min-h-64 place-items-center rounded-xl text-muted-foreground">
              <Loader2 className="animate-spin" aria-label="Memuat foto" />
            </div>
          ) : foto.error ? (
            <div role="alert" className="glass space-y-3 rounded-xl p-4 text-sm">
              <p className="text-destructive">
                {foto.error instanceof Error ? foto.error.message : "Foto tidak dapat dimuat."}
              </p>
              <Button size="sm" variant="outline" onClick={() => foto.refetch()}>
                Coba lagi
              </Button>
            </div>
          ) : !versiDipilih ? (
            <div className="glass rounded-xl px-6 py-12 text-center">
              <ImageOff aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
              <p className="mt-3 text-sm text-muted-foreground">
                Belum ada POD yang diunggah untuk resi ini.
              </p>
            </div>
          ) : (
            <>
              <VersiDaftar pods={detail.pods} dipilih={versiDipilih.id} onPilih={setPilihan} />
              <PenampilFoto
                key={versiDipilih.id}
                files={versiDipilih.files}
                onMuatUlang={() => void foto.refetch()}
              />
            </>
          )}
        </section>

        <aside
          aria-label="Keterangan resi"
          className="space-y-5 border-t border-border p-5 lg:min-h-0 lg:overflow-y-auto lg:border-t-0"
        >
          <RingkasanResi row={row} sopir={sopir} />
          {slot && (
            <section aria-label="Aksi" data-slot="aksi-pod" className="space-y-2">
              {slot}
            </section>
          )}
          {bolehLihatFoto && versiDipilih && (
            <>
              <KeteranganVersi pod={versiDipilih} detail={detail} />
              <KeputusanVersi
                pod={versiDipilih}
                reviews={detail.reviews.filter((r) => r.pod_id === versiDipilih.id)}
                pengecualian={detail.pengecualian.filter((e) => e.pod_id === versiDipilih.id)}
              />
            </>
          )}
          {bolehLihatFoto && riwayat.error && (
            <p role="alert" className="text-sm text-destructive">
              Riwayat keputusan tidak dapat dimuat.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}

function Baris({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 text-sm">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function Judul({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </h3>
  );
}

function RingkasanResi({ row, sopir }: { row: AntreanRow; sopir: ReturnType<typeof labelSopir> }) {
  const asli = labelKertasAsli(row);
  return (
    <section aria-label="Ringkasan resi" className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge tone={PHOTO_STATUS_TONE[row.photo_status]}>
          Foto: {PHOTO_STATUS_LABEL[row.photo_status]}
        </StatusBadge>
        <StatusBadge tone={asli.tone}>{asli.label}</StatusBadge>
        {asli.tambahan && (
          <StatusBadge tone={asli.tambahan.tone}>{asli.tambahan.label}</StatusBadge>
        )}
      </div>
      <dl className="space-y-1.5">
        <Baris k="Customer">{row.customer ?? "—"}</Baris>
        <Baris k="Alamat">{row.alamat ?? "—"}</Baris>
        <Baris k="TI / Job">
          <span className="font-mono text-xs">
            {row.no_ti ?? "—"} / {row.no_job ?? "—"}
          </span>
        </Baris>
        <Baris k="Sopir">
          {sopir.nama ? (
            <>
              {sopir.nama} <span className="text-muted-foreground">({sopir.asal})</span>
            </>
          ) : (
            <span className="text-muted-foreground">Belum ada sopir</span>
          )}
        </Baris>
        <Baris k="Tiba">
          {row.arrival_at ? (
            <>
              {formatWib(row.arrival_at)}{" "}
              <span className="text-muted-foreground">({formatLama(row.jam_sejak_arrival)})</span>
            </>
          ) : (
            <span className="text-muted-foreground">Belum tiba</span>
          )}
        </Baris>
        {row.original_deadline && row.original_status === "BELUM_DITERIMA" && (
          <Baris k="Batas asli">{formatWib(row.original_deadline)}</Baris>
        )}
      </dl>
    </section>
  );
}

function VersiDaftar({
  pods,
  dipilih,
  onPilih,
}: {
  pods: PodDetailFoto[];
  dipilih: string;
  onPilih: (id: string) => void;
}) {
  return (
    <div role="group" aria-label="Riwayat versi POD" className="space-y-1.5">
      <Judul>Versi</Judul>
      <div className="flex flex-wrap gap-1.5">
        {pods.map((p, i) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={p.id === dipilih}
            data-versi={p.versi}
            onClick={() => onPilih(p.id)}
            className="flex min-h-9 items-center gap-2 rounded-lg border border-border bg-white/70 px-3 py-1 text-left text-sm transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-navy aria-pressed:ring-1 aria-pressed:ring-navy"
          >
            <span className="font-medium">
              Versi {p.versi}
              {i === 0 && <span className="font-normal text-muted-foreground"> (terbaru)</span>}
            </span>
            <StatusBadge tone={PHOTO_STATUS_TONE[p.status]}>
              {PHOTO_STATUS_LABEL[p.status]}
            </StatusBadge>
          </button>
        ))}
      </div>
    </div>
  );
}

function KeteranganVersi({ pod, detail }: { pod: PodDetailFoto; detail: DetailPod }) {
  const lokasi = bacaLokasi(pod.lokasi);
  const tautan = pod.link_id ? detail.tautan.find((t) => t.id === pod.link_id) : null;
  let saluran: string;
  if (pod.sumber === "atas_nama_sopir" || !pod.link_id) saluran = "Bukan lewat tautan";
  else if (tautan?.saluran) saluran = `Tautan ${CHANNEL_LABEL[tautan.saluran]}`;
  else saluran = "Tautan sopir";
  const sumberUnik = [...new Set(pod.files.map((f) => UPLOAD_SOURCE_LABEL[f.sumber]))];
  const peringatan = pod.files.filter((f) => f.peringatan.length > 0);

  return (
    <section aria-label={`Keterangan versi ${pod.versi}`} className="space-y-2">
      <Judul>Keterangan versi {pod.versi}</Judul>
      <dl className="space-y-1.5">
        <Baris k="Diunggah">{formatWib(pod.uploaded_at)} (jam server)</Baris>
        <Baris k="Saluran">{saluran}</Baris>
        <Baris k="Sumber foto">{sumberUnik.join(", ") || "—"}</Baris>
        <Baris k="Lokasi">
          {lokasi ? formatLokasi(lokasi) : <span className="text-muted-foreground">Tidak ada</span>}
        </Baris>
        <Baris k="Penerima">{pod.nama_penerima || "—"}</Baris>
        <Baris k="Catatan sopir">
          {pod.catatan ? pod.catatan : <span className="text-muted-foreground">Tidak ada</span>}
        </Baris>
        <Baris k="Cap">
          {pod.cap_tidak_tersedia ? (
            <>
              <StatusBadge tone="warning">Sopir: tanpa cap</StatusBadge>
              {pod.alasan_tanpa_cap && <p className="mt-1">{pod.alasan_tanpa_cap}</p>}
            </>
          ) : (
            <StatusBadge tone="neutral">Sopir: ada cap</StatusBadge>
          )}
        </Baris>
        {peringatan.length > 0 && (
          <Baris k="Peringatan">
            <ul className="space-y-0.5">
              {peringatan.map((f) => (
                <li key={f.id}>
                  Halaman {f.halaman}: {f.peringatan.join(", ")}
                </li>
              ))}
            </ul>
          </Baris>
        )}
      </dl>
    </section>
  );
}

function KeputusanVersi({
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
  const [bukti, setBukti] = useState<{ url: string | null; galat: string | null; muat: boolean }>({
    url: null,
    galat: null,
    muat: false,
  });

  // Tautan bukti berlaku 300 detik. Sebelum habis (atau bila gambar gagal dimuat) tautan dibuang
  // dan tombol untuk meminta tautan baru muncul lagi.
  useEffect(() => {
    if (!bukti.url) return;
    const t = setTimeout(
      () => setBukti({ url: null, galat: "Tautan bukti sudah kedaluwarsa.", muat: false }),
      BUKTI_UMUR_MS,
    );
    return () => clearTimeout(t);
  }, [bukti.url]);

  async function lihatBukti() {
    setBukti({ url: null, galat: null, muat: true });
    const { data, error } = await supabase.functions.invoke("pod-staf?aksi=bukti_url", {
      body: { exception_id: e.id },
    });
    if (error) {
      setBukti({ url: null, galat: await pesanGalatFungsi(error), muat: false });
      return;
    }
    setBukti({ url: (data as { signed_url: string }).signed_url, galat: null, muat: false });
  }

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
      {e.bukti_path && (
        <div className="space-y-1.5">
          {bukti.url ? (
            <a href={bukti.url} target="_blank" rel="noreferrer" className="block">
              <img
                src={bukti.url}
                alt="Bukti pengganti cap"
                className="max-h-48 rounded-md border border-border"
                onError={() =>
                  setBukti({
                    url: null,
                    galat: "Bukti tidak dapat dimuat atau tautannya kedaluwarsa.",
                    muat: false,
                  })
                }
              />
              <span className="mt-1 inline-flex items-center gap-1 text-xs text-info">
                Buka ukuran penuh <ExternalLink aria-hidden className="size-3" />
              </span>
            </a>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="bg-white/70"
              disabled={bukti.muat}
              onClick={lihatBukti}
            >
              {bukti.muat && <Loader2 className="animate-spin" />}
              {bukti.galat ? "Muat ulang bukti" : "Lihat bukti pengganti"}
            </Button>
          )}
          {bukti.galat && (
            <p role="alert" className="text-xs text-destructive">
              {bukti.galat}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
