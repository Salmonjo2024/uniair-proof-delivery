import { describe, expect, it } from "vitest";
import { pastikanDbUji } from "../../scripts/penjaga-db.mjs";

// Klien tiruan: mencatat saringan dan mengembalikan jumlah resi bukan contoh.
function klien(count: number | null, error: { message: string } | null = null) {
  const saringan: unknown[][] = [];
  const q = {
    select: (...a: unknown[]) => (saringan.push(["select", ...a]), q),
    eq: (...a: unknown[]) => (saringan.push(["eq", ...a]), q),
    not: (...a: unknown[]) => {
      saringan.push(["not", ...a]);
      return Promise.resolve({ count, error });
    },
  };
  return { service: { from: (t: string) => (saringan.push(["from", t]), q) }, saringan };
}

describe("penjaga DB uji bersama", () => {
  it("lolos bila hanya ada resi contoh (resi uji sementara RS-CONTOH-UJI- diabaikan)", async () => {
    const { service, saringan } = klien(0);
    await expect(pastikanDbUji(service, {})).resolves.toEqual({
      dilewati: false,
      resiBukanContoh: 0,
    });
    expect(saringan).toContainEqual(["eq", "is_sample", false]);
    expect(saringan).toContainEqual(["not", "no_resi", "like", "RS-CONTOH-UJI-%"]);
  });

  it("menolak bila ada resi bukan contoh, dengan pesan yang jelas", async () => {
    const { service } = klien(3);
    await expect(pastikanDbUji(service, {})).rejects.toThrow(
      /3 resi bukan contoh .*staging atau Supabase branch.*UJI_DB_BERSAMA=izinkan/,
    );
    await expect(pastikanDbUji(service, { UJI_DB_BERSAMA: "ya" })).rejects.toThrow();
  });

  it("izin eksplisit UJI_DB_BERSAMA=izinkan melewati penolakan", async () => {
    const { service } = klien(3);
    await expect(pastikanDbUji(service, { UJI_DB_BERSAMA: "izinkan" })).resolves.toEqual({
      dilewati: true,
      resiBukanContoh: 3,
    });
  });

  it("galat saat memeriksa menghentikan uji", async () => {
    const { service } = klien(null, { message: "jaringan" });
    await expect(pastikanDbUji(service, {})).rejects.toThrow(/gagal memeriksa resi/);
  });
});
