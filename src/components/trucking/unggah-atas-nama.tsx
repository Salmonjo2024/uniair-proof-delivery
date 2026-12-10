import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAksi } from "@/components/trucking/use-aksi";
import { kirimAtasNama, MAKS_HALAMAN, validasiUnggahAtasNama } from "@/lib/aksi-pod";
import { prosesFoto } from "@/lib/sopir/image";

type Halaman = { id: string; blob: Blob; url: string; nama: string; peringatan: string[] };

/**
 * Staf mengunggah POD atas nama sopir (maks. 10 halaman, dikompres seperti di HP sopir). Sumber
 * tercatat `atas_nama_sopir` dan pengunggahnya adalah staf yang masuk. Satu `client_submission_id`
 * dipakai untuk semua percobaan, jadi mengulang setelah gagal tidak membuat kiriman ganda.
 */
export function UnggahAtasNama({ shipmentId, noResi }: { shipmentId: string; noResi: string }) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [kiriman, setKiriman] = useState(() => crypto.randomUUID());
  const [halaman, setHalaman] = useState<Halaman[]>([]);
  const [penerima, setPenerima] = useState("");
  const [catatan, setCatatan] = useState("");
  const [tanpaCap, setTanpaCap] = useState(false);
  const [alasan, setAlasan] = useState("");
  const [memproses, setMemproses] = useState(false);
  const [terunggah, setTerunggah] = useState(0);
  const [coba, setCoba] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string[]>([]);
  const salah = validasiUnggahAtasNama({
    jumlahFoto: halaman.length,
    penerima,
    tanpaCap,
    alasanTanpaCap: alasan,
  });

  useEffect(
    () => () => {
      for (const u of urlRef.current) URL.revokeObjectURL(u);
    },
    [],
  );

  function lepas(daftar: Halaman[]) {
    for (const h of daftar) URL.revokeObjectURL(h.url);
    urlRef.current = urlRef.current.filter((u) => !daftar.some((h) => h.url === u));
  }

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      lepas(halaman);
      setKiriman(crypto.randomUUID());
      setHalaman([]);
      setPenerima("");
      setCatatan("");
      setTanpaCap(false);
      setAlasan("");
      setTerunggah(0);
      setCoba(false);
      setGalat(null);
    }
  }

  async function tambahFile(files: FileList | null) {
    if (!files?.length) return;
    setMemproses(true);
    setGalat(null);
    const baru: Halaman[] = [];
    const sisa = MAKS_HALAMAN - halaman.length;
    let dilewati = 0;
    try {
      for (const f of Array.from(files)) {
        if (baru.length >= sisa) {
          dilewati++;
          continue;
        }
        try {
          const { blob, peringatan } = await prosesFoto(f);
          const url = URL.createObjectURL(blob);
          urlRef.current.push(url);
          baru.push({ id: crypto.randomUUID(), blob, url, nama: f.name, peringatan });
        } catch {
          dilewati++;
        }
      }
      setHalaman((h) => [...h, ...baru]);
      if (dilewati > 0) {
        setGalat(
          `${dilewati} file tidak dipakai (bukan gambar yang bisa dibaca, atau melebihi ${MAKS_HALAMAN} halaman).`,
        );
      }
    } finally {
      setMemproses(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function hapus(h: Halaman) {
    lepas([h]);
    setHalaman((x) => x.filter((y) => y.id !== h.id));
  }

  async function kirim() {
    setCoba(true);
    if (salah) return;
    const ok = await jalankan(async () => {
      setTerunggah(0);
      await kirimAtasNama(
        {
          shipmentId,
          kiriman,
          halaman: halaman.map((h) => ({ blob: h.blob, peringatan: h.peringatan })),
          namaPenerima: penerima,
          catatan,
          tanpaCap,
          alasanTanpaCap: alasan,
        },
        setTerunggah,
      );
    }, "POD diunggah atas nama sopir. Menunggu verifikasi.");
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-white/70">
          <Upload />
          Unggah atas nama sopir
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Unggah POD atas nama sopir</DialogTitle>
          <DialogDescription>
            Resi {noResi}. Foto dicatat sebagai &quot;diunggah staf atas nama sopir&quot; beserta
            nama Anda, lalu masuk antrean verifikasi.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="atas-foto">Foto POD (maks. {MAKS_HALAMAN} halaman)</Label>
            <input
              ref={inputRef}
              id="atas-foto"
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={(e) => void tambahFile(e.target.files)}
            />
            {halaman.length > 0 && (
              <ul className="grid grid-cols-4 gap-2">
                {halaman.map((h, i) => (
                  <li key={h.id} className="relative" data-halaman={i + 1}>
                    <img
                      src={h.url}
                      alt={`Halaman ${i + 1}`}
                      className="aspect-[3/4] w-full rounded-md border border-border object-cover"
                    />
                    <span className="absolute bottom-1 left-1 rounded bg-navy/80 px-1.5 text-[11px] text-navy-foreground">
                      {i + 1}
                      {h.peringatan.length > 0 ? ` · ${h.peringatan.join(", ")}` : ""}
                    </span>
                    <button
                      type="button"
                      aria-label={`Hapus halaman ${i + 1}`}
                      onClick={() => hapus(h)}
                      disabled={sibuk}
                      className="absolute right-1 top-1 grid size-6 place-items-center rounded-full bg-white/90 text-destructive shadow hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => inputRef.current?.click()}
              disabled={memproses || sibuk || halaman.length >= MAKS_HALAMAN}
            >
              {memproses ? <Loader2 className="animate-spin" /> : <ImagePlus />}
              {halaman.length ? "Tambah foto" : "Pilih foto"}
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="atas-penerima">Nama penerima (di customer)</Label>
            <Input
              id="atas-penerima"
              maxLength={120}
              value={penerima}
              onChange={(e) => setPenerima(e.target.value)}
            />
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">Cap</legend>
            <div className="flex items-center gap-2 text-sm">
              <input
                id="atas-cap-ada"
                type="radio"
                name="atas-cap"
                checked={!tanpaCap}
                onChange={() => setTanpaCap(false)}
              />
              <Label htmlFor="atas-cap-ada" className="font-normal">
                POD sudah ditandatangani dan dicap
              </Label>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <input
                id="atas-cap-tidak"
                type="radio"
                name="atas-cap"
                checked={tanpaCap}
                onChange={() => setTanpaCap(true)}
              />
              <Label htmlFor="atas-cap-tidak" className="font-normal">
                Customer tidak bisa memberi cap
              </Label>
            </div>
            {tanpaCap && (
              <Textarea
                aria-label="Alasan cap tidak tersedia"
                rows={2}
                maxLength={500}
                placeholder="Alasan cap tidak tersedia"
                value={alasan}
                onChange={(e) => setAlasan(e.target.value)}
              />
            )}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor="atas-catatan">
              Catatan <span className="font-normal text-muted-foreground">(opsional)</span>
            </Label>
            <Textarea
              id="atas-catatan"
              rows={2}
              maxLength={1000}
              value={catatan}
              onChange={(e) => setCatatan(e.target.value)}
              placeholder="Mis. barang kurang atau rusak"
            />
          </div>
          {sibuk && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Mengunggah halaman {Math.min(terunggah + 1, halaman.length)} dari {halaman.length}…
            </p>
          )}
          {coba && salah && (
            <p role="alert" className="text-sm text-destructive">
              {salah}
            </p>
          )}
          {galat && (
            <p role="alert" className="text-sm text-destructive">
              {galat}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={sibuk}>
            Batal
          </Button>
          <Button onClick={kirim} disabled={sibuk || memproses}>
            {sibuk && <Loader2 className="animate-spin" />}
            Kirim POD
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
