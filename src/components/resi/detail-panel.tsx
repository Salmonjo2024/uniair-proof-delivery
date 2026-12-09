import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Circle,
  CircleDot,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/app/status-badge";
import { MarkArrivedButton } from "@/components/resi/mark-arrived";
import { TautanDialog } from "@/components/resi/tautan-dialog";
import { errorMessage, formatWib } from "@/lib/session";
import {
  ORIGINAL_STATUS_LABEL,
  PHOTO_STATUS_LABEL,
  PHOTO_STATUS_TONE,
  shipmentDetailQuery,
  type ShipmentDetail,
  type ShipmentRow,
} from "@/lib/shipments";
import { cn } from "@/lib/utils";

const ALASAN_TOLAK: Record<string, string> = {
  buram: "Foto buram",
  halaman_kurang: "Halaman kurang",
  tanpa_tanda_tangan: "Tanpa tanda tangan",
  tanpa_cap: "Tanpa cap",
  resi_salah: "Resi salah",
  lainnya: "Lainnya",
};

type StepState = "selesai" | "berjalan" | "gagal" | "menunggu";
type Step = { label: string; state: StepState; detail: ReactNode };

/** Empat tahap POD satu resi, dari data yang benar-benar ada di server. */
function langkah(s: ShipmentRow, d: ShipmentDetail | null | undefined): Step[] {
  const pod = d?.pod ?? null;
  const review = d?.review ?? null;
  // Status dari shipments jadi sumber kebenaran; baris pods hanya menambah waktu dan versi.
  // Koordinator vendor tidak bisa membaca pods (RLS), tetapi tetap melihat status yang benar.
  const fotoMasuk = s.photo_status !== "BELUM_DIUNGGAH";
  const foto: Step = fotoMasuk
    ? {
        label: "Foto POD",
        state: "selesai",
        detail: pod
          ? `${formatWib(pod.uploaded_at)} · kiriman ke-${pod.versi}`
          : "Sudah diunggah sopir",
      }
    : {
        label: "Foto POD",
        state: s.arrival_at ? "berjalan" : "menunggu",
        detail: s.arrival_at ? "Menunggu sopir mengunggah" : "Setelah resi tiba",
      };
  let verifikasi: Step;
  if (s.photo_status === "DITERIMA") {
    verifikasi = {
      label: "Verifikasi CS",
      state: "selesai",
      detail: review ? `Diterima ${formatWib(review.created_at)}` : "Diterima",
    };
  } else if (s.photo_status === "DITOLAK") {
    verifikasi = {
      label: "Verifikasi CS",
      state: "gagal",
      detail: `Ditolak${review?.alasan_tolak ? `: ${ALASAN_TOLAK[review.alasan_tolak] ?? review.alasan_tolak}` : ""}. Menunggu unggah ulang.`,
    };
  } else if (s.photo_status === "MENUNGGU_VERIFIKASI") {
    verifikasi = { label: "Verifikasi CS", state: "berjalan", detail: "Menunggu diperiksa CS" };
  } else {
    verifikasi = { label: "Verifikasi CS", state: "menunggu", detail: "Setelah foto masuk" };
  }
  const asli: Step =
    s.original_status === "DITERIMA_KANTOR"
      ? {
          label: "Kertas asli",
          state: "selesai",
          detail: d?.original
            ? `${formatWib(d.original.diterima_at)} · diterima ${d.original.penerima}`
            : ORIGINAL_STATUS_LABEL.DITERIMA_KANTOR,
        }
      : { label: "Kertas asli", state: "menunggu", detail: ORIGINAL_STATUS_LABEL.BELUM_DITERIMA };
  return [
    {
      label: "Tiba di penerima",
      state: s.arrival_at ? "selesai" : "berjalan",
      detail: s.arrival_at ? formatWib(s.arrival_at) : "Belum tiba",
    },
    foto,
    verifikasi,
    asli,
  ];
}

const STEP_ICON: Record<StepState, ReactNode> = {
  selesai: <CheckCircle2 aria-hidden className="size-5 text-success" />,
  berjalan: <CircleDot aria-hidden className="size-5 text-primary" />,
  gagal: <XCircle aria-hidden className="size-5 text-destructive" />,
  menunggu: <Circle aria-hidden className="size-5 text-muted-foreground/50" />,
};

const STEP_STATE_LABEL: Record<StepState, string> = {
  selesai: "selesai",
  berjalan: "sedang berjalan",
  gagal: "perlu tindakan",
  menunggu: "belum",
};

