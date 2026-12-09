import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { HariLibur } from "@/components/pengaturan/hari-libur";
import { ModePesan } from "@/components/pengaturan/mode-pesan";
import { NilaiPengaturan } from "@/components/pengaturan/nilai-pengaturan";
import { TemplatPesan } from "@/components/pengaturan/templat-pesan";
import { modeEfektif, pengaturanQuery } from "@/lib/pesan";
import { errorMessage, hasAnyRole, meQuery } from "@/lib/session";

type Bagian = "umum" | "libur" | "templat";

export const Route = createFileRoute("/_app/pengaturan")({
  validateSearch: (search: Record<string, unknown>): { bagian?: Bagian } => {
    const b = search["bagian"];
    return b === "libur" || b === "templat" ? { bagian: b } : {};
  },
  head: () => ({
    meta: [
      { title: "Pengaturan — Uniair POD" },
      {
        name: "description",
        content: "Batas waktu pengingat, mode pesan, hari libur, dan templat",
      },
    ],
  }),
  component: PengaturanPage,
});

const BAGIAN: { key: Bagian; label: string; adminSaja: boolean }[] = [
  { key: "umum", label: "Batas waktu dan mode", adminSaja: true },
  { key: "libur", label: "Hari libur", adminSaja: true },
  { key: "templat", label: "Templat pesan", adminSaja: false },
];

function PengaturanPage() {
  const { data: me } = useQuery(meQuery());
  const isAdmin = hasAnyRole(me, ["admin"]);
  const bolehTemplat = hasAnyRole(me, ["admin", "supervisor_cs"]);
  const pengaturan = useQuery({ ...pengaturanQuery(), enabled: bolehTemplat });
  const navigate = useNavigate({ from: Route.fullPath });
  const { bagian: diminta } = Route.useSearch();

  if (!bolehTemplat) {
    return (
      <div className="space-y-5">
        <PageHeader title="Pengaturan" />
        <div className="glass rounded-2xl p-6 text-sm text-muted-foreground">
          Halaman ini hanya untuk admin dan supervisor CS.
        </div>
      </div>
    );
  }

  // Supervisor CS hanya mengelola templat; admin mengelola semuanya.
  const tersedia = BAGIAN.filter((b) => isAdmin || !b.adminSaja);
  const aktif: Bagian = tersedia.some((b) => b.key === diminta)
    ? diminta!
    : (tersedia[0]?.key ?? "templat");
  const simulasi = pengaturan.data ? modeEfektif(pengaturan.data) === "simulasi" : false;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isAdmin ? "Pengaturan" : "Templat pesan"}
        description={
          isAdmin
            ? "Batas waktu pengingat, mode pesan, hari libur, dan templat pesan."
            : "Ubah teks pesan ke sopir dan koordinator vendor."
        }
      />

      {tersedia.length > 1 && (
        <div
          role="tablist"
          aria-label="Bagian pengaturan"
          className="glass grid grid-cols-3 gap-1 rounded-xl p-1 sm:inline-flex"
        >
          {tersedia.map((b) => (
            <button
              key={b.key}
              type="button"
              role="tab"
              id={`tab-${b.key}`}
              aria-selected={aktif === b.key}
              aria-controls={`panel-${b.key}`}
              onClick={() =>
                navigate({ search: b.key === "umum" ? {} : { bagian: b.key }, replace: true })
              }
              className="flex min-h-9 items-center justify-center rounded-lg px-2 py-1.5 text-center text-sm leading-tight sm:px-3.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-white/90 aria-selected:font-medium aria-selected:text-foreground aria-selected:shadow-[0_1px_2px_oklch(0.2_0.02_260/0.08)]"
            >
              {b.label}
            </button>
          ))}
        </div>
      )}

      {pengaturan.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(pengaturan.error)}
        </p>
      )}

      <div role="tabpanel" id={`panel-${aktif}`} aria-labelledby={`tab-${aktif}`}>
        {aktif === "templat" ? (
          <TemplatPesan simulasi={simulasi} />
        ) : aktif === "libur" ? (
          <div className="max-w-3xl">
            <HariLibur />
          </div>
        ) : pengaturan.isLoading || !pengaturan.data ? (
          <div className="glass grid place-items-center rounded-2xl py-16 text-muted-foreground">
            <Loader2 className="animate-spin" aria-label="Memuat" />
          </div>
        ) : (
          <div className="grid max-w-3xl gap-4">
            <NilaiPengaturan data={pengaturan.data} />
            <ModePesan data={pengaturan.data} />
          </div>
        )}
      </div>
    </div>
  );
}
