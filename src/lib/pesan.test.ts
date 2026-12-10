import { describe, expect, it } from "vitest";
import {
  akhirPekan,
  formatTanggal,
  isiPratinjau,
  modeEfektif,
  periksaTemplat,
  placeholderDi,
  saringPesan,
  urutLibur,
  urutTemplat,
  validasiAngka,
} from "./pesan";

describe("modeEfektif", () => {
  it("simulasi bila setting simulasi atau tidak ada", () => {
    expect(modeEfektif({ mode_pesan: "simulasi" })).toBe("simulasi");
    expect(modeEfektif({})).toBe("simulasi");
    expect(modeEfektif({ mode_pesan: "simulasi", penyedia_siap: true })).toBe("simulasi");
  });
  it("langsung hanya bila penyedia siap dan waktu aktif tercatat", () => {
    expect(
      modeEfektif({
        mode_pesan: "langsung",
        penyedia_siap: true,
        pesan_langsung_sejak: "2026-12-10T00:00:00Z",
      }),
    ).toBe("langsung");
  });
  it("ditahan bila langsung tanpa penyedia atau tanpa waktu aktif", () => {
    expect(modeEfektif({ mode_pesan: "langsung", penyedia_siap: false })).toBe("ditahan");
    expect(
      modeEfektif({ mode_pesan: "langsung", penyedia_siap: true, pesan_langsung_sejak: null }),
    ).toBe("ditahan");
  });
});

describe("validasiAngka", () => {
  const def = { min: 1, max: 30 };
  it("menerima bilangan bulat dalam rentang", () => {
    expect(validasiAngka(def, "7")).toBeNull();
    expect(validasiAngka(def, " 30 ")).toBeNull();
    expect(validasiAngka(def, "1")).toBeNull();
  });
  it("menolak kosong, pecahan, negatif, dan di luar rentang", () => {
    for (const v of ["", "0", "31", "2.5", "-1", "abc", "1e2"]) {
      expect(validasiAngka(def, v)).toBe("Isi bilangan bulat 1 sampai 30.");
    }
  });
});

describe("hari libur", () => {
  it("urut tanggal naik", () => {
    expect(
      urutLibur([{ tanggal: "2027-03-01" }, { tanggal: "2026-12-25" }, { tanggal: "2027-01-01" }]),
    ).toEqual([{ tanggal: "2026-12-25" }, { tanggal: "2027-01-01" }, { tanggal: "2027-03-01" }]);
  });
  it("format tanggal kalender tanpa geser zona", () => {
    expect(formatTanggal("2027-01-01")).toBe("Jumat, 1 Januari 2027");
    expect(formatTanggal("2026-12-25")).toBe("Jumat, 25 Desember 2026");
    expect(formatTanggal("bukan")).toBe("bukan");
  });
  it("akhir pekan", () => {
    expect(akhirPekan("2026-12-12")).toBe(true);
    expect(akhirPekan("2026-12-13")).toBe(true);
    expect(akhirPekan("2026-12-14")).toBe(false);
  });
});

describe("templat", () => {
  const t = { placeholder: ["no_resi", "customer", "tautan", "batas"], wajib: ["tautan"] };

  it("placeholderDi tanpa duplikat, pola sama dengan server", () => {
    expect(placeholderDi("{a} {b} {a} {} {c d}")).toEqual(["a", "b", "", "c d"]);
  });

  it("periksaTemplat", () => {
    expect(periksaTemplat("Resi {no_resi}: {tautan}", t)).toBeNull();
    expect(periksaTemplat("   ", t)).toBe("Isi templat wajib diisi.");
    expect(periksaTemplat("x".repeat(1001), t)).toBe("Isi templat maksimal 1000 karakter.");
    expect(periksaTemplat("{tautan} {kode} {x}", t)).toBe(
      "Placeholder {kode}, {x} tidak dikenal untuk templat ini.",
    );
    expect(periksaTemplat("Resi {no_resi}", t)).toBe("Templat ini wajib memuat {tautan}.");
  });

  it("isiPratinjau mengganti placeholder dikenal saja dan menambah awalan simulasi", () => {
    expect(isiPratinjau(" Resi {no_resi} untuk {customer}: {tautan} {asing} ", t.placeholder)).toBe(
      "Resi RS-CONTOH-001 untuk PT Contoh Sejahtera: https://uniair-proof-delivery.lovable.app/p/contoh {asing}",
    );
    expect(isiPratinjau("{no_resi}", ["no_resi"], { no_resi: "A{1}" }, true)).toBe(
      "[SIMULASI] A(1)",
    );
    expect(isiPratinjau("{batas}", ["batas"], {})).toBe("(batas)");
  });

  it("urutTemplat mengikuti alur, kode tak dikenal di akhir", () => {
    expect(
      urutTemplat([{ kode: "zz" }, { kode: "otp" }, { kode: "tautan_sopir" }, { kode: "aa" }]).map(
        (x) => x.kode,
      ),
    ).toEqual(["tautan_sopir", "otp", "aa", "zz"]);
  });
});

describe("saringPesan", () => {
  const rows = [
    {
      status: "terkirim" as const,
      penerima: "+628000000001",
      templat: "otp",
      isi: "[SIMULASI] Kode",
      shipment: { no_resi: "RS-CONTOH-001" },
    },
    {
      status: "gagal" as const,
      penerima: "+628000000002",
      templat: "ingat_unggah",
      isi: "[SIMULASI] Pengingat",
      shipment: { no_resi: "RS-CONTOH-002" },
    },
  ];
  it("menurut status dan kata kunci", () => {
    expect(saringPesan(rows, "semua", "")).toHaveLength(2);
    expect(saringPesan(rows, "gagal", "")).toEqual([rows[1]]);
    expect(saringPesan(rows, "semua", "contoh-001")).toEqual([rows[0]]);
    expect(saringPesan(rows, "semua", "pengingat")).toEqual([rows[1]]);
    expect(saringPesan(rows, "antre", "")).toEqual([]);
  });
});
