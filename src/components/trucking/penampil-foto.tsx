import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ImageOff, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/app/status-badge";
import { PERINGATAN_LABEL, UPLOAD_SOURCE_LABEL, type PodFile } from "@/lib/trucking";
import { cn } from "@/lib/utils";

const MIN = 1;
const MAX = 5;
const LANGKAH = 0.5;

const batas = (v: number) => Math.min(MAX, Math.max(MIN, Math.round(v * 100) / 100));

/**
 * Penampil foto POD per halaman. Zoom: klik foto (1x ke 2x dan kembali), roda mouse, atau tombol
 * + dan -. Saat diperbesar foto bisa digeser dengan menyeret. Tombol putar memutar 90 derajat.
 */
export function PenampilFoto({
  files,
  onMuatUlang,
}: {
  files: PodFile[];
  /** Dipanggil bila tautan foto gagal dimuat (mis. sudah kedaluwarsa). */
  onMuatUlang?: (() => void) | undefined;
}) {
  const [index, setIndex] = useState(0);
  const halaman = files[Math.min(index, files.length - 1)];
  if (!halaman) {
    return (
      <p className="glass rounded-xl p-6 text-center text-sm text-muted-foreground">
        Versi ini tidak punya foto.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {files.length > 1 && (
        <div role="group" aria-label="Halaman foto" className="flex flex-wrap gap-1.5">
          {files.map((f, i) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className="h-8 rounded-lg border border-border bg-white/70 px-3 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-navy-foreground"
            >
              Halaman {f.halaman}
            </button>
          ))}
        </div>
      )}
      <HalamanFoto key={halaman.id} file={halaman} onMuatUlang={onMuatUlang} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>
          Halaman {halaman.halaman} · {UPLOAD_SOURCE_LABEL[halaman.sumber]}
        </span>
        {halaman.peringatan.map((p) => (
          <StatusBadge key={p} tone="warning">
            {PERINGATAN_LABEL[p] ?? p}
          </StatusBadge>
        ))}
      </div>
    </div>
  );
}

function HalamanFoto({
  file,
  onMuatUlang,
}: {
  file: PodFile;
  onMuatUlang?: (() => void) | undefined;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const seret = useRef<{
    x: number;
    y: number;
    kiri: number;
    atas: number;
    pindah: boolean;
  } | null>(null);
  const [lebarVp, setLebarVp] = useState(0);
  const [asli, setAsli] = useState<{ w: number; h: number } | null>(null);
  const [skala, setSkala] = useState(1);
  const [putar, setPutar] = useState(0);
  // Kegagalan dicatat per tautan: tautan baru dari muat ulang (signed URL baru) langsung dicoba lagi.
  const [urlGagal, setUrlGagal] = useState<string | null>(null);
  const gagal = urlGagal !== null && urlGagal === file.signed_url;

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const ukur = () => setLebarVp(el.clientWidth);
    ukur();
    const ro = new ResizeObserver(ukur);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Roda mouse memperbesar/memperkecil; harus pendengar non-pasif agar bisa mencegah gulir halaman.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setSkala((s) => batas(s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [gagal, file.signed_url]);

  const tegak = putar % 180 === 0;
  // Lebar foto setelah diskalakan; tinggi mengikuti rasio asli. Kotak pembungkus ditukar bila diputar.
  const w = Math.max(lebarVp, 1) * skala;
  const h = asli ? (w * asli.h) / asli.w : w * 0.75;
  const kotakW = tegak ? w : h;
  const kotakH = tegak ? h : w;

  const zoom = useCallback((delta: number) => setSkala((s) => batas(s + delta)), []);

  if (!file.signed_url || gagal) {
    return (
      <div className="glass grid min-h-64 place-items-center rounded-xl p-6 text-center text-sm text-muted-foreground">
        <div className="space-y-3">
          <ImageOff aria-hidden className="mx-auto size-7" />
          <p>Foto tidak dapat dimuat. Tautan foto berlaku singkat dan mungkin sudah kedaluwarsa.</p>
          {onMuatUlang && (
            <Button size="sm" variant="outline" className="bg-white/70" onClick={onMuatUlang}>
              Muat ulang foto
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-9 bg-white/70"
          aria-label="Perkecil"
          disabled={skala <= MIN}
          onClick={() => zoom(-LANGKAH)}
        >
          <ZoomOut />
        </Button>
        <span
          className="w-12 text-center text-xs tabular-nums text-muted-foreground"
          aria-live="polite"
        >
          {Math.round(skala * 100)}%
        </span>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-9 bg-white/70"
          aria-label="Perbesar"
          disabled={skala >= MAX}
          onClick={() => zoom(LANGKAH)}
        >
          <ZoomIn />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-9 bg-white/70"
          aria-label="Putar 90 derajat"
          onClick={() => setPutar((p) => (p + 90) % 360)}
        >
          <RotateCw />
        </Button>
        {(skala !== 1 || putar !== 0) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-9"
            onClick={() => {
              setSkala(1);
              setPutar(0);
            }}
          >
            Setel ulang
          </Button>
        )}
      </div>
      <div
        ref={viewport}
        data-testid="viewport-foto"
        className={cn(
          "max-h-[62vh] min-h-48 overflow-auto rounded-xl border border-border bg-black/5",
          skala > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
        )}
        onPointerDown={(e) => {
          const el = viewport.current;
          if (!el) return;
          seret.current = {
            x: e.clientX,
            y: e.clientY,
            kiri: el.scrollLeft,
            atas: el.scrollTop,
            pindah: false,
          };
        }}
        onPointerMove={(e) => {
          const el = viewport.current;
          const s = seret.current;
          if (!el || !s || e.buttons === 0) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) s.pindah = true;
          if (s.pindah) {
            el.scrollLeft = s.kiri - dx;
            el.scrollTop = s.atas - dy;
          }
        }}
        onPointerUp={() => {
          const s = seret.current;
          seret.current = null;
          if (s && !s.pindah) setSkala((v) => (v > 1 ? 1 : 2));
        }}
        onPointerLeave={() => {
          seret.current = null;
        }}
      >
        <div className="relative mx-auto" style={{ width: kotakW, height: kotakH }}>
          <img
            src={file.signed_url}
            alt={`Foto POD halaman ${file.halaman}`}
            draggable={false}
            onLoad={(e) =>
              setAsli({
                w: e.currentTarget.naturalWidth || 1,
                h: e.currentTarget.naturalHeight || 1,
              })
            }
            onError={() => setUrlGagal(file.signed_url)}
            className="absolute left-1/2 top-1/2 max-w-none select-none"
            style={{
              width: w,
              height: h,
              transform: `translate(-50%, -50%) rotate(${putar}deg)`,
            }}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Klik foto atau gulir untuk zoom. Seret untuk menggeser saat diperbesar.
      </p>
    </div>
  );
}
