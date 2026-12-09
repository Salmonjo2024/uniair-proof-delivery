import { useEffect, useState } from "react";
import { Loader2, MessageSquareText, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { sopirApi, SopirError } from "@/lib/sopir/api";
import { Kartu } from "./shell";

/** Layar OTP: sopir meminta kode, lalu memasukkan 6 digit. Sesi sopir berlaku 24 jam. */
export function OtpGate({
  token,
  tujuan,
  sesiHabis,
  onMasuk,
}: {
  token: string;
  tujuan?: string | undefined;
  sesiHabis?: boolean | undefined;
  onMasuk: (sesi: string, expiresAt: string) => void;
}) {
  const [terkirimKe, setTerkirimKe] = useState<string | null>(null);
  const [kode, setKode] = useState("");
  const [busy, setBusy] = useState(false);
  const [pesan, setPesan] = useState<string | null>(null);
  const [tunggu, setTunggu] = useState(0);

  useEffect(() => {
    if (tunggu <= 0) return;
    const id = setTimeout(() => setTunggu((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [tunggu]);

  async function kirimKode() {
    setBusy(true);
    setPesan(null);
    try {
      const r = await sopirApi.kirimOtp(token);
      setTerkirimKe(r.tujuan);
      setKode("");
      setTunggu(60);
    } catch (e) {
      setPesan(e instanceof SopirError ? e.message : "Gagal mengirim kode.");
    } finally {
      setBusy(false);
    }
  }

  async function cek(nilai: string) {
    if (nilai.length !== 6) return;
    setBusy(true);
    setPesan(null);
    try {
      const r = await sopirApi.cekOtp(token, nilai);
      onMasuk(r.sesi, r.expires_at);
    } catch (e) {
      setKode("");
      if (e instanceof SopirError) {
        setPesan(e.sisa !== undefined ? `${e.message} Sisa ${e.sisa} kali coba.` : e.message);
        if (e.kode === "terlalu_banyak" || e.kode === "kode_kedaluwarsa") setTerkirimKe(null);
      } else {
        setPesan("Gagal memeriksa kode.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Kartu className="space-y-5">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck aria-hidden className="size-6" />
        </span>
        <div>
          <h1 className="text-lg font-semibold text-navy">Masukkan kode</h1>
          <p className="text-sm text-muted-foreground">
            {sesiHabis
              ? "Sesi Anda berakhir. Foto yang sudah diambil tetap tersimpan di HP."
              : "Untuk keamanan, kami kirim kode 6 digit ke WhatsApp Anda."}
          </p>
        </div>
      </div>

      {!terkirimKe ? (
        <Button className="h-12 w-full text-base" onClick={kirimKode} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <MessageSquareText />}
          Kirim kode{tujuan ? ` ke ${tujuan}` : ""}
        </Button>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            Kode dikirim ke <span className="font-medium">{terkirimKe}</span>. Berlaku 5 menit.
          </p>
          <InputOTP
            maxLength={6}
            value={kode}
            onChange={setKode}
            onComplete={cek}
            disabled={busy}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="^[0-9]*$"
            aria-label="Kode 6 digit"
            containerClassName="justify-center"
          >
            <InputOTPGroup className="gap-2">
              {Array.from({ length: 6 }, (_, i) => (
                <InputOTPSlot
                  key={i}
                  index={i}
                  className="h-14 w-11 rounded-lg border bg-white text-xl font-semibold first:rounded-lg last:rounded-lg"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <Button
            className="h-12 w-full text-base"
            onClick={() => cek(kode)}
            disabled={busy || kode.length !== 6}
          >
            {busy && <Loader2 className="animate-spin" />}
            Masuk
          </Button>
          <Button
            variant="ghost"
            className="h-12 w-full"
            onClick={kirimKode}
            disabled={busy || tunggu > 0}
          >
            {tunggu > 0 ? `Kirim ulang kode (${tunggu} dtk)` : "Kirim ulang kode"}
          </Button>
        </div>
      )}

      {pesan && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {pesan}
        </p>
      )}
    </Kartu>
  );
}
