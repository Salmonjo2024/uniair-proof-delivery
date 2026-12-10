import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CONTOH_PRATINJAU,
  isiPratinjau,
  MAKS_TEMPLAT,
  periksaTemplat,
  simpanTemplat,
  TEMPLAT_INFO,
  templatQuery,
  type Templat,
} from "@/lib/pesan";
import { errorMessage, formatWib } from "@/lib/session";
import { cn } from "@/lib/utils";

/** Ubah isi templat pesan (supervisor_cs dan admin) dengan daftar placeholder dan pratinjau. */
export function TemplatPesan({ simulasi }: { simulasi: boolean }) {
  const templat = useQuery(templatQuery());

  return (
    <section aria-labelledby="judul-templat" className="space-y-3">
      <div className="glass rounded-2xl p-4 sm:p-5">
        <h2 id="judul-templat" className="text-base font-semibold text-navy">
          Templat pesan
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Teks yang dikirim ke sopir dan koordinator vendor. Tulis placeholder persis seperti di
          daftar, termasuk kurung kurawal. Pratinjau memakai data contoh fiktif. Templat WhatsApp
          resmi juga perlu disetujui Meta sebelum mode langsung dipakai.
        </p>
      </div>
      {templat.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(templat.error)}
        </p>
      )}
      {templat.isLoading ? (
        <div className="glass grid place-items-center rounded-2xl py-12 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {templat.data?.map((t) => (
            <KartuTemplat key={`${t.kode}:${t.updated_at}`} t={t} simulasi={simulasi} />
          ))}
        </ul>
      )}
    </section>
  );
}

function KartuTemplat({ t, simulasi }: { t: Templat; simulasi: boolean }) {
  const queryClient = useQueryClient();
  // Kunci kartu memuat updated_at, jadi isian kembali ke nilai server setelah tersimpan.
  const [isi, setIsi] = useState(t.isi);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const info = TEMPLAT_INFO[t.kode];
  const galat = periksaTemplat(isi, t);
  const berubah = isi.trim() !== t.isi;
  const id = `templat-${t.kode}`;

  function sisipkan(p: string) {
    const el = area.current;
    const token = `{${p}}`;
    if (!el) {
      setIsi((v) => v + token);
      return;
    }
    const a = el.selectionStart ?? isi.length;
    const b = el.selectionEnd ?? isi.length;
    setIsi(isi.slice(0, a) + token + isi.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  }

  async function simpan(e: React.FormEvent) {
    e.preventDefault();
    if (galat || !berubah) return;
    setBusy(true);
    try {
      await simpanTemplat(queryClient, t.kode, isi);
      toast.success(`Templat "${info?.nama ?? t.kode}" disimpan.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="glass min-w-0 rounded-2xl p-4 sm:p-5" data-templat={t.kode}>
      <form onSubmit={simpan} className="space-y-3">
        <div>
          <Label htmlFor={id} className="text-sm font-semibold">
            {info?.nama ?? t.kode}
          </Label>
          <p className="text-xs text-muted-foreground">
            <code className="font-mono">{t.kode}</code>
            {info && <> · {info.kapan}</>}
          </p>
        </div>

        <div>
          <Textarea
            ref={area}
            id={id}
            rows={4}
            maxLength={MAKS_TEMPLAT + 50}
            value={isi}
            onChange={(e) => setIsi(e.target.value)}
            aria-invalid={!!galat}
            aria-describedby={`${id}-ph ${id}-galat`}
            className="bg-white/90"
          />
          <div className="mt-1 flex justify-between gap-2 text-xs">
            <span
              id={`${id}-galat`}
              role={galat ? "alert" : undefined}
              className="text-destructive"
            >
              {galat}
            </span>
            <span
              className={cn(
                "flex-none tabular-nums text-muted-foreground",
                isi.trim().length > MAKS_TEMPLAT && "text-destructive",
              )}
            >
              {isi.trim().length}/{MAKS_TEMPLAT}
            </span>
          </div>
        </div>

        <div id={`${id}-ph`}>
          <p className="text-xs text-muted-foreground">
            Placeholder yang tersedia (klik untuk menyisipkan):
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {t.placeholder.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => sisipkan(p)}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-white/80 px-2 font-mono text-xs transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Sisipkan {${p}}${t.wajib.includes(p) ? " (wajib)" : ""}`}
              >
                {`{${p}}`}
                {t.wajib.includes(p) && (
                  <span className="font-sans font-medium text-warning">wajib</span>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-white/70 p-3">
          <p className="text-xs font-medium text-muted-foreground">
            Pratinjau{simulasi ? " (mode simulasi)" : ""}
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm" data-pratinjau>
            {isiPratinjau(isi, t.placeholder, CONTOH_PRATINJAU, simulasi)}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Diubah {formatWib(t.updated_at)}</span>
          <div className="flex gap-2">
            {berubah && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setIsi(t.isi)}>
                <RotateCcw />
                Batalkan
              </Button>
            )}
            <Button type="submit" size="sm" disabled={!berubah || !!galat || busy}>
              {busy ? <Loader2 className="animate-spin" /> : <Save />}
              Simpan
            </Button>
          </div>
        </div>
      </form>
    </li>
  );
}
