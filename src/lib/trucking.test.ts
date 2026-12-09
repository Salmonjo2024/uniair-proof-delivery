import { describe, expect, it } from "vitest";
import {
  bacaLokasi,
  cariAntrean,
  formatLama,
  formatLokasi,
  gabungDetail,
  hitungFilter,
  labelKertasAsli,
  labelPengecualianAntrean,
  labelSopir,
  normalisasiAntrean,
  pemutusPengecualian,
  urutkanAntrean,
  FILTER_ANTREAN,
  type AntreanRow,
} from "./trucking";

function row(o: Partial<AntreanRow> = {}): AntreanRow {
  return {
    id: "id-" + (o.no_resi ?? "x"),
    no_resi: "RS-1",
    no_job: null,
    no_ti: null,
    customer: "PT Contoh",
    alamat: null,
    jumlah_koli: 1,
    cs_id: null,
    cs_nama: null,
    vendor_id: null,
    vendor_nama: null,
    driver_id: null,
    sopir_nama: null,
    sopir_vendor: null,
    arrival_at: null,
    photo_status: "BELUM_DIUNGGAH",
    original_status: "BELUM_DITERIMA",
    jam_sejak_arrival: null,
    belum_unggah_lewat_24j: false,
    original_deadline: null,
    asli_lewat_batas: false,
    siap_tagih: false,
    tautan_aktif: false,
    pod_id: null,
    pod_versi: null,
    pod_uploaded_at: null,
    pod_cap_tidak_tersedia: null,
    pengecualian_id: null,
    pengecualian_status: null,
    pod_diterima_at: null,
    diterima_hari_ini: false,
    skor_urgensi: 0,
    ...o,
  };
}

describe("urutkanAntrean", () => {
  it("skor tertinggi di atas, lalu tiba paling lama, lalu no resi", () => {
    const rows = [
      row({ no_resi: "C", skor_urgensi: 100, arrival_at: "2026-12-10T01:00:00Z" }),
      row({ no_resi: "B", skor_urgensi: 500, arrival_at: "2026-12-10T05:00:00Z" }),
      row({ no_resi: "A", skor_urgensi: 500, arrival_at: "2026-12-09T05:00:00Z" }),
      row({ no_resi: "E", skor_urgensi: 0, arrival_at: null }),
      row({ no_resi: "D", skor_urgensi: 0, arrival_at: "2026-12-01T00:00:00Z" }),
      row({ no_resi: "A2", skor_urgensi: 0, arrival_at: null }),
    ];
    expect(urutkanAntrean(rows).map((r) => r.no_resi)).toEqual(["A", "B", "C", "D", "A2", "E"]);
  });

  it("tidak mengubah array asli", () => {
    const rows = [row({ no_resi: "B" }), row({ no_resi: "A" })];
    urutkanAntrean(rows);
    expect(rows.map((r) => r.no_resi)).toEqual(["B", "A"]);
  });
});

describe("formatLama", () => {
  it.each([
    [null, "—"],
    [undefined, "—"],
    [0.4, "< 1 j"],
    [1, "1 j"],
    [26.9, "26 j"],
    [71.9, "71 j"],
    [72, "3 hr"],
    [77.2, "3 hr 5 j"],
  ])("%s -> %s", (jam, hasil) => {
    expect(formatLama(jam)).toBe(hasil);
  });
});

describe("labelSopir", () => {
  it("sopir internal berlabel Uniair, sopir vendor memakai nama vendor", () => {
    expect(labelSopir({ sopir_nama: "Budi", sopir_vendor: false, vendor_nama: null })).toEqual({
      nama: "Budi",
      asal: "Uniair",
    });
    expect(labelSopir({ sopir_nama: "Joko", sopir_vendor: true, vendor_nama: "CV Maju" })).toEqual({
      nama: "Joko",
      asal: "CV Maju",
    });
    expect(labelSopir({ sopir_nama: null, sopir_vendor: null, vendor_nama: null })).toEqual({
      nama: null,
      asal: null,
    });
  });
});