/** Isi panel detail resi: ringkasan dan progres, sopir, lalu aksi. */
export function ResiDetail({
  s,
  canLink,
  canManage,
  isAdmin,
}: {
  s: ShipmentRow;
  canLink: boolean;
  canManage: boolean;
  isAdmin: boolean;
}) {
  const detail = useQuery(shipmentDetailQuery(s.id));
  const steps = langkah(s, detail.data);
  const selesai = steps.filter((x) => x.state === "selesai").length;
  const hp = detail.data?.hp ?? null;
  const link = detail.data?.link ?? null;

  return (
    <div className="space-y-3">
      <section className="glass rounded-2xl p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p translate="no" className="font-mono text-lg font-semibold text-navy">
              {s.no_resi}
            </p>
            <p className="flex flex-wrap gap-x-1.5 text-sm text-muted-foreground">
              <span className="whitespace-nowrap">{s.jumlah_koli} koli</span>
              <span className="whitespace-nowrap">· {s.no_ti ?? "—"}</span>
              <span className="whitespace-nowrap">· {s.no_job ?? "—"}</span>
            </p>
          </div>
          <StatusBadge tone={PHOTO_STATUS_TONE[s.photo_status]}>
            {PHOTO_STATUS_LABEL[s.photo_status]}
          </StatusBadge>
        </div>

        <div className="mt-4 flex items-start gap-2.5">
          <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="font-medium">{s.customer}</p>
            <p className="text-sm text-muted-foreground">{s.alamat}</p>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium">Progres POD</span>
            <span className="tabular-nums text-muted-foreground">{selesai} dari 4 tahap</span>
          </div>
          <div
            role="progressbar"
            aria-label="Progres POD"
            aria-valuemin={0}
            aria-valuemax={4}
            aria-valuenow={selesai}
            className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${(selesai / 4) * 100}%` }}
            />
          </div>
          <ol className="mt-4 space-y-3">
            {steps.map((x) => (
              <li key={x.label} className="flex gap-3">
                <span className="mt-0.5">{STEP_ICON[x.state]}</span>
                <div className="min-w-0">
                  <p
                    className={cn(
                      "text-sm font-medium",
                      x.state === "menunggu" && "text-muted-foreground",
                    )}
                  >
                    {x.label}
                    <span className="sr-only">, {STEP_STATE_LABEL[x.state]}</span>
                  </p>
                  <p
                    className={cn(
                      "text-sm text-muted-foreground",
                      x.state === "gagal" && "text-destructive",
                    )}
                  >
                    {x.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          {detail.isLoading && (
            <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 aria-hidden className="size-3.5 animate-spin" /> Memuat rincian…
            </p>
          )}
          {detail.error && (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {errorMessage(detail.error)}
            </p>
          )}
        </div>
      </section>

      <section className="glass rounded-2xl p-5">
        {s.driver ? (
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="grid size-10 shrink-0 place-items-center rounded-full bg-navy text-sm font-semibold text-navy-foreground"
            >
              {inisial(s.driver.nama)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{s.driver.nama}</p>
              <p className="truncate text-sm text-muted-foreground">
                Sopir · {s.vendor?.nama ?? "Uniair"}
              </p>
            </div>
            {hp && (
              <div className="flex gap-1">
                <a
                  href={`tel:${hp}`}
                  aria-label={`Telepon ${s.driver.nama}`}
                  className="grid size-10 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Phone aria-hidden className="size-4.5" />
                </a>
                <a
                  href={`https://wa.me/${hp.replace(/\D/g, "")}`}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`WhatsApp ${s.driver.nama}`}
                  className="grid size-10 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <MessageCircle aria-hidden className="size-4.5" />
                </a>
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Resi belum punya sopir.</p>
        )}
        <dl className="well mt-4 divide-y divide-border/60 rounded-xl text-sm">
          <Baris label="CS">{s.cs?.nama || s.cs?.email || "—"}</Baris>
          <Baris label="Tautan unggah">
            {link
              ? link.status === "aktif"
                ? `Aktif s/d ${formatWib(link.expires_at)}`
                : link.status.charAt(0).toUpperCase() + link.status.slice(1)
              : "Belum diterbitkan"}
          </Baris>
          {detail.data?.pod?.nama_penerima && (
            <Baris label="Penerima">{detail.data.pod.nama_penerima}</Baris>
          )}
        </dl>
      </section>

      {((canLink && s.photo_status !== "DITERIMA") || (canManage && !s.arrival_at)) && (
        <div className="flex gap-2">
          {canLink && s.photo_status !== "DITERIMA" && (
            <TautanDialog shipment={s} isAdmin={isAdmin} triggerClassName="h-11 flex-1" />
          )}
          {canManage && !s.arrival_at && <MarkArrivedButton shipment={s} className="h-11 flex-1" />}
        </div>
      )}
    </div>
  );
}

function Baris({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

function inisial(nama: string) {
  return nama
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
