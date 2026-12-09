import { useEffect, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { pesanGalatFungsi } from "@/lib/trucking";

/** Tautan bukti berumur 300 detik; dibuang sedikit lebih awal. */
export const BUKTI_UMUR_MS = 280_000;

/** Tombol "Lihat bukti pengganti" yang meminta tautan bertanda tangan, lalu menampilkan gambarnya. */
export function BuktiPengganti({ exceptionId }: { exceptionId: string }) {
  const [bukti, setBukti] = useState<{ url: string | null; galat: string | null; muat: boolean }>({
    url: null,
    galat: null,
    muat: false,
  });

  // Tautan bukti berlaku 300 detik. Sebelum habis (atau bila gambar gagal dimuat) tautan dibuang
  // dan tombol untuk meminta tautan baru muncul lagi.
  useEffect(() => {
    if (!bukti.url) return;
    const t = setTimeout(
      () => setBukti({ url: null, galat: "Tautan bukti sudah kedaluwarsa.", muat: false }),
      BUKTI_UMUR_MS,
    );
    return () => clearTimeout(t);
  }, [bukti.url]);

  async function lihatBukti() {
    setBukti({ url: null, galat: null, muat: true });
    const { data, error } = await supabase.functions.invoke("pod-staf?aksi=bukti_url", {
      body: { exception_id: exceptionId },
    });
    if (error) {
      setBukti({ url: null, galat: await pesanGalatFungsi(error), muat: false });
      return;
    }
    setBukti({ url: (data as { signed_url: string }).signed_url, galat: null, muat: false });
  }

  return (
    <div className="space-y-1.5">
      {bukti.url ? (
        <a href={bukti.url} target="_blank" rel="noreferrer" className="block">
          <img
            src={bukti.url}
            alt="Bukti pengganti cap"
            className="max-h-48 rounded-md border border-border"
            onError={() =>
              setBukti({
                url: null,
                galat: "Bukti tidak dapat dimuat atau tautannya kedaluwarsa.",
                muat: false,
              })
            }
          />
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-info">
            Buka ukuran penuh <ExternalLink aria-hidden className="size-3" />
          </span>
        </a>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className="bg-white/70"
          disabled={bukti.muat}
          onClick={lihatBukti}
        >
          {bukti.muat && <Loader2 className="animate-spin" />}
          {bukti.galat ? "Muat ulang bukti" : "Lihat bukti pengganti"}
        </Button>
      )}
      {bukti.galat && (
        <p role="alert" className="text-xs text-destructive">
          {bukti.galat}
        </p>
      )}
    </div>
  );
}
