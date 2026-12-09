import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, Loader2, ShieldQuestion, X } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/app/status-badge";
import { BuktiPengganti } from "@/components/trucking/bukti-pengganti";
import { Judul } from "@/components/trucking/umum";
import { useAksi } from "@/components/trucking/use-aksi";
import { supabase } from "@/integrations/supabase/client";
import { bolehPutuskan, unggahBukti, validasiPengajuan } from "@/lib/aksi-pod";
import { formatWib } from "@/lib/session";
import { prosesFoto } from "@/lib/sopir/image";
import {
  EXCEPTION_STATUS_LABEL,
  EXCEPTION_STATUS_TONE,
  type PengecualianRow,
  type PodDetailFoto,
} from "@/lib/trucking";

/**
 * Kartu pengecualian cap di panel aksi. Tiga keadaan untuk POD terbaru yang menunggu verifikasi:
 * - belum ada pengajuan (atau ditolak): CS/supervisor/admin bisa mengajukan;
 * - diajukan: supervisor_cs/admin (bukan pengaju) menyetujui atau menolak, yang lain melihat statusnya;
 * - disetujui: tidak ada aksi (dipakai di checklist poin c).
 */
export function PengecualianCap({
  shipmentId,
  pod,
  pengecualian,
  bolehAjukan,
  bolehPutuskan: bolehKeputusan,
  userId,
}: {
  shipmentId: string;
  pod: PodDetailFoto;
  pengecualian: PengecualianRow | null;
  bolehAjukan: boolean;
  /** Peran supervisor_cs atau admin. Pengaju sendiri tetap tidak boleh memutuskan. */
  bolehPutuskan: boolean;
  userId: string;
}) {
  if (pengecualian?.status === "disetujui") return null;

  if (pengecualian?.status === "diajukan") {
    const sendiri = !bolehPutuskan(
      { userId },
      { status: pengecualian.status, diajukan_oleh: pengecualian.diajukan_oleh },
    );
    return (
      <section aria-label="Pengecualian cap" className="glass space-y-2 rounded-xl p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Judul>Pengecualian cap</Judul>
          <StatusBadge tone={EXCEPTION_STATUS_TONE.diajukan}>
            {EXCEPTION_STATUS_LABEL.diajukan}
          </StatusBadge>
        </div>
        <p className="text-sm">
          <span className="text-muted-foreground">
            Diajukan {pengecualian.diajukan_nama ?? "—"}, {formatWib(pengecualian.created_at)}
          </span>
          <br />
          Alasan: {pengecualian.alasan}
        </p>
        {pengecualian.bukti_path && <BuktiPengganti exceptionId={pengecualian.id} />}
        {bolehKeputusan && !sendiri ? (
          <div className="flex flex-wrap gap-2">
            <KeputusanDialog shipmentId={shipmentId} e={pengecualian} setuju />
            <KeputusanDialog shipmentId={shipmentId} e={pengecualian} setuju={false} />
          </div>
        ) : bolehKeputusan ? (
          <p data-slot="pengaju-sendiri" className="text-xs text-muted-foreground">
            Anda yang mengajukan pengecualian ini. Keputusan harus dari supervisor lain.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">Menunggu keputusan supervisor_cs.</p>
        )}
      </section>
    );
  }

  if (!bolehAjukan) {
    return pod.cap_tidak_tersedia ? (
      <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
        Sopir melaporkan cap tidak tersedia. Menunggu CS mengajukan pengecualian cap.
      </p>
    ) : null;
  }

  return (
    <section aria-label="Pengecualian cap" className="glass space-y-2 rounded-xl p-3">
      <Judul>Pengecualian cap</Judul>
      {pengecualian?.status === "ditolak" && (
        <p className="text-xs text-muted-foreground">
          Pengajuan sebelumnya ditolak
          {pengecualian.catatan_keputusan ? `: ${pengecualian.catatan_keputusan}` : "."}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {pod.cap_tidak_tersedia
          ? "Ajukan pengecualian agar POD ini bisa diterima tanpa cap."
          : "Cap tidak ada atau tidak terbaca? Ajukan pengecualian ke supervisor_cs."}
      </p>
      <AjukanDialog shipmentId={shipmentId} podId={pod.id} versi={pod.versi} />
    </section>
  );
}

function AjukanDialog({
  shipmentId,
  podId,
  versi,
}: {
  shipmentId: string;
  podId: string;
  versi: number;
}) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [alasan, setAlasan] = useState("");
  const [bukti, setBukti] = useState<{ blob: Blob; url: string; nama: string } | null>(null);
  const [memproses, setMemproses] = useState(false);
  const [coba, setCoba] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const salah = validasiPengajuan(alasan, !!bukti);

  useEffect(() => {
    const url = bukti?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [bukti?.url]);

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      setAlasan("");
      setBukti(null);
      setCoba(false);
      setGalat(null);
    }
  }

  async function pilihFile(file: File | undefined) {
    if (!file) return;
    setMemproses(true);
    setGalat(null);
    try {
      const { blob } = await prosesFoto(file);
      setBukti({ blob, url: URL.createObjectURL(blob), nama: file.name });
    } catch {
      setGalat("File itu tidak bisa dibaca sebagai gambar. Pilih foto lain.");
    } finally {
      setMemproses(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function kirim() {
    setCoba(true);
    if (salah || !bukti) return;
    const blob = bukti.blob;
    const ok = await jalankan(async () => {
      const path = await unggahBukti(shipmentId, blob);
      const { error } = await supabase.rpc("ajukan_pengecualian_cap", {
        _pod_id: podId,
        _alasan: alasan.trim(),
        _bukti_path: path,
      });
      if (error) throw error;
    }, "Pengecualian cap diajukan ke supervisor.");
    if (ok) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-white/70">
          <ShieldQuestion />
          Ajukan pengecualian cap
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ajukan pengecualian cap (versi {versi})</DialogTitle>
          <DialogDescription>
            Supervisor_cs memutuskan setelah melihat alasan dan foto bukti pengganti. Pengajuan ini
            hanya berlaku untuk versi POD ini.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="kecuali-alasan">Alasan</Label>
            <Textarea
              id="kecuali-alasan"
              rows={3}
              maxLength={1000}
              value={alasan}
              onChange={(e) => setAlasan(e.target.value)}
              placeholder="Mis. customer tidak punya cap, ada surat pengganti"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="kecuali-foto">Foto bukti pengganti</Label>
            <input
              ref={inputRef}
              id="kecuali-foto"
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => void pilihFile(e.target.files?.[0])}
            />
            {bukti ? (
              <div className="flex items-center gap-3">
                <img
                  src={bukti.url}
                  alt="Pratinjau bukti pengganti"
                  className="h-20 w-20 rounded-md border border-border object-cover"
                />
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate">{bukti.nama}</p>
                  <button
                    type="button"
                    onClick={() => setBukti(null)}
                    className="inline-flex items-center gap-1 text-xs text-destructive hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X aria-hidden className="size-3" /> Ganti foto
                  </button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => inputRef.current?.click()}
                disabled={memproses}
              >
                {memproses ? <Loader2 className="animate-spin" /> : <ImagePlus />}
                Pilih foto
              </Button>
            )}
          </div>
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
            Ajukan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function KeputusanDialog({
  shipmentId,
  e,
  setuju,
}: {
  shipmentId: string;
  e: PengecualianRow;
  setuju: boolean;
}) {
  const { sibuk, galat, setGalat, jalankan } = useAksi(shipmentId);
  const [open, setOpen] = useState(false);
  const [catatan, setCatatan] = useState("");
  const [coba, setCoba] = useState(false);
  const perluCatatan = !setuju && !catatan.trim();

  function ubahOpen(o: boolean) {
    setOpen(o);
    if (o) {
      setCatatan("");
      setCoba(false);
      setGalat(null);
    }
  }

  async function kirim() {
    setCoba(true);
    if (perluCatatan) return;
    const ok = await jalankan(
      async () => {
        const { error } = await supabase.rpc("putuskan_pengecualian_cap", {
          _exception_id: e.id,
          _setuju: setuju,
          _catatan: catatan.trim(),
        });
        if (error) throw error;
      },
      setuju ? "Pengecualian cap disetujui." : "Pengecualian cap ditolak.",
    );
    if (ok) setOpen(false);
  }

  const judul = setuju ? "Setujui pengecualian cap" : "Tolak pengecualian cap";
  return (
    <Dialog open={open} onOpenChange={ubahOpen}>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={setuju ? "default" : "outline"}
          className={setuju ? undefined : "bg-white/70 text-destructive"}
        >
          {setuju ? <Check /> : <X />}
          {setuju ? "Setujui" : "Tolak"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{judul}</DialogTitle>
          <DialogDescription>
            Pengajuan {e.diajukan_nama ?? "CS"}: {e.alasan}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="putus-catatan">
            Catatan{" "}
            <span className="font-normal text-muted-foreground">
              {setuju ? "(opsional)" : "(wajib)"}
            </span>
          </Label>
          <Textarea
            id="putus-catatan"
            rows={3}
            maxLength={1000}
            value={catatan}
            onChange={(ev) => setCatatan(ev.target.value)}
          />
        </div>
        {coba && perluCatatan && (
          <p role="alert" className="text-sm text-destructive">
            Isi catatan alasan penolakan.
          </p>
        )}
        {galat && (
          <p role="alert" className="text-sm text-destructive">
            {galat}
          </p>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={sibuk}>
            Batal
          </Button>
          <Button variant={setuju ? "default" : "destructive"} onClick={kirim} disabled={sibuk}>
            {sibuk && <Loader2 className="animate-spin" />}
            {setuju ? "Setujui" : "Tolak pengajuan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
