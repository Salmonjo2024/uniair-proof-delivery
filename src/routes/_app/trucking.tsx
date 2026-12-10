import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Antrean } from "@/components/trucking/antrean";
import { AksiPanel } from "@/components/trucking/aksi-panel";
import { PanelDetail, type RenderAksi } from "@/components/trucking/panel-detail";
import { Ringkasan } from "@/components/trucking/ringkasan";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { errorMessage, hasAnyRole, meQuery } from "@/lib/session";
import {
  antreanQuery,
  cariAntrean,
  FILTER_ANTREAN,
  FILTER_CHIPS,
  hitungFilter,
  urutkanAntrean,
  type FilterKey,
} from "@/lib/trucking";

export const Route = createFileRoute("/_app/trucking")({
  validateSearch: (search: Record<string, unknown>) => ({
    resi: typeof search["resi"] === "string" ? search["resi"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Trucking & POD — Uniair POD" },
      { name: "description", content: "Antrean verifikasi POD dan status kertas asli" },
    ],
  }),
  component: TruckingPage,
});

function TruckingPage() {
  const { data: me } = useQuery(meQuery());
  const antrean = useQuery(antreanQuery());
  const isMobile = useIsMobile();
  const navigate = useNavigate({ from: "/trucking" });
  const { resi } = Route.useSearch();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<FilterKey>("semua");

  // vendor_koordinator hanya melihat status: tanpa foto, tanpa kolom POD (RLS mengosongkannya).
  const isVendor =
    hasAnyRole(me, ["vendor_koordinator"]) &&
    !hasAnyRole(me, ["admin", "supervisor_cs", "cs", "admin_trucking"]);

  // Slot aksi panel detail: terima/tolak, pengecualian cap, kertas asli, tautan, ganti sopir, unggah.
  const aksi: RenderAksi = useCallback((ctx) => <AksiPanel ctx={ctx} me={me} />, [me]);

  const all = useMemo(() => antrean.data ?? [], [antrean.data]);
  const jumlah = useMemo(() => hitungFilter(all), [all]);
  const rows = useMemo(
    () => urutkanAntrean(cariAntrean(all.filter(FILTER_ANTREAN[filter].test), q)),
    [all, q, filter],
  );
  const dipilih = resi ? all.find((r) => r.id === resi) : undefined;

  function buka(id: string | undefined) {
    void navigate({ search: { resi: id } });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trucking & POD"
        description={
          antrean.data ? `${all.length} resi dalam antrean, paling mendesak di atas` : "Memuat…"
        }
      />

      <Ringkasan
        jumlah={jumlah}
        aktif={filter}
        onPilih={setFilter}
        sembunyikan={isVendor ? ["hari_ini", "pengecualian"] : []}
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Cari resi"
            placeholder="Cari resi, job, customer, sopir…"
            className="glass h-10 pl-9"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label="Saring status foto"
          className="glass flex gap-1 overflow-x-auto rounded-xl p-1"
        >
          {FILTER_CHIPS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-white/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-navy aria-pressed:text-navy-foreground aria-pressed:shadow-sm"
            >
              {FILTER_ANTREAN[key].label}
              <span className="rounded-full bg-black/5 px-1.5 text-xs tabular-nums [[aria-pressed=true]_&]:bg-white/20">
                {jumlah[key]}
              </span>
            </button>
          ))}
        </div>
      </div>

      {filter !== "semua" && !FILTER_CHIPS.includes(filter) && (
        <p className="text-sm text-muted-foreground">
          Saringan:{" "}
          <span className="font-medium text-foreground">{FILTER_ANTREAN[filter].label}</span> ·{" "}
          <button
            type="button"
            className="text-info underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setFilter("semua")}
          >
            Hapus saringan
          </button>
        </p>
      )}

      {antrean.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(antrean.error)}
        </p>
      )}

      {antrean.isLoading ? (
        <div className="glass grid place-items-center rounded-xl py-16 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : (
        <Antrean
          rows={rows}
          isMobile={isMobile}
          dipilih={resi ?? null}
          onBuka={(r) => buka(r.id)}
          kosong={
            q || filter !== "semua" ? "Tidak ada resi yang cocok." : "Belum ada resi dalam antrean."
          }
        />
      )}

      <PanelDetail
        row={dipilih}
        memuatRow={antrean.isLoading}
        open={!!resi}
        onOpenChange={(o) => {
          if (!o) buka(undefined);
        }}
        bolehLihatFoto={!isVendor}
        aksi={aksi}
      />
    </div>
  );
}
