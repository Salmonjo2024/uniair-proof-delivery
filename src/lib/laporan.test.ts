import { describe, expect, it } from "vitest";
import { csvBlob, netralkanRumus, parseCsv } from "./csv";
import {
  BELUM_ADA_DATA,
  bolehLihatLaporan,
  bolehSaringCs,
  bolehSaringVendor,
  csvLaporan,
  formatRasio,
  formatRataJam,
  KOLOM_CSV_RESI,
  namaCs,
  namaFileCsv,
  periodeDefault,
  persen,
  pilihanCs,
  tanggalWib,
  validasiPeriode,
  waktuCsv,
  type Laporan,
} from "./laporan";

const laporan = (over: Partial<Laporan> = {}): Laporan => ({
  periode: { dari: "2025-03-03", sampai: "2025-03-07" },
  filter: { cs_id: null, vendor_id: null },
  cs_tersembunyi: false,
  jumlah_resi: 2,
  pod_24j: { pembilang: 1, pembagi: 2 },
  jam_arrival_unggah: { rata_rata: 5.17, jumlah: 2 },
  jam_unggah_diterima: { rata_rata: null, jumlah: 0 },
  penolakan: {
    jumlah: 1,
    per_alasan: {
      buram: 1,
      halaman_kurang: 0,
      tanpa_tanda_tangan: 0,
      tanpa_cap: 0,
      resi_salah: 0,
      lainnya: 0,
    },
  },
  pengecualian_cap: { diajukan: 4, menunggu: 1, disetujui: 1, ditolak: 1, ditutup_sistem: 1 },
  asli_3_hari_kerja: { pembilang: 0, pembagi: 0 },
  antrean_per_cs: [
    { cs_id: "c1", cs_nama: "CS A", menunggu_verifikasi: 1, ditolak: 0, belum_diunggah: 2 },
    { cs_id: null, cs_nama: null, menunggu_verifikasi: 0, ditolak: 1, belum_diunggah: 0 },
  ],
  baris: [
    {
      shipment_id: "s1",
      no_resi: "RS-1",
      customer: "PT Satu, Tbk",
      cs_nama: "CS A",
      vendor_nama: null,
      arrival_at: "2025-03-02T17:30:00+00:00",
      photo_status: "DITERIMA",
      unggah_pertama_at: "2025-03-02T19:30:00+00:00",
      pod_diterima_at: "2025-03-02T22:30:00+00:00",
      jam_arrival_unggah: 2,
      jam_unggah_diterima: 3,
      diterima_24j: true,
      unggah_sebelum_arrival: false,
      jumlah_tolak: 0,
      original_status: "DITERIMA_KANTOR",
      batas_asli: "2025-03-06T16:59:59+00:00",
      asli_diterima_at: "2025-03-06T03:00:00+00:00",
      asli_tepat_waktu: true,
    },
    {
      shipment_id: "s2",
      no_resi: "RS-2",
      customer: 'Toko "Dua"',
      cs_nama: null,
      vendor_nama: "PT Vendor",
      arrival_at: "2025-03-05T08:00:00+00:00",
      photo_status: "BELUM_DIUNGGAH",
      unggah_pertama_at: null,
      pod_diterima_at: null,
      jam_arrival_unggah: null,
      jam_unggah_diterima: null,
      diterima_24j: false,
      unggah_sebelum_arrival: false,
      jumlah_tolak: 0,
      original_status: "BELUM_DITERIMA",
      batas_asli: "2025-03-10T16:59:59+00:00",
      asli_diterima_at: null,
      asli_tepat_waktu: null,
    },
  ],
  ...over,
});

describe("persen dan formatRasio", () => {
  it("menampilkan persen beserta pembaginya", () => {
    expect(formatRasio({ pembilang: 12, pembagi: 15 })).toEqual({
      nilai: "80%",
      detail: "12 dari 15",
    });
    expect(formatRasio({ pembilang: 2, pembagi: 3 })).toEqual({
      nilai: "66,7%",
      detail: "2 dari 3",
    });
    expect(formatRasio({ pembilang: 0, pembagi: 4 }).nilai).toBe("0%");
    expect(persen({ pembilang: 1, pembagi: 3 })).toBe(33.3);
  });

  it("pembagi nol menampilkan 'belum ada data', bukan 0% atau NaN", () => {
    expect(persen({ pembilang: 0, pembagi: 0 })).toBeNull();
    expect(formatRasio({ pembilang: 0, pembagi: 0 })).toEqual({
      nilai: BELUM_ADA_DATA,
      detail: "0 dari 0",
    });
    expect(BELUM_ADA_DATA).toBe("belum ada data");
  });
});

