import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { MODE_LABEL, modeEfektif, simpanPengaturan, type Pengaturan } from "@/lib/pesan";
import { errorMessage, formatWib } from "@/lib/session";

/**
 * Mode pesan dengan penjelasan dan konfirmasi. Beralih ke `langsung` ditolak server selama
 * penyedia WhatsApp/SMS belum dikonfigurasi (`penyedia_siap`, hanya bisa diatur server), jadi
 * tombol konfirmasi dimatikan dan alasannya ditampilkan.
 */
export function ModePesan({ data }: { data: Pengaturan }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const setelan = data["mode_pesan"] === "langsung" ? "langsung" : "simulasi";
  const efektif = modeEfektif(data);
  const penyediaSiap = data["penyedia_siap"] === true;
  const sejak =
    typeof data["pesan_langsung_sejak"] === "string" ? data["pesan_langsung_sejak"] : null;
  const tujuan = setelan === "simulasi" ? "langsung" : "simulasi";
  const fallback =
    typeof data["wa_fallback_minutes"] === "number" ? data["wa_fallback_minutes"] : 10;

  async function ubah() {
    setBusy(true);
    try {
      await simpanPengaturan(queryClient, "mode_pesan", tujuan);
      toast.success(
        tujuan === "langsung" ? "Mode langsung diaktifkan." : "Kembali ke mode simulasi.",
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="judul-mode" className="glass rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="judul-mode" className="text-base font-semibold text-navy">
            Mode pesan
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Menentukan apakah tautan, OTP, dan pengingat dikirim ke sopir sungguhan.
          </p>
        </div>
        <StatusBadge tone={MODE_LABEL[efektif].tone} className="h-7 px-2.5 text-sm">
          Mode saat ini: {MODE_LABEL[efektif].label}
        </StatusBadge>
      </div>

      <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
        <div className="glass-row rounded-xl p-3">
          <dt className="font-medium">Simulasi</dt>
          <dd className="mt-1 text-muted-foreground">
            Pesan hanya dibuat untuk resi contoh dan masuk Kotak keluar simulasi, tidak dikirim ke
            nomor mana pun. Resi asli tidak mendapat pesan sama sekali; tugas untuk staf tetap
            dibuat.
          </dd>
        </div>
        <div className="glass-row rounded-xl p-3">
          <dt className="font-medium">Langsung</dt>
          <dd className="mt-1 text-muted-foreground">
            Pesan untuk resi asli dikirim lewat WhatsApp, lalu SMS bila WhatsApp belum terkirim
            dalam {fallback} menit. Resi contoh tidak dikirim. Pengingat yang jatuh tempo sebelum
            mode ini aktif tidak dikirim susulan.
          </dd>
        </div>
      </dl>

      <div className="mt-3 space-y-1 text-sm">
        <p>
          Penyedia WhatsApp/SMS:{" "}
          <span className={penyediaSiap ? "text-success" : "font-medium text-warning"}>
            {penyediaSiap ? "sudah dikonfigurasi" : "belum dikonfigurasi"}
          </span>
        </p>
        {efektif === "ditahan" && (
          <p role="alert" className="text-destructive">
            Mode langsung dipilih tetapi penyedia belum siap: tidak ada pesan yang dibuat atau
            dikirim sampai penyedia siap atau mode dikembalikan ke simulasi.
          </p>
        )}
        {efektif === "langsung" && sejak && (
          <p className="text-muted-foreground">Langsung sejak {formatWib(sejak)}.</p>
        )}
      </div>

      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="glass-row mt-4" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Send />}
            {tujuan === "langsung" ? "Aktifkan mode langsung…" : "Kembali ke mode simulasi…"}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tujuan === "langsung" ? "Aktifkan mode langsung?" : "Kembali ke mode simulasi?"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {tujuan === "langsung" ? (
                  <>
                    <p>
                      Pesan akan dikirim ke nomor HP sopir dan koordinator vendor sungguhan untuk
                      resi asli. Resi contoh berhenti mendapat pesan simulasi.
                    </p>
                    {!penyediaSiap && (
                      <p className="font-medium text-destructive">
                        Penyedia WhatsApp/SMS belum dikonfigurasi di server, jadi mode langsung
                        belum bisa diaktifkan.
                      </p>
                    )}
                  </>
                ) : (
                  <p>
                    Pengiriman ke sopir sungguhan berhenti. Pesan hanya dibuat untuk resi contoh dan
                    masuk Kotak keluar simulasi.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={ubah} disabled={tujuan === "langsung" && !penyediaSiap}>
              {tujuan === "langsung" ? "Ya, aktifkan" : "Ya, kembali ke simulasi"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
