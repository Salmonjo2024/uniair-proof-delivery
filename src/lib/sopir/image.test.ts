import { describe, expect, it } from "vitest";
import { analisisPiksel, peringatanDari, ukuranTarget } from "./image";

function gambar(lebar: number, tinggi: number, nilai: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(lebar * tinggi * 4);
  for (let y = 0; y < tinggi; y++) {
    for (let x = 0; x < lebar; x++) {
      const i = (y * lebar + x) * 4;
      const v = nilai(x, y);
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

describe("ukuranTarget", () => {
  it("mengecilkan sisi terpanjang menjadi 2000 px dan menjaga rasio", () => {
    expect(ukuranTarget(4000, 3000)).toEqual({ lebar: 2000, tinggi: 1500 });
    expect(ukuranTarget(3024, 4032)).toEqual({ lebar: 1500, tinggi: 2000 });
  });

  it("tidak membesarkan foto kecil", () => {
    expect(ukuranTarget(1200, 800)).toEqual({ lebar: 1200, tinggi: 800 });
  });
});

describe("analisis kualitas foto", () => {
  it("foto gelap dan polos ditandai gelap dan buram", () => {
    const stat = analisisPiksel(
      gambar(100, 100, () => 20),
      100,
      100,
    );
    expect(peringatanDari(stat)).toEqual(["gelap", "buram"]);
  });

  it("dokumen terang dengan tulisan tajam tidak diberi peringatan", () => {
    // Latar putih dengan garis hitam tipis setiap 4 piksel, seperti baris tulisan.
    const stat = analisisPiksel(
      gambar(200, 200, (x, y) => (y % 4 === 0 && x > 10 && x < 190 ? 0 : 245)),
      200,
      200,
    );
    expect(stat.luminans).toBeGreaterThan(150);
    expect(peringatanDari(stat)).toEqual([]);
  });

  it("dokumen terang tetapi tanpa tepi tajam ditandai buram", () => {
    const stat = analisisPiksel(
      gambar(200, 200, (x) => 180 + Math.round(x / 10)),
      200,
      200,
    );
    expect(peringatanDari(stat)).toEqual(["buram"]);
  });
});
