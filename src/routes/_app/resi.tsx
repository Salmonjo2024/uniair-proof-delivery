import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronRight, Loader2, PackageSearch, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PageHeader } from "@/components/app/page-header";
import { RowTable, rowTd, rowTh, rowTr } from "@/components/app/row-table";
import { StatusBadge } from "@/components/app/status-badge";
import { AddShipmentDialog } from "@/components/resi/add-dialog";
import { ResiDetail } from "@/components/resi/detail-panel";
import { ImportDialog } from "@/components/resi/import-dialog";
import { MarkArrivedButton } from "@/components/resi/mark-arrived";
import { TautanDialog } from "@/components/resi/tautan-dialog";
import { useMediaQuery } from "@/hooks/use-media-query";
import { errorMessage, formatWib, hasAnyRole, meQuery } from "@/lib/session";
import {
  ORIGINAL_STATUS_LABEL,
  ORIGINAL_STATUS_TONE,
  PHOTO_STATUS_LABEL,
  PHOTO_STATUS_TONE,
  shipmentsQuery,
  type ShipmentRow,
} from "@/lib/shipments";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/resi")({
  // `?resi=<no resi>` membuka panel detail, jadi tautan ke satu resi bisa dibagikan.
  validateSearch: (search: Record<string, unknown>): { resi?: string } => {
    const resi = search["resi"];
    return typeof resi === "string" && resi ? { resi } : {};
  },
  head: () => ({
    meta: [
      { title: "Data Resi — Uniair POD" },
      { name: "description", content: "Daftar resi dan impor data" },
    ],
  }),
  component: ResiPage,
});

type Filter = "semua" | "belum_tiba" | "belum_unggah" | "menunggu" | "ditolak";

const FILTERS: { key: Filter; label: string; test: (s: ShipmentRow) => boolean }[] = [
  { key: "semua", label: "Semua", test: () => true },
  { key: "belum_tiba", label: "Belum tiba", test: (s) => !s.arrival_at },
  {
    key: "belum_unggah",
    label: "Belum diunggah",
    test: (s) => !!s.arrival_at && s.photo_status === "BELUM_DIUNGGAH",
  },
  {
    key: "menunggu",
    label: "Menunggu verifikasi",
    test: (s) => s.photo_status === "MENUNGGU_VERIFIKASI",
  },
  { key: "ditolak", label: "Ditolak", test: (s) => s.photo_status === "DITOLAK" },
];

type Aksi = { canManage: boolean; canLink: boolean; isAdmin: boolean };

