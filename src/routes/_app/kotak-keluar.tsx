import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Inbox, Loader2, Search } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { RowTable, rowTd, rowTh, rowTr } from "@/components/app/row-table";
import { StatusBadge } from "@/components/app/status-badge";
import { Input } from "@/components/ui/input";
import { useMediaQuery } from "@/hooks/use-media-query";
import {
  kotakKeluarQuery,
  saringPesan,
  STATUS_PESAN,
  TEMPLAT_INFO,
  type MessageStatus,
  type PesanKeluar,
} from "@/lib/pesan";
import { errorMessage, formatWib, hasAnyRole, meQuery } from "@/lib/session";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/kotak-keluar")({
  head: () => ({
    meta: [
      { title: "Kotak keluar simulasi — Uniair POD" },
      { name: "description", content: "Pesan simulasi untuk resi contoh" },
    ],
  }),
  component: KotakKeluarPage,
});

const FILTER: (MessageStatus | "semua")[] = ["semua", "antre", "terkirim", "gagal"];

function KotakKeluarPage() {
  const { data: me } = useQuery(meQuery());
  const isAdmin = hasAnyRole(me, ["admin"]);
  // RLS messages_outbox hanya untuk admin; peran lain tidak perlu memanggil query.
  const pesan = useQuery({ ...kotakKeluarQuery(), enabled: isAdmin });
  const [status, setStatus] = useState<MessageStatus | "semua">("semua");
  const [q, setQ] = useState("");
  const tampilTabel = useMediaQuery("(min-width: 1024px)");

  const all = useMemo(() => pesan.data ?? [], [pesan.data]);
  const rows = useMemo(() => saringPesan(all, status, q), [all, status, q]);
  const jumlah = useMemo(
    () =>
      Object.fromEntries(FILTER.map((s) => [s, saringPesan(all, s, "").length])) as Record<
        (typeof FILTER)[number],
        number
      >,
    [all],
  );

  if (!isAdmin) {
    return (
      <div className="space-y-5">
        <PageHeader title="Kotak keluar simulasi" />
        <div className="glass rounded-2xl p-6 text-sm text-muted-foreground">
          Halaman ini hanya untuk admin.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Kotak keluar simulasi"
        description="Pesan saluran simulasi untuk resi contoh. Tidak ada yang dikirim ke nomor sungguhan."
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Cari pesan"
            placeholder="Cari resi, nomor, templat, isi…"
            className="h-11 rounded-xl border-white bg-white/90 pl-10 placeholder:text-muted-foreground focus-visible:bg-white"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div
          role="group"
          aria-label="Saring status pesan"
          className="glass grid grid-cols-2 gap-1 rounded-xl p-1 sm:flex"
        >
          {FILTER.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => setStatus(s)}
              className="flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg px-3.5 text-sm text-muted-foreground transition-colors not-aria-pressed:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-white/90 aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_oklch(0.2_0.02_260/0.08)] sm:justify-start"
            >
              {s === "semua" ? "Semua" : STATUS_PESAN[s].label.replace(" (simulasi)", "")}
              <span className="tabular-nums text-muted-foreground">{jumlah[s]}</span>
            </button>
          ))}
        </div>
      </div>

      {pesan.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(pesan.error)}
        </p>
      )}

      {pesan.isLoading ? (
        <div className="glass grid place-items-center rounded-2xl py-16 text-muted-foreground">
          <Loader2 className="animate-spin" aria-label="Memuat" />
        </div>
      ) : rows.length === 0 ? (
        <div className="glass rounded-2xl px-6 py-14 text-center">
          <Inbox aria-hidden className="mx-auto size-8 text-muted-foreground/70" />
          <p className="mt-3 text-sm text-muted-foreground">
            {q || status !== "semua" ? "Tidak ada pesan yang cocok." : "Belum ada pesan simulasi."}
          </p>
        </div>
      ) : tampilTabel ? (
        <RowTable>
          <thead>
            <tr>
              <th className={rowTh}>Waktu</th>
              <th className={rowTh}>Resi dan penerima</th>
              <th className={rowTh}>Isi</th>
              <th className={rowTh}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id} className={rowTr} data-pesan={m.templat}>
                <td className={cn(rowTd, "whitespace-nowrap align-top text-muted-foreground")}>
                  <Waktu m={m} />
                </td>
                <td className={cn(rowTd, "align-top")}>
                  <div className="font-medium">{m.shipment?.no_resi}</div>
                  <div className="text-xs text-muted-foreground">{m.penerima}</div>
                  <div className="text-xs text-muted-foreground">{namaTemplat(m.templat)}</div>
                </td>
                <td className={cn(rowTd, "max-w-xl align-top")}>
                  <p className="whitespace-pre-wrap break-words">{m.isi}</p>
                </td>
                <td className={cn(rowTd, "align-top")}>
                  <StatusPesan m={m} />
                </td>
              </tr>
            ))}
          </tbody>
        </RowTable>
      ) : (
        <ul className="grid gap-2">
          {rows.map((m) => (
            <li key={m.id} className="glass min-w-0 rounded-2xl p-4" data-pesan={m.templat}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="break-words font-medium">{m.shipment?.no_resi}</div>
                  <div className="text-xs text-muted-foreground">
                    {m.penerima} · {namaTemplat(m.templat)}
                  </div>
                </div>
                <StatusPesan m={m} />
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm">{m.isi}</p>
              <div className="mt-2 text-xs text-muted-foreground">
                <Waktu m={m} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function namaTemplat(kode: string) {
  return TEMPLAT_INFO[kode]?.nama ?? kode;
}

function Waktu({ m }: { m: PesanKeluar }) {
  return (
    <>
      <div>Dibuat {formatWib(m.created_at)}</div>
      {m.sent_at && <div>Terkirim {formatWib(m.sent_at)}</div>}
    </>
  );
}

function StatusPesan({ m }: { m: PesanKeluar }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <StatusBadge tone={STATUS_PESAN[m.status].tone}>{STATUS_PESAN[m.status].label}</StatusBadge>
      {m.error && <span className="max-w-48 break-words text-xs text-destructive">{m.error}</span>}
      {m.upaya > 1 && <span className="text-xs text-muted-foreground">{m.upaya} percobaan</span>}
    </div>
  );
}