describe("labelKertasAsli", () => {
  it("siap kirim tagihan menang atas lewat batas", () => {
    const l = labelKertasAsli({
      original_status: "DITERIMA_KANTOR",
      asli_lewat_batas: false,
      siap_tagih: true,
    });
    expect(l.label).toBe("Diterima kantor");
    expect(l.tambahan?.label).toBe("Siap kirim tagihan");
  });
  it("belum di kantor dan lewat batas diberi tanda", () => {
    const l = labelKertasAsli({
      original_status: "BELUM_DITERIMA",
      asli_lewat_batas: true,
      siap_tagih: false,
    });
    expect(l.tambahan).toEqual({ label: "Lewat batas", tone: "danger" });
  });
  it("tanpa tanda bila belum lewat batas", () => {
    const l = labelKertasAsli({
      original_status: "BELUM_DITERIMA",
      asli_lewat_batas: false,
      siap_tagih: false,
    });
    expect(l.tambahan).toBeNull();
  });
});

describe("saringan dan ringkasan", () => {
  const rows = [
    row({ no_resi: "1", photo_status: "MENUNGGU_VERIFIKASI" }),
    row({ no_resi: "2", photo_status: "BELUM_DIUNGGAH", belum_unggah_lewat_24j: true }),
    row({ no_resi: "3", photo_status: "DITOLAK" }),
    row({ no_resi: "4", photo_status: "DITERIMA", diterima_hari_ini: true }),
    row({
      no_resi: "5",
      photo_status: "DITERIMA",
      diterima_hari_ini: null,
      asli_lewat_batas: true,
    }),
    row({ no_resi: "6", photo_status: "BELUM_DIUNGGAH" }),
  ];
  it("menghitung tiap kartu dari antrean", () => {
    const j = hitungFilter(rows);
    expect(j).toMatchObject({
      semua: 6,
      menunggu: 1,
      belum_24j: 1,
      ditolak: 1,
      hari_ini: 1,
      asli_lewat: 1,
      belum_unggah: 2,
      diterima: 2,
    });
  });
  it("diterima_hari_ini null (tidak diketahui) tidak dihitung", () => {
    expect(rows.filter(FILTER_ANTREAN.hari_ini.test).map((r) => r.no_resi)).toEqual(["4"]);
  });
});

describe("cariAntrean", () => {
  const rows = [
    row({ no_resi: "RS-100", customer: "PT Maju Jaya", sopir_nama: "Budi" }),
    row({ no_resi: "RS-200", no_job: "JOB-77", customer: "CV Sentosa" }),
  ];
  it("mencari di resi, job, customer, dan sopir tanpa membedakan huruf", () => {
    expect(cariAntrean(rows, "rs-100")).toHaveLength(1);
    expect(cariAntrean(rows, "job-77")[0]?.no_resi).toBe("RS-200");
    expect(cariAntrean(rows, "sentosa")).toHaveLength(1);
    expect(cariAntrean(rows, " budi ")[0]?.no_resi).toBe("RS-100");
    expect(cariAntrean(rows, "tidak ada")).toHaveLength(0);
  });
  it("kosong mengembalikan semua", () => {
    expect(cariAntrean(rows, "  ")).toHaveLength(2);
  });
});

describe("normalisasiAntrean", () => {
  it("membuang baris tanpa kolom kunci dan mengisi skor", () => {
    const base = row();
    const hasil = normalisasiAntrean([
      { ...base, skor_urgensi: null },
      { ...base, id: null },
      { ...base, photo_status: null },
    ]);
    expect(hasil).toHaveLength(1);
    expect(hasil[0]?.skor_urgensi).toBe(0);
  });
});