function ResiPage() {
  const { data: me } = useQuery(meQuery());
  const shipments = useQuery(shipmentsQuery());
  // Tabel butuh ~1200px; di bawah itu kartu, supaya tidak ada tabel yang harus digeser ke samping.
  const tampilTabel = useMediaQuery("(min-width: 1280px)");
  const { resi: selectedResi } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("semua");
  const aksi: Aksi = {
    canManage: hasAnyRole(me, ["admin", "admin_trucking"]),
    canLink: hasAnyRole(me, ["admin", "admin_trucking", "supervisor_cs", "cs"]),
    isAdmin: hasAnyRole(me, ["admin"]),
  };

  const all = useMemo(() => shipments.data ?? [], [shipments.data]);
  const counts = useMemo(
    () =>
      Object.fromEntries(FILTERS.map((f) => [f.key, all.filter(f.test).length])) as Record<
        Filter,
        number
      >,
    [all],
  );
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const test = FILTERS.find((f) => f.key === filter)!.test;
    return all.filter(
      (s) =>
        test(s) &&
        (!needle ||
          [s.no_resi, s.no_ti, s.no_job, s.customer, s.driver?.nama, s.vendor?.nama]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(needle))),
    );
  }, [all, q, filter]);
  const selected = selectedResi ? all.find((s) => s.no_resi === selectedResi) : undefined;
  const tutup = () => navigate({ search: {}, replace: true });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data Resi"
        description={shipments.data ? `${all.length} resi yang dapat Anda lihat` : "Memuat…"}
        actions={
          aksi.canManage && (
            <>
              <AddShipmentDialog />
              <ImportDialog />
            </>
          )
        }
      />

      {shipments.data && <Ringkasan all={all} />}

      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="relative w-full xl:max-w-sm">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Cari resi"
            placeholder="Cari no resi, job, customer, sopir…"
            className="h-11 rounded-xl border-white bg-white/90 pl-10 shadow-[0_1px_2px_oklch(0.27_0.08_262/0.08),0_8px_24px_-12px_oklch(0.27_0.08_262/0.25)] placeholder:text-muted-foreground focus-visible:bg-white"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label="Saring status"
          className="glass grid grid-cols-2 gap-1 rounded-xl p-1 sm:flex sm:flex-wrap sm:self-start"
        >
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
              className="flex h-10 shrink-0 items-center justify-between gap-2 rounded-lg px-3.5 first:col-span-2 sm:h-9 sm:justify-start text-sm text-muted-foreground transition-colors not-aria-pressed:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-white/90 aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_oklch(0.2_0.02_260/0.08)]"
            >
              {f.label}
              <span className="tabular-nums text-muted-foreground">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {shipments.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(shipments.error)}
        </p>
      )}

      {shipments.isLoading ? (
        <div className="glass grid place-items-center rounded-2xl py-16 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : rows.length === 0 ? (
        <div className="glass rounded-2xl px-6 py-14 text-center">
          <PackageSearch aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
          <p className="mt-3 text-sm text-muted-foreground">
            {q || filter !== "semua" ? "Tidak ada resi yang cocok." : "Belum ada resi."}
          </p>
        </div>
      ) : !tampilTabel ? (
        <ul className="grid gap-2 md:grid-cols-2">
          {rows.map((s) => (
            <ShipmentItem key={s.id} s={s} aksi={aksi} />
          ))}
        </ul>
      ) : (
        <ResiTable rows={rows} aksi={aksi} selected={selectedResi} />
      )}

      <Sheet open={!!selected} onOpenChange={(open) => !open && tutup()}>
        <SheetContent className="w-full border-white/60 bg-white/60 backdrop-blur-2xl backdrop-saturate-150 overflow-y-auto border-l-0 p-4 sm:max-w-md sm:p-5">
          {selected && (
            <>
              <SheetHeader className="mb-3 pr-8 text-left">
                <SheetTitle className="text-base text-navy">Detail resi</SheetTitle>
                <SheetDescription>{selected.customer}</SheetDescription>
              </SheetHeader>
              <ResiDetail
                s={selected}
                canLink={aksi.canLink}
                canManage={aksi.canManage}
                isAdmin={aksi.isAdmin}
              />
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** Tiga angka yang tidak diulang oleh tab saring: total, foto diterima, kertas asli di kantor. */
function Ringkasan({ all }: { all: ShipmentRow[] }) {
  const total = all.length;
  const fotoDiterima = all.filter((s) => s.photo_status === "DITERIMA").length;
  const asliDiKantor = all.filter((s) => s.original_status === "DITERIMA_KANTOR").length;
  const items = [
    { label: "Total resi", value: total, of: null },
    { label: "Foto POD diterima", value: fotoDiterima, of: total },
    { label: "Kertas asli di kantor", value: asliDiKantor, of: total },
  ];
  return (
    <dl className="glass grid grid-cols-3 divide-x divide-border/70 rounded-2xl py-4">
      {items.map((it) => (
        <div key={it.label} className="px-4 sm:px-6">
          <dt className="text-xs text-muted-foreground sm:text-sm">{it.label}</dt>
          <dd className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl">
              {it.value}
            </span>
            {it.of !== null && (
              <span className="text-sm tabular-nums text-muted-foreground">dari {it.of}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Tabel desktop: tiap baris adalah kartu putih di atas sumur abu; klik baris membuka detail. */
function ResiTable({
  rows,
  aksi,
  selected,
}: {
  rows: ShipmentRow[];
  aksi: Aksi;
  selected: string | undefined;
}) {
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <RowTable>
      <thead>
        <tr>
          <th className={rowTh}>No resi</th>
          <th className={rowTh}>Customer</th>
          <th className={cn(rowTh, "text-right")}>Koli</th>
          <th className={rowTh}>Sopir</th>
          <th className={rowTh}>CS</th>
          <th className={rowTh}>Tiba</th>
          <th className={rowTh}>Status</th>
          <th className={rowTh}>
            <span className="sr-only">Aksi</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr
            key={s.id}
            data-resi={s.no_resi}
            data-selected={selected === s.no_resi || undefined}
            onClick={(e) => {
              // Klik pada tombol/tautan di baris, atau di dialog yang dirender lewat portal
              // (event React tetap menggelembung ke sini), tidak ikut membuka detail.
              const t = e.target as HTMLElement;
              if (!e.currentTarget.contains(t) || t.closest("a,button")) return;
              navigate({ search: { resi: s.no_resi } });
            }}
            className={cn(rowTr, "cursor-pointer data-selected:[&>td]:bg-primary/[0.06]")}
          >
            <td className={cn(rowTd, "max-w-64")}>
              <ResiLink s={s} />
              <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                {s.no_ti ?? "—"} · {s.no_job ?? "—"}
              </div>
            </td>
            <td className={cn(rowTd, "min-w-48 max-w-64")}>
              <div className="truncate font-medium" title={s.customer}>
                {s.customer}
              </div>
              <div className="truncate text-xs text-muted-foreground" title={s.alamat}>
                {s.alamat}
              </div>
            </td>
            <td className={cn(rowTd, "text-right tabular-nums")}>{s.jumlah_koli}</td>
            <td className={cn(rowTd, "whitespace-nowrap")}>
              {s.driver ? (
                <>
                  <div>{s.driver.nama}</div>
                  <div className="text-xs text-muted-foreground">{s.vendor?.nama ?? "Uniair"}</div>
                </>
              ) : (
                <span className="text-muted-foreground">Belum ada sopir</span>
              )}
            </td>
            <td className={cn(rowTd, "whitespace-nowrap")}>
              {s.cs?.nama || s.cs?.email || <span className="text-muted-foreground">—</span>}
            </td>
            <td className={cn(rowTd, "whitespace-nowrap tabular-nums")}>
              {s.arrival_at ? (
                <WaktuDuaBaris iso={s.arrival_at} />
              ) : aksi.canManage ? (
                <MarkArrivedButton shipment={s} />
              ) : (
                <span className="text-muted-foreground">Belum tiba</span>
              )}
            </td>
            <td className={rowTd}>
              <div className="flex flex-col items-start gap-1">
                <StatusBadges s={s} />
              </div>
            </td>
            <td className={cn(rowTd, "w-0 whitespace-nowrap text-right")}>
              {aksi.canLink && s.photo_status !== "DITERIMA" && (
                <TautanDialog shipment={s} isAdmin={aksi.isAdmin} />
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </RowTable>
  );
}

/** "08 Des 2026" di atas "22.43 WIB": kolom Tiba jadi sempit tanpa memotong teks. */
function WaktuDuaBaris({ iso }: { iso: string }) {
  const [tanggal, jam] = formatWib(iso).split(", ");
  return (
    <>
      <div>{tanggal}</div>
      {jam && <div className="text-xs text-muted-foreground">{jam}</div>}
    </>
  );
}

/** No resi sebagai tautan sungguhan ke `?resi=`, supaya bisa dibuka lewat keyboard atau tab baru. */
function ResiLink({ s }: { s: ShipmentRow }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Link
        to="/resi"
        search={{ resi: s.no_resi }}
        translate="no"
        className="min-w-0 break-all rounded font-mono text-xs font-semibold text-navy hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {s.no_resi}
      </Link>
      {s.is_sample && (
        <span className="flex-none whitespace-nowrap rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground">
          contoh
        </span>
      )}
    </span>
  );
}

function StatusBadges({ s }: { s: ShipmentRow }) {
  return (
    <>
      <StatusBadge tone={PHOTO_STATUS_TONE[s.photo_status]}>
        Foto: {PHOTO_STATUS_LABEL[s.photo_status]}
      </StatusBadge>
      <StatusBadge tone={ORIGINAL_STATUS_TONE[s.original_status]}>
        {ORIGINAL_STATUS_LABEL[s.original_status]}
      </StatusBadge>
    </>
  );
}

/** Kartu resi di HP: ketuk bagian atas untuk detail, aksi tetap di bawah. */
function ShipmentItem({ s, aksi }: { s: ShipmentRow; aksi: Aksi }) {
  const showLink = aksi.canLink && s.photo_status !== "DITERIMA";
  const showArrive = aksi.canManage && !s.arrival_at;
  return (
    <li data-resi={s.no_resi} className="glass rounded-2xl">
      <Link
        to="/resi"
        search={{ resi: s.no_resi }}
        className="block space-y-2 rounded-2xl px-4 pb-3 pt-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <span translate="no" className="font-mono text-xs font-semibold text-navy">
              {s.no_resi}
            </span>
            {s.is_sample && (
              <span className="rounded-md bg-muted px-1.5 text-[11px] text-muted-foreground">
                contoh
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
            {s.jumlah_koli} koli
            <ChevronRight aria-hidden className="size-4" />
          </span>
        </div>
        <div className="min-w-0">
          <div className="truncate font-medium">{s.customer}</div>
          <div className="truncate text-sm text-muted-foreground">{s.alamat}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <StatusBadges s={s} />
        </div>
        <p className="text-xs text-muted-foreground">
          {s.driver ? `${s.driver.nama} · ${s.vendor?.nama ?? "Uniair"}` : "Belum ada sopir"}
          <br />
          <span className="tabular-nums">
            {s.arrival_at ? `Tiba ${formatWib(s.arrival_at)}` : "Belum tiba"}
          </span>
          {" · CS: "}
          {s.cs?.nama || s.cs?.email || "—"}
        </p>
      </Link>
      {(showLink || showArrive) && (
        <div className="flex gap-2 px-4 pb-4">
          {showLink && (
            <TautanDialog shipment={s} isAdmin={aksi.isAdmin} triggerClassName="h-11 flex-1" />
          )}
          {showArrive && <MarkArrivedButton shipment={s} className="h-11 flex-1" />}
        </div>
      )}
    </li>
  );
}
