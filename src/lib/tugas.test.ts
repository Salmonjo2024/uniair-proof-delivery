import { describe, expect, it } from "vitest";
import {
  bolehLihatSemua,
  jumlahTugasSaya,
  labelJenis,
  labelPenerima,
  saringTugas,
  untukSaya,
  type TugasRow,
} from "./tugas";
import type { AppRole } from "./session";

const me = (roles: AppRole[], userId = "u-saya") => ({ userId, roles });

function tugas(o: Partial<TugasRow> = {}): TugasRow {
  return {
    id: "t-" + Math.random(),
    jenis: "cs_24j",
    status: "terbuka",
    created_at: "2026-12-10T00:00:00Z",
    closed_at: null,
    assigned_user: null,
    assigned_role: null,
    shipment_id: "s-1",
    shipment: { no_resi: "RS-CONTOH-001", customer: "PT Contoh" },
    ...o,
  };
}

describe("untukSaya", () => {
  it("ditugaskan ke saya", () => {
    expect(untukSaya(tugas({ assigned_user: "u-saya" }), me(["cs"]))).toBe(true);
    expect(untukSaya(tugas({ assigned_user: "u-lain" }), me(["cs"]))).toBe(false);
  });
  it("ditugaskan ke peran saya tanpa pengguna", () => {
    expect(untukSaya(tugas({ assigned_role: "admin_trucking" }), me(["admin_trucking"]))).toBe(
      true,
    );
    expect(untukSaya(tugas({ assigned_role: "supervisor_cs" }), me(["cs"]))).toBe(false);
  });
  it("pengguna tertentu menang atas peran", () => {
    expect(untukSaya(tugas({ assigned_user: "u-lain", assigned_role: "cs" }), me(["cs"]))).toBe(
      false,
    );
  });
  it("tanpa sesi", () => {
    expect(untukSaya(tugas({ assigned_user: "u-saya" }), null)).toBe(false);
  });
});

describe("saringTugas dan jumlahTugasSaya", () => {
  const rows = [
    tugas({ assigned_user: "u-saya" }),
    tugas({ assigned_user: "u-lain", shipment: { no_resi: "RS-X", customer: "PT Lain" } }),
    tugas({ jenis: "eskalasi_48j", assigned_role: "supervisor_cs" }),
    tugas({ jenis: "asli_3hk", assigned_role: "admin_trucking" }),
  ];
  it("cakupan saya vs semua", () => {
    expect(saringTugas(rows, me(["supervisor_cs"], "u-spv"), "saya")).toEqual([rows[2]]);
    expect(saringTugas(rows, me(["cs"]), "saya")).toEqual([rows[0]]);
    expect(saringTugas(rows, me(["admin"]), "semua")).toHaveLength(4);
  });
  it("kata kunci: resi, customer, jenis", () => {
    expect(saringTugas(rows, me(["admin"]), "semua", "pt lain")).toEqual([rows[1]]);
    expect(saringTugas(rows, me(["admin"]), "semua", "eskalasi")).toEqual([rows[2]]);
  });
  it("badge hanya menghitung tugas terbuka untuk saya", () => {
    expect(jumlahTugasSaya(rows, me(["cs"]))).toBe(1);
    expect(jumlahTugasSaya(rows, me(["cs", "admin_trucking"]))).toBe(2);
    expect(
      jumlahTugasSaya([tugas({ assigned_user: "u-saya", status: "selesai" })], me(["cs"])),
    ).toBe(0);
    expect(jumlahTugasSaya(rows, me(["vendor_koordinator"], "u-vendor"))).toBe(0);
  });
});

describe("label", () => {
  it("penerima", () => {
    const nama = { "u-lain": "CS B" };
    expect(labelPenerima(tugas({ assigned_user: "u-saya" }), me(["cs"]), nama)).toBe("Saya");
    expect(labelPenerima(tugas({ assigned_user: "u-lain" }), me(["admin"]), nama)).toBe("CS B");
    expect(labelPenerima(tugas({ assigned_user: "u-x" }), me(["admin"]), nama)).toBe(
      "Pengguna lain",
    );
    expect(labelPenerima(tugas({ assigned_role: "supervisor_cs" }), me(["admin"]), nama)).toBe(
      "Peran Supervisor CS",
    );
  });
  it("jenis tidak dikenal tetap tampil", () => {
    expect(labelJenis("cs_24j").label).toBe("POD belum diterima");
    expect(labelJenis("baru").label).toBe("baru");
  });
  it("lihat semua hanya admin dan supervisor", () => {
    expect(bolehLihatSemua(me(["admin"]))).toBe(true);
    expect(bolehLihatSemua(me(["supervisor_cs"]))).toBe(true);
    expect(bolehLihatSemua(me(["cs", "admin_trucking"]))).toBe(false);
  });
});