describe("formatRataJam", () => {
  it("menampilkan rata-rata dengan satu desimal dan jumlah resi", () => {
    expect(formatRataJam({ rata_rata: 5.17, jumlah: 6 })).toEqual({
      nilai: "5,2 jam",
      detail: "dari 6 resi",
    });
    expect(formatRataJam({ rata_rata: 8, jumlah: 4 }).nilai).toBe("8 jam");
  });

  it("tanpa data menampilkan 'belum ada data'", () => {
    expect(formatRataJam({ rata_rata: null, jumlah: 0 }).nilai).toBe(BELUM_ADA_DATA);
  });
});

describe("periode", () => {
  it("tanggal WIB berganti pukul 17:00 UTC", () => {
    expect(tanggalWib(new Date("2025-03-02T16:59:59Z"))).toBe("2025-03-02");
    expect(tanggalWib(new Date("2025-03-02T17:00:00Z"))).toBe("2025-03-03");
  });

  it("default 30 hari terakhir termasuk hari ini (WIB)", () => {
    expect(periodeDefault(new Date("2026-12-10T03:00:00Z"))).toEqual({
      dari: "2026-11-11",
      sampai: "2026-12-10",
    });
    // 23:30 WIB tanggal 10 masih tanggal 10 meski UTC-nya tanggal 10 16:30.
    expect(periodeDefault(new Date("2026-12-10T16:30:00Z")).sampai).toBe("2026-12-10");
    expect(periodeDefault(new Date("2026-12-10T17:30:00Z")).sampai).toBe("2026-12-11");
  });

  it("validasi periode", () => {
    expect(validasiPeriode("2025-03-03", "2025-03-07")).toBeNull();
    expect(validasiPeriode("2025-03-07", "2025-03-07")).toBeNull();
    expect(validasiPeriode("", "2025-03-07")).toMatch(/Isi tanggal/);
    expect(validasiPeriode("2025-03-08", "2025-03-07")).toMatch(/tidak boleh setelah/);
    expect(validasiPeriode("2024-01-01", "2024-12-31")).toBeNull(); // 366 hari (kabisat)
    expect(validasiPeriode("2024-01-01", "2025-01-01")).toMatch(/366 hari/);
  });
});

describe("peran", () => {
  it("semua peran staf dan koordinator vendor boleh melihat laporan", () => {
    for (const r of [
      "admin",
      "supervisor_cs",
      "cs",
      "admin_trucking",
      "vendor_koordinator",
    ] as const)
      expect(bolehLihatLaporan({ roles: [r] })).toBe(true);
    expect(bolehLihatLaporan({ roles: [] })).toBe(false);
    expect(bolehLihatLaporan(null)).toBe(false);
  });

  it("saringan CS hanya untuk peran yang melihat semua CS, saringan vendor tidak untuk vendor", () => {
    expect(bolehSaringCs({ roles: ["supervisor_cs"] })).toBe(true);
    expect(bolehSaringCs({ roles: ["cs"] })).toBe(false);
    expect(bolehSaringCs({ roles: ["vendor_koordinator"] })).toBe(false);
    expect(bolehSaringVendor({ roles: ["cs"] })).toBe(true);
    expect(bolehSaringVendor({ roles: ["vendor_koordinator"] })).toBe(false);
  });
});

describe("pilihanCs", () => {
  it("CS unik, urut nama, cadangan email", () => {
    expect(
      pilihanCs([
        { cs_id: "b", cs: { nama: "Budi", email: "b@x" } },
        { cs_id: "a", cs: { nama: "", email: "ani@x" } },
        { cs_id: "b", cs: { nama: "Budi", email: "b@x" } },
        { cs_id: null, cs: null },
      ]),
    ).toEqual([
      { id: "a", nama: "ani@x" },
      { id: "b", nama: "Budi" },
    ]);
  });
});