describe("pemutusPengecualian", () => {
  it("diputuskan tanpa pemutus berarti ditutup sistem", () => {
    expect(
      pemutusPengecualian({
        status: "ditolak",
        diputuskan_oleh: null,
        diputuskan_at: "2026-12-10",
      }),
    ).toBe("Ditutup sistem");
  });
  it("memakai nama pemutus, atau Supervisor bila nama tidak terbaca", () => {
    const ex = { status: "disetujui" as const, diputuskan_oleh: "u1", diputuskan_at: "x" };
    expect(pemutusPengecualian(ex, "Sari")).toBe("Sari");
    expect(pemutusPengecualian(ex, null)).toBe("Supervisor");
  });
  it("yang masih diajukan belum punya pemutus", () => {
    expect(
      pemutusPengecualian({ status: "diajukan", diputuskan_oleh: null, diputuskan_at: null }),
    ).toBeNull();
  });
});

describe("lokasi", () => {
  it("membaca koordinat dan akurasi", () => {
    const l = bacaLokasi({ lat: -6.2, lng: 106.8, akurasi: 24.6 });
    expect(l).toEqual({ lat: -6.2, lng: 106.8, akurasi: 24.6 });
    expect(formatLokasi(l!)).toBe("-6.20000, 106.80000 (akurasi ± 25 m)");
  });
  it("tanpa akurasi dan data tidak valid", () => {
    expect(formatLokasi(bacaLokasi({ lat: 1, lng: 2 })!)).toBe("1.00000, 2.00000");
    expect(bacaLokasi(null)).toBeNull();
    expect(bacaLokasi({ lat: "x", lng: 2 })).toBeNull();
    expect(bacaLokasi({ lat: null, lng: null })).toBeNull();
  });
});

describe("gabungDetail", () => {
  const foto = [{ id: "p1", versi: 1 }] as unknown as Parameters<typeof gabungDetail>[0];
  const riwayat = {
    reviews: [],
    pengecualian: [],
    tautan: [{ id: "l1", saluran: null, versi: 1 }],
  };

  it("foto yang sudah dimuat tidak hilang saat riwayat masih dimuat atau gagal", () => {
    const d = gabungDetail(foto, undefined);
    expect(d.pods).toHaveLength(1);
    expect(d.reviews).toEqual([]);
  });
  it("riwayat tetap ada saat foto belum ada", () => {
    const d = gabungDetail(undefined, riwayat);
    expect(d.pods).toEqual([]);
    expect(d.tautan).toHaveLength(1);
  });
  it("keduanya tersedia", () => {
    const d = gabungDetail(foto, riwayat);
    expect(d.pods).toHaveLength(1);
    expect(d.tautan).toHaveLength(1);
  });
});

describe("pengecualian cap di antrean", () => {
  const menunggu = { photo_status: "MENUNGGU_VERIFIKASI" } as const;

  it("diajukan dan belum diajukan (sopir lapor tanpa cap) masuk antrean pengecualian", () => {
    const diajukan = row({ ...menunggu, pengecualian_status: "diajukan" });
    const belum = row({ ...menunggu, pod_cap_tidak_tersedia: true });
    const ditolak = row({
      ...menunggu,
      pod_cap_tidak_tersedia: true,
      pengecualian_status: "ditolak",
    });
    const disetujui = row({ ...menunggu, pengecualian_status: "disetujui" });
    const biasa = row({ ...menunggu, pod_cap_tidak_tersedia: false });
    const { test } = FILTER_ANTREAN.pengecualian;
    expect([diajukan, belum, ditolak, disetujui, biasa].map(test)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(labelPengecualianAntrean(belum)?.label).toBe("Cap tidak ada: menunggu pengajuan CS");
    expect(labelPengecualianAntrean(ditolak)?.label).toBe("Cap tidak ada: menunggu pengajuan CS");
    expect(labelPengecualianAntrean(diajukan)?.label).toMatch(/menunggu supervisor/);
    expect(labelPengecualianAntrean(disetujui)?.tone).toBe("success");
    expect(labelPengecualianAntrean(biasa)).toBeNull();
  });

  it("POD yang sudah tidak menunggu verifikasi tidak ditandai", () => {
    const r = row({
      photo_status: "DITOLAK",
      pod_cap_tidak_tersedia: true,
      pengecualian_status: "diajukan",
    });
    expect(FILTER_ANTREAN.pengecualian.test(r)).toBe(false);
    expect(labelPengecualianAntrean(r)).toBeNull();
  });
});
