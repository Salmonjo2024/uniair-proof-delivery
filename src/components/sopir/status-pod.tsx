import {
  CheckCircle2,
  CircleDashed,
  CloudOff,
  Loader2,
  RefreshCw,
  Upload,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { StatusBadge, type StatusTone } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import type { PhotoStatus, ResiSopir } from "@/lib/sopir/api";
import type { Kiriman } from "@/lib/sopir/store";
import { fmt } from "@/lib/sopir/format";
import { Kartu } from "./shell";

const FOTO: Record<PhotoStatus, { label: string; tone: StatusTone }> = {
  BELUM_DIUNGGAH: { label: "Belum diunggah", tone: "neutral" },
  MENUNGGU_VERIFIKASI: { label: "Menunggu diperiksa CS", tone: "warning" },
  DITERIMA: { label: "Diterima CS", tone: "success" },
  DITOLAK: { label: "Ditolak, perlu unggah ulang", tone: "danger" },
};

const ALASAN: Record<string, string> = {
  buram: "Foto buram",
  halaman_kurang: "Halaman kurang",
  tanpa_tanda_tangan: "Tidak ada tanda tangan",
  tanpa_cap: "Tidak ada cap perusahaan",
  resi_salah: "Nomor resi salah",
  lainnya: "Alasan lain",
};

function Baris({ ikon, judul, children }: { ikon: ReactNode; judul: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 py-3">
      <span aria-hidden className="mt-0.5 shrink-0">
        {ikon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm text-muted-foreground">{judul}</div>
        <div className="text-[15px]">{children}</div>
      </div>
    </li>
  );
}

const ok = <CheckCircle2 className="size-5 text-success" />;
const belum = <CircleDashed className="size-5 text-muted-foreground" />;

/** Kiriman yang belum dikonfirmasi server. Tetap tampil sampai server menjawab "tersimpan". */
export function AntreanKiriman({
  antrean,
  mengirim,
  onCobaLagi,
}: {
  antrean: Kiriman[];
  mengirim: boolean;
  onCobaLagi: () => void;
}) {
  const tertunda = antrean.filter((k) => k.status !== "terkirim");
  if (tertunda.length === 0) return null;
  return (
    <Kartu className="space-y-3 border-warning/40 bg-warning/10">
      {tertunda.map((k) => (
        <div key={k.id} className="space-y-1" data-kiriman={k.id}>
          <div className="flex items-center gap-2 font-semibold text-warning">
            {k.status === "gagal" ? (
              <XCircle className="size-5" />
            ) : (
              <CloudOff className="size-5" />
            )}
            {k.status === "gagal" ? "Gagal terkirim" : "Belum terkirim"}
          </div>
          <p className="text-sm">
            {k.foto.length} halaman foto, disimpan {fmt(new Date(k.dibuat).toISOString())}.{" "}
            {k.status === "antre" &&
              `${k.terunggah.length} dari ${k.foto.length} halaman sudah naik. Akan dikirim otomatis saat ada sinyal.`}
          </p>
          {k.error && <p className="text-sm text-muted-foreground">{k.error}</p>}
        </div>
      ))}
      <Button
        variant="outline"
        className="h-12 w-full bg-white/80"
        onClick={onCobaLagi}
        disabled={mengirim}
      >
        {mengirim ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        {mengirim ? "Mengirim…" : "Coba kirim sekarang"}
      </Button>
    </Kartu>
  );
}

export function StatusPod({
  resi,
  memuat,
  onMuatUlang,
  onUnggahUlang,
}: {
  resi: ResiSopir;
  memuat: boolean;
  onMuatUlang: () => void;
  onUnggahUlang: () => void;
}) {
  const f = FOTO[resi.photo_status];
  const k = resi.kiriman_terakhir;
  return (
    <Kartu className="space-y-1">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-navy">Status POD</h2>
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          onClick={onMuatUlang}
          disabled={memuat}
          aria-label="Muat ulang status"
        >
          <RefreshCw className={memuat ? "animate-spin" : ""} />
        </Button>
      </div>
      <ul className="divide-y">
        <Baris ikon={resi.arrival_at ? ok : belum} judul="Tiba di penerima">
          {resi.arrival_at ? fmt(resi.arrival_at) : "Belum ditandai oleh Uniair"}
        </Baris>
        <Baris ikon={k ? ok : belum} judul="Foto terkirim">
          {k ? `${fmt(k.uploaded_at)} · ${k.halaman} halaman (kiriman ke-${k.versi})` : "Belum ada"}
        </Baris>
        <Baris
          ikon={
            resi.photo_status === "DITERIMA" ? (
              ok
            ) : resi.photo_status === "DITOLAK" ? (
              <XCircle className="size-5 text-destructive" />
            ) : (
              belum
            )
          }
          judul="Pemeriksaan CS"
        >
          <StatusBadge tone={f.tone} className="text-sm">
            {f.label}
          </StatusBadge>
          {resi.photo_status === "DITERIMA" && k?.diterima_at && (
            <div className="mt-1 text-sm text-muted-foreground">{fmt(k.diterima_at)}</div>
          )}
          {resi.photo_status === "DITOLAK" && (
            <div className="mt-2 space-y-2">
              <p className="text-sm">
                Alasan: <span className="font-medium">{ALASAN[k?.alasan_tolak ?? ""] ?? "—"}</span>
                {k?.catatan_tolak ? `. ${k.catatan_tolak}` : ""}
              </p>
              <Button className="h-12 w-full" onClick={onUnggahUlang}>
                <Upload />
                Unggah ulang POD
              </Button>
            </div>
          )}
        </Baris>
        <Baris
          ikon={resi.original_status === "DITERIMA_KANTOR" ? ok : belum}
          judul="Kertas POD asli"
        >
          {resi.original_status === "DITERIMA_KANTOR" ? (
            `Sudah diterima kantor ${fmt(resi.original_diterima_at)}`
          ) : (
            <>
              <span>Belum diterima kantor.</span>
              {resi.original_deadline && (
                <span className="mt-1 block rounded-lg bg-info/10 px-3 py-2 text-sm text-info">
                  Serahkan kertas POD asli paling lambat {fmt(resi.original_deadline)} (3 hari kerja
                  setelah tiba).
                  {resi.vendor ? ` Sopir ${resi.vendor} menyerahkan lewat ${resi.vendor}.` : ""}
                </span>
              )}
            </>
          )}
        </Baris>
      </ul>
    </Kartu>
  );
}
