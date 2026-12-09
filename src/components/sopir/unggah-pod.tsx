import { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  ImagePlus,
  Loader2,
  MapPin,
  RotateCcw,
  Send,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ResiSopir } from "@/lib/sopir/api";
import { prosesFoto } from "@/lib/sopir/image";
import { ISIAN_KOSONG, store, type Foto, type Isian } from "@/lib/sopir/store";
import { Kartu } from "./shell";

export const MAKS_HALAMAN = 10;

const LABEL_PERINGATAN = { buram: "Mungkin buram", gelap: "Terlalu gelap" } as const;

export function KartuResi({ resi }: { resi: ResiSopir }) {
  return (
    <Kartu className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-sm font-semibold text-navy">{resi.no_resi}</span>
        <span className="rounded-full bg-navy/10 px-2.5 py-0.5 text-sm font-medium text-navy">
          {resi.jumlah_koli} koli
        </span>
      </div>
      <div>
        <div className="text-base font-semibold">{resi.penerima}</div>
        <div className="text-sm text-muted-foreground">{resi.alamat}</div>
      </div>
      <div className="text-sm text-muted-foreground">
        Pengangkut: <span className="text-foreground">{resi.vendor ?? "Uniair"}</span>
      </div>
    </Kartu>
  );
}

function useObjectUrls(foto: Foto[]) {
  const urls = useMemo(() => new Map(foto.map((f) => [f.id, URL.createObjectURL(f.blob)])), [foto]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return urls;
}

/** Layar "Unggah POD". Draf foto dan isian disimpan otomatis di IndexedDB. */
export function UnggahPod({
  token,
  onKirim,
}: {
  token: string;
  onKirim: (foto: Foto[], isian: Isian) => Promise<void>;
}) {
  const [foto, setFoto] = useState<Foto[]>([]);
  const [isian, setIsian] = useState<Isian>(ISIAN_KOSONG);
  const [siap, setSiap] = useState(false);
  const [memproses, setMemproses] = useState(false);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [lihat, setLihat] = useState<number | null>(null);
  const [lokasiStatus, setLokasiStatus] = useState<"belum" | "meminta" | "ditolak">("belum");
  const [mengirim, setMengirim] = useState(false);
  const kameraRef = useRef<HTMLInputElement>(null);
  const galeriRef = useRef<HTMLInputElement>(null);
  const gantiRef = useRef<number | null>(null);
  const urls = useObjectUrls(foto);

  // Muat draf yang tersimpan (misalnya setelah offline, sesi habis, atau halaman dimuat ulang).
  useEffect(() => {
    store.getDraf(token).then((d) => {
      if (d) {
        setFoto(d.foto);
        setIsian({ ...ISIAN_KOSONG, ...d.isian });
      }
      setSiap(true);
    });
  }, [token]);

  useEffect(() => {
    if (!siap) return;
    const id = setTimeout(() => {
      void store.putDraf({ token, foto, isian, diubah: Date.now() });
    }, 300);
    return () => clearTimeout(id);
  }, [token, foto, isian, siap]);

  const ubah = (p: Partial<Isian>) => setIsian((v) => ({ ...v, ...p }));

  async function tambahFile(files: FileList | null, sumber: Foto["sumber"]) {
    if (!files?.length) return;
    const ganti = gantiRef.current;
    gantiRef.current = null;
    setMemproses(true);
    setGalat((g) => ({ ...g, foto: "" }));
    try {
      const daftar = Array.from(files).slice(0, ganti !== null ? 1 : MAKS_HALAMAN - foto.length);
      const baru: Foto[] = [];
      for (const f of daftar) {
        const hasil = await prosesFoto(f);
        baru.push({ id: crypto.randomUUID(), sumber, ...hasil });
      }
      setFoto((lama) =>
        ganti !== null
          ? lama.map((x, i) => (i === ganti ? baru[0]! : x))
          : [...lama, ...baru].slice(0, MAKS_HALAMAN),
      );
    } catch {
      setGalat((g) => ({ ...g, foto: "Foto tidak bisa dibaca. Coba ambil ulang." }));
    } finally {
      setMemproses(false);
      if (kameraRef.current) kameraRef.current.value = "";
      if (galeriRef.current) galeriRef.current.value = "";
    }
  }

  function ulangi(i: number) {
    gantiRef.current = i;
    kameraRef.current?.click();
  }

  function mintaLokasi() {
    if (!("geolocation" in navigator)) return setLokasiStatus("ditolak");
    setLokasiStatus("meminta");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        ubah({
          lokasi: {
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            akurasi: Math.round(p.coords.accuracy),
          },
        });
        setLokasiStatus("belum");
      },
      () => setLokasiStatus("ditolak"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }

  function periksa(): boolean {
    const g: Record<string, string> = {};
    if (foto.length === 0) g["foto"] = "Ambil minimal 1 foto POD.";
    if (!isian.nama_penerima.trim()) g["nama"] = "Isi nama penerima.";
    if (!isian.cap_ok && !isian.cap_tidak_tersedia) {
      g["cap"] =
        'Centang "POD sudah ditandatangani dan dicap" atau pilih "Customer tidak bisa memberi cap".';
    }
    if (isian.cap_tidak_tersedia && !isian.alasan_tanpa_cap.trim()) {
      g["alasan"] = "Tulis alasan customer tidak bisa memberi cap.";
    }
    setGalat(g);
    return Object.keys(g).length === 0;
  }

  async function kirim() {
    setKonfirmasi(false);
    setMengirim(true);
    try {
      await onKirim(foto, isian);
      setFoto([]);
      setIsian(ISIAN_KOSONG);
    } finally {
      setMengirim(false);
    }
  }

  function tekanKirim() {
    if (!periksa()) return;
    if (foto.some((f) => f.peringatan.length > 0)) setKonfirmasi(true);
    else void kirim();
  }

  const adaPeringatan = foto.some((f) => f.peringatan.length > 0);

  return (
    <div className="space-y-4">
      <Kartu className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold text-navy">Foto POD</h2>
          <span className="text-sm text-muted-foreground">
            {foto.length}/{MAKS_HALAMAN} halaman
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Foto seluruh lembar POD yang sudah ditandatangani dan dicap. Pastikan tulisan terbaca.
        </p>

        <input
          ref={kameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          aria-label="Ambil foto POD"
          onChange={(e) => tambahFile(e.target.files, "kamera")}
        />
        <input
          ref={galeriRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          aria-label="Pilih foto dari galeri"
          onChange={(e) => tambahFile(e.target.files, "galeri")}
        />

        {foto.length > 0 && (
          <ol className="grid grid-cols-3 gap-2">
            {foto.map((f, i) => (
              <li key={f.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => setLihat(i)}
                  className="relative block aspect-[3/4] w-full overflow-hidden rounded-lg border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Lihat halaman ${i + 1}`}
                >
                  <img src={urls.get(f.id)} alt="" className="size-full object-cover" />
                  <span className="absolute left-1 top-1 rounded bg-navy/85 px-1.5 text-xs font-semibold text-white">
                    {i + 1}
                  </span>
                  {f.sumber === "galeri" && (
                    <span className="absolute right-1 top-1 rounded bg-white/90 px-1.5 text-[11px] text-navy">
                      galeri
                    </span>
                  )}
                </button>
                {f.peringatan.length > 0 && (
                  <p className="flex items-center gap-1 text-xs font-medium text-warning">
                    <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
                    {f.peringatan.map((p) => LABEL_PERINGATAN[p]).join(", ")}
                  </p>
                )}
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 flex-1 bg-white/70 px-0"
                    onClick={() => ulangi(i)}
                    aria-label={`Ulangi foto halaman ${i + 1}`}
                  >
                    <RotateCcw />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 flex-1 bg-white/70 px-0 text-destructive hover:text-destructive"
                    onClick={() => setFoto((l) => l.filter((x) => x.id !== f.id))}
                    aria-label={`Hapus foto halaman ${i + 1}`}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}

        <Button
          type="button"
          className="h-14 w-full text-base"
          onClick={() => kameraRef.current?.click()}
          disabled={memproses || foto.length >= MAKS_HALAMAN}
        >
          {memproses ? <Loader2 className="animate-spin" /> : <Camera className="size-5" />}
          {foto.length === 0 ? "Ambil foto POD" : "Ambil halaman berikutnya"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-12 w-full bg-white/70"
          onClick={() => galeriRef.current?.click()}
          disabled={memproses || foto.length >= MAKS_HALAMAN}
        >
          <ImagePlus />
          Pilih dari galeri
        </Button>
        {galat["foto"] && (
          <p role="alert" className="text-sm text-destructive">
            {galat["foto"]}
          </p>
        )}
      </Kartu>

      <Kartu className="space-y-4">
        <h2 className="text-base font-semibold text-navy">Data penerimaan</h2>
        <div className="space-y-1.5">
          <Label htmlFor="nama-penerima">
            Nama penerima <span className="text-destructive">*</span>
          </Label>
          <Input
            id="nama-penerima"
            className="h-12 bg-white text-base"
            autoComplete="off"
            maxLength={120}
            value={isian.nama_penerima}
            onChange={(e) => ubah({ nama_penerima: e.target.value })}
            aria-invalid={!!galat["nama"]}
          />
          {galat["nama"] && <p className="text-sm text-destructive">{galat["nama"]}</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="catatan">Catatan barang kurang atau rusak (opsional)</Label>
          <Textarea
            id="catatan"
            className="min-h-20 bg-white text-base"
            maxLength={1000}
            value={isian.catatan}
            onChange={(e) => ubah({ catatan: e.target.value })}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="sr-only">Tanda tangan dan cap</legend>
          <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border bg-white/70 p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
              checked={isian.cap_ok}
              onChange={(e) =>
                ubah({
                  cap_ok: e.target.checked,
                  cap_tidak_tersedia: e.target.checked ? false : isian.cap_tidak_tersedia,
                })
              }
            />
            <span className="text-sm font-medium">
              POD sudah ditandatangani dan dicap perusahaan penerima
            </span>
          </label>
          <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border bg-white/70 p-3 has-[:checked]:border-warning has-[:checked]:bg-warning/5">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-[var(--warning)]"
              checked={isian.cap_tidak_tersedia}
              onChange={(e) =>
                ubah({
                  cap_tidak_tersedia: e.target.checked,
                  cap_ok: e.target.checked ? false : isian.cap_ok,
                })
              }
            />
            <span className="text-sm">
              <span className="font-medium">Customer tidak bisa memberi cap</span>
              <span className="block text-muted-foreground">
                Kiriman akan diperiksa supervisor CS.
              </span>
            </span>
          </label>
          {galat["cap"] && <p className="text-sm text-destructive">{galat["cap"]}</p>}
          {isian.cap_tidak_tersedia && (
            <div className="space-y-1.5">
              <Label htmlFor="alasan-cap">
                Alasan tidak ada cap <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="alasan-cap"
                className="min-h-20 bg-white text-base"
                maxLength={500}
                value={isian.alasan_tanpa_cap}
                onChange={(e) => ubah({ alasan_tanpa_cap: e.target.value })}
                aria-invalid={!!galat["alasan"]}
              />
              {galat["alasan"] && <p className="text-sm text-destructive">{galat["alasan"]}</p>}
            </div>
          )}
        </fieldset>
      </Kartu>

      <Kartu className="space-y-3">
        <div className="flex items-start gap-3">
          <MapPin aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
          <div className="text-sm">
            <h2 className="font-semibold text-navy">Lokasi (opsional)</h2>
            <p className="text-muted-foreground">
              Lokasi membantu CS memastikan POD diambil di alamat penerima. Anda tetap bisa mengirim
              tanpa lokasi.
            </p>
          </div>
        </div>
        {isian.lokasi ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
            <span>Lokasi tersimpan (akurasi ±{isian.lokasi.akurasi ?? "?"} m)</span>
            <button
              type="button"
              className="grid size-10 place-items-center rounded-md hover:bg-success/10"
              onClick={() => ubah({ lokasi: null })}
              aria-label="Hapus lokasi"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full bg-white/70"
              onClick={mintaLokasi}
              disabled={lokasiStatus === "meminta"}
            >
              {lokasiStatus === "meminta" ? <Loader2 className="animate-spin" /> : <MapPin />}
              Bagikan lokasi
            </Button>
            {lokasiStatus === "ditolak" && (
              <p className="text-sm text-muted-foreground">
                Lokasi tidak tersedia atau izin ditolak. Tidak apa-apa, POD tetap bisa dikirim.
              </p>
            )}
          </>
        )}
      </Kartu>

      <details className="glass rounded-2xl p-4 text-sm">
        <summary className="min-h-6 font-medium text-navy">Pemberitahuan data pribadi</summary>
        <p className="mt-2 text-muted-foreground">
          Saat mengirim POD, Uniair memproses foto dokumen (termasuk tanda tangan dan cap), nama
          penerima, nomor HP Anda, dan lokasi bila Anda izinkan. Data ini hanya dipakai untuk
          memverifikasi pengiriman dan penagihan, hanya dapat dilihat petugas Uniair yang berwenang,
          dan disimpan sesuai kebijakan retensi Uniair.
        </p>
      </details>

      <Button
        type="button"
        className="h-14 w-full text-base"
        onClick={tekanKirim}
        disabled={mengirim || memproses || !siap}
      >
        {mengirim ? <Loader2 className="animate-spin" /> : <Send className="size-5" />}
        Kirim POD
      </Button>
      {Object.values(galat).some(Boolean) && (
        <p role="alert" className="text-center text-sm text-destructive">
          Periksa lagi isian yang ditandai.
        </p>
      )}

      <AlertDialog open={konfirmasi} onOpenChange={setKonfirmasi}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Foto mungkin kurang jelas</AlertDialogTitle>
            <AlertDialogDescription>
              {adaPeringatan &&
                `Halaman ${foto
                  .map((f, i) => (f.peringatan.length ? i + 1 : null))
                  .filter(Boolean)
                  .join(", ")} mungkin buram atau gelap. CS bisa menolak POD yang tidak terbaca.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-12">Foto ulang</AlertDialogCancel>
            <AlertDialogAction className="h-12" onClick={() => void kirim()}>
              Tetap kirim
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {lihat !== null && foto[lihat] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pratinjau halaman ${lihat + 1}`}
          className="fixed inset-0 z-50 flex flex-col bg-black/90"
        >
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <span className="font-medium">Halaman {lihat + 1}</span>
            <button
              type="button"
              className="grid size-12 place-items-center rounded-full hover:bg-white/10"
              onClick={() => setLihat(null)}
              aria-label="Tutup pratinjau"
              autoFocus
            >
              <X />
            </button>
          </div>
          <img
            src={urls.get(foto[lihat]!.id)}
            alt={`POD halaman ${lihat + 1}`}
            className="min-h-0 flex-1 object-contain"
          />
        </div>
      )}
    </div>
  );
}
