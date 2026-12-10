import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronRight, ListChecks, Loader2, Search } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { RowTable, rowTd, rowTh, rowTr } from "@/components/app/row-table";
import { StatusBadge } from "@/components/app/status-badge";
import { Input } from "@/components/ui/input";
import { useMediaQuery } from "@/hooks/use-media-query";
import { errorMessage, formatWib, meQuery, type Me } from "@/lib/session";
import {
  bolehLihatSemua,
  labelJenis,
  labelPenerima,
  saringTugas,
  tugasQuery,
  type Cakupan,
  type StatusTugas,
  type TugasRow,
} from "@/lib/tugas";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/tugas")({
  validateSearch: (search: Record<string, unknown>): { status?: StatusTugas } =>
    search["status"] === "selesai" ? { status: "selesai" } : {},
  head: () => ({
    meta: [
      { title: "Tugas — Uniair POD" },
      { name: "description", content: "Tugas dari pengingat dan eskalasi POD" },
    ],
  }),
  component: TugasPage,
});

const chip =
  "flex h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 text-sm text-muted-foreground transition-colors not-aria-pressed:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-white/90 aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_oklch(0.2_0.02_260/0.08)]";

function TugasPage() {
  const { data: me } = useQuery(meQuery());
  const { status = "terbuka" } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const tugas = useQuery(tugasQuery(status));
  const lihatSemua = bolehLihatSemua(me);
  const [cakupan, setCakupan] = useState<Cakupan>("saya");
  const [q, setQ] = useState("");
  const tampilTabel = useMediaQuery("(min-width: 1024px)");

  const nama = useMemo(() => tugas.data?.nama ?? {}, [tugas.data]);
  const rows = useMemo(
    () => saringTugas(tugas.data?.rows ?? [], me, lihatSemua ? cakupan : "saya", q),
    [tugas.data, me, lihatSemua, cakupan, q],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Tugas"
        description="Dibuat otomatis oleh penjadwal dan tertutup sendiri saat kondisinya terpenuhi."
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Cari tugas"
            placeholder="Cari resi, customer, jenis tugas…"
            className="h-11 rounded-xl border-white bg-white/90 pl-10 placeholder:text-muted-foreground focus-visible:bg-white"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <div
            role="group"
            aria-label="Saring status tugas"
            className="glass flex gap-1 rounded-xl p-1"
          >
            {(["terbuka", "selesai"] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                className={chip}
                onClick={() =>
                  navigate({ search: s === "selesai" ? { status: s } : {}, replace: true })
                }
              >
                {s === "terbuka" ? "Terbuka" : "Selesai"}
              </button>
            ))}
          </div>
          {lihatSemua && (
            <div
              role="group"
              aria-label="Cakupan tugas"
              className="glass flex gap-1 rounded-xl p-1"
            >
              {(["saya", "semua"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={cakupan === c}
                  className={chip}
                  onClick={() => setCakupan(c)}
                >
                  {c === "saya" ? "Untuk saya" : "Semua tugas"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {tugas.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(tugas.error)}
        </p>
      )}

      {tugas.isLoading ? (
        <div className="glass grid place-items-center rounded-2xl py-16 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : rows.length === 0 ? (
        <div className="glass rounded-2xl px-6 py-14 text-center">
          <ListChecks aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
          <p className="mt-3 text-sm text-muted-foreground">
            {q
              ? "Tidak ada tugas yang cocok."
              : status === "terbuka"
                ? "Tidak ada tugas terbuka."
                : "Belum ada tugas selesai."}
          </p>
        </div>
      ) : tampilTabel ? (
        <RowTable>
          <thead>
            <tr>
              <th className={rowTh}>Tugas</th>
              <th className={rowTh}>Resi</th>
              <th className={rowTh}>Untuk</th>
              <th className={rowTh}>{status === "terbuka" ? "Dibuat" : "Selesai"}</th>
              <th className={rowTh}>Status</th>
              <th className={rowTh}>
                <span className="sr-only">Buka</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={rowTr} data-tugas={t.jenis}>
                <td className={rowTd}>
                  <div className="font-medium">{labelJenis(t.jenis).label}</div>
                  <div className="text-xs text-muted-foreground">
                    {labelJenis(t.jenis).keterangan}
                  </div>
                </td>
                <td className={rowTd}>
                  <div className="font-medium">{t.shipment?.no_resi ?? "-"}</div>
                  <div className="text-xs text-muted-foreground">{t.shipment?.customer}</div>
                </td>
                <td className={rowTd}>{labelPenerima(t, me, nama)}</td>
                <td className={cn(rowTd, "whitespace-nowrap text-muted-foreground")}>
                  {formatWib(status === "terbuka" ? t.created_at : t.closed_at)}
                </td>
                <td className={rowTd}>
                  <StatusTugasBadge t={t} />
                </td>
                <td className={cn(rowTd, "text-right")}>
                  <TautanResi t={t} />
                </td>
              </tr>
            ))}
          </tbody>
        </RowTable>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {rows.map((t) => (
            <KartuTugas key={t.id} t={t} me={me} nama={nama} status={status} />
          ))}
        </ul>
      )}
    </div>
  );
}

function StatusTugasBadge({ t }: { t: TugasRow }) {
  return t.status === "terbuka" ? (
    <StatusBadge tone={labelJenis(t.jenis).tone}>Terbuka</StatusBadge>
  ) : (
    <StatusBadge tone="success">Selesai</StatusBadge>
  );
}

/** Tautan ke resi di Trucking & POD (panel detail terbuka lewat `?resi=<id>`). */
function TautanResi({ t, className }: { t: TugasRow; className?: string }) {
  if (!t.shipment_id) return null;
  return (
    <Link
      to="/trucking"
      search={{ resi: t.shipment_id }}
      className={cn(
        "inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-md px-2 text-sm font-medium text-info underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      aria-label={`Buka resi ${t.shipment?.no_resi ?? ""} di Trucking & POD`}
    >
      Buka resi
      <ChevronRight aria-hidden className="size-4" />
    </Link>
  );
}

function KartuTugas({
  t,
  me,
  nama,
  status,
}: {
  t: TugasRow;
  me: Me | null | undefined;
  nama: Record<string, string>;
  status: StatusTugas;
}) {
  return (
    <li className="glass min-w-0 rounded-2xl p-4" data-tugas={t.jenis}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">{labelJenis(t.jenis).label}</div>
          <div className="break-words text-sm">
            {t.shipment?.no_resi ?? "-"}{" "}
            <span className="text-muted-foreground">· {t.shipment?.customer}</span>
          </div>
        </div>
        <StatusTugasBadge t={t} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{labelJenis(t.jenis).keterangan}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Untuk {labelPenerima(t, me, nama)} ·{" "}
          {formatWib(status === "terbuka" ? t.created_at : t.closed_at)}
        </span>
        <TautanResi t={t} className="-mr-2" />
      </div>
    </li>
  );
}