describe("namaCs", () => {
  it("label antrean", () => {
    expect(namaCs({ cs_id: "x", cs_nama: "CS A" }, false)).toBe("CS A");
    expect(namaCs({ cs_id: null, cs_nama: null }, false)).toBe("Tanpa CS");
    expect(namaCs({ cs_id: null, cs_nama: null }, true)).toBe("Semua CS");
  });
});

describe("CSV laporan", () => {
  it("waktu CSV dalam WIB", () => {
    expect(waktuCsv("2025-03-02T17:30:00+00:00")).toBe("2025-03-03 00:30");
    expect(waktuCsv(null)).toBe("");
  });

  it("berisi blok metrik, antrean per CS, dan satu baris per resi", () => {
    const text = csvLaporan(laporan(), { cs: "Semua", vendor: "PT Vendor" });
    const rows = parseCsv(text, ",").map((r) => r.cells);
    const cari = (label: string) => rows.find((r) => r[0] === label);

    expect(rows[0]).toEqual(["metrik", "nilai", "pembilang", "pembagi", "jumlah_data"]);
    expect(cari("Periode arrival (WIB)")?.[1]).toBe("2025-03-03 s.d. 2025-03-07");
    expect(cari("Saringan vendor")?.[1]).toBe("PT Vendor");
    expect(cari("POD diterima dalam 24 jam sejak arrival")).toEqual([
      "POD diterima dalam 24 jam sejak arrival",
      "50%",
      "1",
      "2",
    ]);
    expect(cari("Rata-rata jam arrival ke diunggah (versi pertama)")).toEqual([
      "Rata-rata jam arrival ke diunggah (versi pertama)",
      "5.17",
      "",
      "",
      "2",
    ]);
    // Pembagi nol: "belum ada data", bukan 0% atau NaN.
    expect(cari("Rata-rata jam diunggah ke diterima (versi yang diterima)")?.[1]).toBe(
      BELUM_ADA_DATA,
    );
    expect(cari("Kertas asli diterima dalam 3 hari kerja")?.slice(1)).toEqual([
      BELUM_ADA_DATA,
      "0",
      "0",
    ]);
    expect(cari("Penolakan: Foto buram")?.[1]).toBe("1");
    expect(cari("Penolakan: Lainnya")?.[1]).toBe("0");
    expect(cari("Pengecualian cap diajukan")?.[1]).toBe("4");
    expect(cari("Pengecualian cap ditolak supervisor")?.[1]).toBe("1");
    expect(cari("Pengecualian cap ditutup otomatis (POD ditolak)")?.[1]).toBe("1");

    expect(cari("antrean_cs_saat_ini")).toEqual([
      "antrean_cs_saat_ini",
      "menunggu_verifikasi",
      "ditolak_menunggu_unggah_ulang",
      "belum_diunggah",
    ]);
    expect(cari("CS A")).toEqual(["CS A", "1", "0", "2"]);
    expect(cari("Tanpa CS")).toEqual(["Tanpa CS", "0", "1", "0"]);

    const h = rows.findIndex((r) => r[0] === "no_resi");
    expect(rows[h]).toEqual([...KOLOM_CSV_RESI]);
    expect(rows.slice(h + 1)).toEqual([
      [
        "RS-1",
        "PT Satu, Tbk",
        "CS A",
        "",
        "2025-03-03 00:30",
        "Diterima",
        "2025-03-03 02:30",
        "2025-03-03 05:30",
        "2",
        "3",
        "ya",
        "0",
        "Diterima kantor",
        "2025-03-06 23:59",
        "2025-03-06 10:00",
        "ya",
      ],
      [
        "RS-2",
        'Toko "Dua"',
        "",
        "PT Vendor",
        "2025-03-05 15:00",
        "Belum diunggah",
        "",
        "",
        "",
        "",
        "tidak",
        "0",
        "Belum di kantor",
        "2025-03-10 23:59",
        "",
        "belum dinilai",
      ],
    ]);
  });

  it("pemisah koma dan tanda kutip untuk nilai berisi koma atau kutip", () => {
    const text = csvLaporan(laporan());
    expect(text).toContain('"PT Satu, Tbk"');
    expect(text).toContain('"Toko ""Dua"""');
    expect(text.split("\r\n")[0]).toBe("metrik,nilai,pembilang,pembagi,jumlah_data");
  });

  it("vendor: nama CS disembunyikan di antrean", () => {
    const text = csvLaporan(
      laporan({
        cs_tersembunyi: true,
        antrean_per_cs: [
          { cs_id: null, cs_nama: null, menunggu_verifikasi: 2, ditolak: 0, belum_diunggah: 0 },
        ],
      }),
    );
    expect(text).toContain("Semua CS,2,0,0");
    expect(text).not.toContain("Tanpa CS");
  });

  it("berkas diunduh dengan BOM UTF-8 dan nama berisi periode", async () => {
    const blob = csvBlob("a,b");
    const buf = await new Promise<ArrayBuffer>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as ArrayBuffer);
      r.readAsArrayBuffer(blob);
    });
    const bytes = new Uint8Array(buf);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(blob.type).toBe("text/csv;charset=utf-8");
    expect(namaFileCsv(laporan())).toBe("laporan-pod-2025-03-03-sd-2025-03-07.csv");
  });

  it("unggah sebelum arrival ditandai tidak dinilai pada kolom 24 jam", () => {
    const l = laporan();
    l.baris = [
      {
        ...l.baris[0]!,
        unggah_sebelum_arrival: true,
        diterima_24j: null,
        jam_arrival_unggah: null,
      },
    ];
    const rows = parseCsv(csvLaporan(l), ",").map((r) => r.cells);
    const h = rows.findIndex((r) => r[0] === "no_resi");
    const kolom = KOLOM_CSV_RESI.indexOf("diterima_dalam_24_jam");
    expect(rows[h + 1]![kolom]).toBe("tidak dinilai (unggah sebelum arrival)");
  });
});

