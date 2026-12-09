import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Link2Off, Loader2, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OtpGate } from "@/components/sopir/otp-gate";
import { Kartu, SopirShell } from "@/components/sopir/shell";
import { AntreanKiriman, StatusPod } from "@/components/sopir/status-pod";
import { fmt } from "@/lib/sopir/format";
import { KartuResi, UnggahPod } from "@/components/sopir/unggah-pod";
import { sopirApi, SopirError, type ResiSopir } from "@/lib/sopir/api";
import { prosesAntrean } from "@/lib/sopir/pengirim";
import {
  bacaSesi,
  hapusSesi,
  simpanSesi,
  store,
  TERAKHIR_KEY,
  type Foto,
  type Isian,
  type Kiriman,
} from "@/lib/sopir/store";
import { daftarkanServiceWorker } from "@/lib/sopir/sw";

// Halaman publik sopir. Tidak ada akun: tautan + OTP. Semua data lewat Edge Function `sopir`.
export const Route = createFileRoute("/p/$token")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Unggah POD — Uniair" },
      { name: "description", content: "Unggah foto POD untuk Uniair" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "referrer", content: "no-referrer" },
      { name: "theme-color", content: "#1b2a55" },
    ],
    links: [
      { rel: "manifest", href: "/sopir.webmanifest" },
      { rel: "apple-touch-icon", href: "/sopir-icon-192.png" },
    ],
  }),
  component: SopirPage,
});

type Tahap =
  | { k: "memuat" }
  | { k: "tidak_berlaku"; pesan: string }
  | { k: "offline" }
  | { k: "otp"; tujuan?: string; sesiHabis?: boolean }
  | { k: "siap" };

const CACHE_KEY = (token: string) => `uniair-sopir:resi:${token}`;

function bacaCacheResi(token: string): ResiSopir | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY(token)) ?? "null") as ResiSopir | null;
  } catch {
    return null;
  }
}

