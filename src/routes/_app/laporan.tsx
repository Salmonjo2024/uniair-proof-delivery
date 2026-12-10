import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { AntreanPerCs } from "@/components/laporan/antrean-cs";
import { FilterLaporanBar } from "@/components/laporan/filter-laporan";
import { DaftarAngka, KartuMetrik } from "@/components/laporan/kartu-metrik";
import { Button } from "@/components/ui/button";
import { unduhCsv } from "@/lib/csv";
import {
  bolehLihatLaporan,
  bolehSaringCs,
  bolehSaringVendor,
  csvLaporan,
  formatRasio,
  formatRataJam,
  laporanQuery,
  namaFileCsv,
  periodeDefault,
  pilihanCsQuery,
  validasiPeriode,
  type FilterLaporan,
  type Laporan,
} from "@/lib/laporan";
import { errorMessage, meQuery } from "@/lib/session";
import { vendorsQuery } from "@/lib/shipments";
import { REJECT_REASON_LABEL, type RejectReason } from "@/lib/trucking";

export const Route = createFileRoute("/_app/laporan")({
  head: () => ({
    meta: [
      { title: "Laporan POD — Uniair POD" },
      {
        name: "description",
        content:
          "Ketepatan waktu POD, penolakan, pengecualian cap, kertas asli, dan antrean per CS",
      },
    ],
  }),
  component: LaporanPage,
});

function LaporanPage() {
  const { data: me } = useQuery(meQuery());
  const boleh = bolehLihatLaporan(me);
  const saringCs = bolehSaringCs(me);
  const saringVendor = bolehSaringVendor(me);
  const [filter, setFilter] = useState<FilterLaporan>(() => ({
    ...periodeDefault(),
    csId: null,
    vendorId: null,
  }));
  const galat = validasiPeriode(filter.dari, filter.sampai);
  const laporan = useQuery({
    ...laporanQuery(filter),
    enabled: boleh && !galat,
    placeholderData: keepPreviousData,
  });
  // Label saringan untuk CSV (dari cache daftar pilihan yang sudah dimuat bilah saringan).
  const cs = useQuery({ ...pilihanCsQuery(), enabled: saringCs });
  const vendors = useQuery({ ...vendorsQuery(), enabled: saringVendor });

  if (!boleh) {
    return (
      <div className="space-y-5">
        <PageHeader title="Laporan POD" />
        <div className="glass rounded-2xl p-6 text-sm text-muted-foreground">
          Halaman ini untuk staf dan koordinator vendor.
        </div>
      </div>
    );
  }

  const data = laporan.data;
  const hanyaVendor = !saringVendor;

  function unduh(l: Laporan) {
    const label = {
      cs: filter.csId ? (cs.data?.find((c) => c.id === filter.csId)?.nama ?? filter.csId) : "Semua",
      vendor: filter.vendorId
        ? (vendors.data?.find((v) => v.id === filter.vendorId)?.nama ?? filter.vendorId)
        : hanyaVendor
          ? "Vendor saya"
          : "Semua",
    };
    unduhCsv(namaFileCsv(l), csvLaporan(l, label));
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Laporan POD"
        description={
          hanyaVendor
            ? "Resi vendor Anda, periode berdasarkan tanggal arrival (WIB)."
            : "Periode berdasarkan tanggal arrival (WIB)."
        }
        actions={
          <Button
            onClick={() => data && unduh(data)}
            disabled={!data || !!galat || laporan.isFetching}
          >
            <Download aria-hidden />
            Unduh CSV
          </Button>
        }
      />

      <FilterLaporanBar
        nilai={filter}
        onUbah={setFilter}
        saringCs={saringCs}
        saringVendor={saringVendor}
        galat={galat}
      />

      {laporan.error && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(laporan.error)}
        </p>
      )}

      {!data ? (
        laporan.isLoading && (
          <div className="glass grid place-items-center rounded-2xl py-16 text-muted-foreground">
            <Loader2 className="animate-spin" aria-label="Memuat" />
          </div>
        )
      ) : (
        <div className="space-y-5" aria-busy={laporan.isFetching}>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{data.jumlah_resi}</span> resi tiba pada{" "}
            {data.periode.dari} s.d. {data.periode.sampai}.{laporan.isFetching && " Memperbarui…"}
          </p>
          <Metrik data={data} />
          <AntreanPerCs rows={data.antrean_per_cs} tersembunyi={data.cs_tersembunyi} />
        </div>
      )}
    </div>
  );
}

function Metrik({ data }: { data: Laporan }) {
  const pod24 = formatRasio(data.pod_24j);
  const asli = formatRasio(data.asli_3_hari_kerja);
  const unggah = formatRataJam(data.jam_arrival_unggah);
  const terima = formatRataJam(data.jam_unggah_diterima);
  const alasan = Object.keys(REJECT_REASON_LABEL) as RejectReason[];

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KartuMetrik
          id="pod_24j"
          judul="POD diterima dalam 24 jam sejak arrival"
          nilai={pod24.nilai}
          detail={pod24.detail}
          keterangan="Resi yang masih dalam 24 jam dan belum diterima belum dihitung."
        />
        <KartuMetrik
          id="jam_arrival_unggah"
          judul="Rata-rata arrival ke diunggah"
          nilai={unggah.nilai}
          detail={unggah.detail}
          keterangan="Sampai unggahan versi pertama."
        />
        <KartuMetrik
          id="jam_unggah_diterima"
          judul="Rata-rata diunggah ke diterima"
          nilai={terima.nilai}
          detail={terima.detail}
          keterangan="Dari unggahan versi yang diterima."
        />
        <KartuMetrik
          id="asli_3_hari_kerja"
          judul="Kertas asli diterima dalam 3 hari kerja"
          nilai={asli.nilai}
          detail={asli.detail}
          keterangan="Resi yang batasnya belum lewat dan belum diterima belum dihitung."
        />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <DaftarAngka
          id="penolakan"
          judul="Penolakan per alasan"
          baris={alasan.map((a) => ({
            label: REJECT_REASON_LABEL[a],
            nilai: data.penolakan.per_alasan[a] ?? 0,
          }))}
          total={{ label: "Total penolakan", nilai: data.penolakan.jumlah }}
        />
        <DaftarAngka
          id="pengecualian_cap"
          judul="Pengecualian cap"
          baris={[
            { label: "Menunggu keputusan supervisor", nilai: data.pengecualian_cap.menunggu },
            { label: "Disetujui", nilai: data.pengecualian_cap.disetujui },
            { label: "Ditolak supervisor", nilai: data.pengecualian_cap.ditolak },
            {
              label: "Ditutup otomatis (POD ditolak)",
              nilai: data.pengecualian_cap.ditutup_sistem,
            },
          ]}
          total={{ label: "Total diajukan", nilai: data.pengecualian_cap.diajukan }}
        />
      </div>
    </>
  );
}