describe("netralkan rumus CSV", () => {
  it("setiap karakter pemicu rumus diberi awalan kutip tunggal", () => {
    for (const awal of ["=", "+", "-", "@", "\t", "\r"]) {
      expect(netralkanRumus(`${awal}HYPERLINK("http://x")`)).toBe(`'${awal}HYPERLINK("http://x")`);
    }
    expect(netralkanRumus("PT Biasa")).toBe("PT Biasa");
    expect(netralkanRumus("A-1 =x")).toBe("A-1 =x");
    expect(netralkanRumus(null)).toBe("");
  });

  it("sel teks laporan dinetralkan, sel angka negatif tidak disentuh", () => {
    const l = laporan({
      antrean_per_cs: [
        { cs_id: "c1", cs_nama: "@cs", menunggu_verifikasi: 1, ditolak: 0, belum_diunggah: 0 },
      ],
    });
    l.baris = [
      {
        ...l.baris[0]!,
        no_resi: "-RS1",
        customer: '=HYPERLINK("http://jahat","klik")',
        cs_nama: "+CS",
        vendor_nama: "@Vendor",
        jam_arrival_unggah: -2.5,
        jam_unggah_diterima: -1,
      },
    ];
    const rows = parseCsv(csvLaporan(l, { cs: "=cs", vendor: "-v" }), ",").map((r) => r.cells);
    const h = rows.findIndex((r) => r[0] === "no_resi");
    const r = rows[h + 1]!;
    const k = (c: (typeof KOLOM_CSV_RESI)[number]) => r[KOLOM_CSV_RESI.indexOf(c)];
    expect(k("no_resi")).toBe("'-RS1");
    expect(k("customer")).toBe(`'=HYPERLINK("http://jahat","klik")`);
    expect(k("cs")).toBe("'+CS");
    expect(k("vendor")).toBe("'@Vendor");
    expect(k("jam_arrival_ke_unggah")).toBe("-2.5");
    expect(k("jam_unggah_ke_diterima")).toBe("-1");
    expect(rows.find((x) => x[0] === "Saringan CS")?.[1]).toBe("'=cs");
    expect(rows.find((x) => x[0] === "Saringan vendor")?.[1]).toBe("'-v");
    expect(rows.find((x) => x[0] === "'@cs")).toEqual(["'@cs", "1", "0", "0"]);
  });
});