function SopirPage() {
  const { token } = Route.useParams();
  const [tahap, setTahap] = useState<Tahap>({ k: "memuat" });
  const [sesi, setSesi] = useState<string | null>(() => bacaSesi(token));
  const [resi, setResi] = useState<ResiSopir | null>(() => bacaCacheResi(token));
  const [online, setOnline] = useState(() => navigator.onLine);
  const [antrean, setAntrean] = useState<Kiriman[]>([]);
  const [tab, setTab] = useState<"unggah" | "status">("unggah");
  const [memuatStatus, setMemuatStatus] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [terkirim, setTerkirim] = useState<Kiriman | null>(null);
  const sesiRef = useRef(sesi);
  sesiRef.current = sesi;

  useEffect(() => {
    localStorage.setItem(TERAKHIR_KEY, token);
    daftarkanServiceWorker();
  }, [token]);

  const muatAntrean = useCallback(
    async () => setAntrean(await store.daftarKiriman(token)),
    [token],
  );

  const mintaOtp = useCallback(
    async (sesiHabis = false) => {
      try {
        const { tujuan } = await sopirApi.buka(token);
        setTahap({ k: "otp", tujuan, sesiHabis });
      } catch (e) {
        if (e instanceof SopirError && e.kode === "tautan_tidak_berlaku") {
          setTahap({ k: "tidak_berlaku", pesan: e.message });
        } else {
          setTahap({ k: "offline" });
        }
      }
    },
    [token],
  );

  const sesiBerakhir = useCallback(() => {
    hapusSesi(token);
    setSesi(null);
    void mintaOtp(true);
  }, [token, mintaOtp]);

  const muatStatus = useCallback(
    async (s: string) => {
      setMemuatStatus(true);
      try {
        const { resi } = await sopirApi.status(s);
        setResi(resi);
        localStorage.setItem(CACHE_KEY(token), JSON.stringify(resi));
        setTahap({ k: "siap" });
        if (!resi.boleh_unggah) setTab("status");
      } catch (e) {
        if (e instanceof SopirError && e.kode === "sesi_habis") sesiBerakhir();
        else setTahap(bacaCacheResi(token) ? { k: "siap" } : { k: "offline" });
      } finally {
        setMemuatStatus(false);
      }
    },
    [token, sesiBerakhir],
  );

  const kirimAntrean = useCallback(
    async (s: string | null = sesiRef.current) => {
      setMengirim(true);
      try {
        const { perluOtp } = await prosesAntrean(token, s, (k) => {
          setAntrean((a) => a.map((x) => (x.id === k.id ? k : x)));
          if (k.status === "terkirim") setTerkirim(k);
        });
        await muatAntrean();
        if (perluOtp && s) sesiBerakhir();
        else if (s && navigator.onLine) await muatStatus(s);
      } finally {
        setMengirim(false);
      }
    },
    [token, muatAntrean, muatStatus, sesiBerakhir],
  );

  // Awal: muat antrean lokal, lalu status (bila ada sesi) atau minta OTP.
  useEffect(() => {
    void muatAntrean();
    if (sesi) void muatStatus(sesi).then(() => kirimAntrean(sesi));
    else void mintaOtp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // Kirim ulang otomatis saat sinyal kembali, dan berkala selama masih ada antrean.
  useEffect(() => {
    const on = () => {
      setOnline(true);
      if (sesiRef.current) void kirimAntrean();
      else void mintaOtp(true);
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [kirimAntrean, mintaOtp]);

  const adaAntrean = antrean.some((k) => k.status === "antre");
  useEffect(() => {
    if (!adaAntrean || !sesi) return;
    const id = setInterval(() => navigator.onLine && void kirimAntrean(), 20000);
    return () => clearInterval(id);
  }, [adaAntrean, sesi, kirimAntrean]);

  function masuk(s: string, expiresAt: string) {
    simpanSesi(token, s, expiresAt);
    setSesi(s);
    void muatStatus(s).then(() => kirimAntrean(s));
  }

  async function kirimPod(foto: Foto[], isian: Isian) {
    const k: Kiriman = {
      id: crypto.randomUUID(),
      token,
      foto,
      isian,
      terunggah: [],
      dibuat: Date.now(),
      status: "antre",
    };
    // Simpan dulu ke HP, baru kirim: bila sinyal putus, kiriman tetap ada dan dikirim ulang
    // dengan ID yang sama.
    await store.putKiriman(k);
    await store.hapusDraf(token);
    setAntrean((a) => [...a, k]);
    setTab("status");
    window.scrollTo({ top: 0 });
    if (navigator.onLine) void kirimAntrean();
  }

  const tertunda = antrean.filter((k) => k.status !== "terkirim");

  return (
    <SopirShell online={online}>
      {tahap.k === "memuat" && (
        <div className="grid place-items-center py-24 text-muted-foreground">
          <Loader2 className="size-8 animate-spin" aria-label="Memuat" />
        </div>
      )}

      {tahap.k === "tidak_berlaku" && (
        <Kartu className="space-y-3 text-center">
          <Link2Off aria-hidden className="mx-auto size-10 text-muted-foreground" />
          <h1 className="text-lg font-semibold text-navy">Tautan tidak berlaku</h1>
          <p className="text-sm text-muted-foreground">{tahap.pesan}</p>
        </Kartu>
      )}

      {tahap.k === "offline" && (
        <Kartu className="space-y-3 text-center">
          <WifiOff aria-hidden className="mx-auto size-10 text-muted-foreground" />
          <h1 className="text-lg font-semibold text-navy">Tidak ada sinyal</h1>
          <p className="text-sm text-muted-foreground">
            Halaman akan dilanjutkan saat sinyal kembali. Foto yang sudah diambil tetap tersimpan.
          </p>
          <Button className="h-12 w-full" onClick={() => (sesi ? muatStatus(sesi) : mintaOtp())}>
            Coba lagi
          </Button>
        </Kartu>
      )}

      {(tahap.k === "otp" || tahap.k === "offline") && tertunda.length > 0 && (
        <AntreanKiriman antrean={antrean} mengirim={mengirim} onCobaLagi={() => kirimAntrean()} />
      )}

      {tahap.k === "otp" && (
        <OtpGate token={token} tujuan={tahap.tujuan} sesiHabis={tahap.sesiHabis} onMasuk={masuk} />
      )}

      {tahap.k === "siap" && resi && (
        <>
          <KartuResi resi={resi} />

          <AntreanKiriman antrean={antrean} mengirim={mengirim} onCobaLagi={() => kirimAntrean()} />

          {terkirim && tertunda.length === 0 && (
            <Kartu className="flex items-start gap-3 border-success/30 bg-success/10">
              <CheckCircle2 aria-hidden className="mt-0.5 size-6 shrink-0 text-success" />
              <div>
                <p className="font-semibold text-success">POD terkirim</p>
                <p className="text-sm">
                  Diterima server {fmt(terkirim.uploaded_at)}. CS Uniair akan memeriksanya.
                </p>
              </div>
            </Kartu>
          )}

          <div
            role="tablist"
            aria-label="Menu sopir"
            className="grid grid-cols-2 gap-1 rounded-xl bg-black/[0.045] p-1"
          >
            {(
              [
                ["unggah", "Unggah POD"],
                ["status", "Status POD"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className="h-12 rounded-lg text-[15px] font-medium text-muted-foreground transition-colors not-aria-selected:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-card aria-selected:text-foreground aria-selected:shadow-[0_1px_2px_oklch(0.2_0.02_260/0.08)]"
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "unggah" &&
            (resi.boleh_unggah ? (
              <UnggahPod token={token} onKirim={kirimPod} />
            ) : (
              <Kartu className="text-sm">
                {resi.photo_status === "MENUNGGU_VERIFIKASI"
                  ? "POD sudah terkirim dan sedang diperiksa CS. Anda akan diberi tahu bila perlu unggah ulang."
                  : "POD untuk resi ini sudah diterima. Terima kasih."}
              </Kartu>
            ))}

          {tab === "status" && (
            <StatusPod
              resi={resi}
              memuat={memuatStatus}
              onMuatUlang={() => sesi && muatStatus(sesi)}
              onUnggahUlang={() => setTab("unggah")}
            />
          )}
        </>
      )}
    </SopirShell>
  );
}
