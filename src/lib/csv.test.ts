import { describe, expect, it } from "vitest";
import { detectDelimiter, parseCsv, readShipmentCsv, toCsv } from "./csv";

const HEADER =
  "no_resi,no_ti,no_job,customer,alamat,jumlah_koli,nama_sopir,hp_sopir,vendor,email_cs,arrival_at";

describe("parseCsv", () => {
  it("handles quotes, escaped quotes, embedded newlines and CRLF", () => {
    const rows = parseCsv('a,"b, c","say ""hi"""\r\n"multi\nline",2,3\r\n');
    expect(rows).toEqual([
      { cells: ["a", "b, c", 'say "hi"'], line: 1 },
      { cells: ["multi\nline", "2", "3"], line: 2 },
    ]);
  });

  it("skips blank lines and keeps original line numbers", () => {
    const rows = parseCsv("h1,h2\n\nx,y\n");
    expect(rows.map((r) => r.line)).toEqual([1, 3]);
  });

  it("detects semicolon-delimited Excel exports and strips BOM", () => {
    const text = "\uFEFFa;b\n1;2";
    expect(detectDelimiter(text)).toBe(";");
    expect(parseCsv(text)).toEqual([
      { cells: ["a", "b"], line: 1 },
      { cells: ["1", "2"], line: 2 },
    ]);
  });

  it("rejects an unterminated quote", () => {
    expect(() => parseCsv('a,"b\n')).toThrow(/tidak ditutup/);
  });
});

describe("readShipmentCsv", () => {
  it("maps columns by header name in any order and case", () => {
    const shuffled = HEADER.split(",").reverse().join(",").toUpperCase();
    const values = "2026-12-09 10:00,cs@x.id,,0812,Budi,3,Jl A,PT A,JOB1,TI1,RS-1";
    const res = readShipmentCsv(`${shuffled}\n${values}`);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rows[0]).toMatchObject({
      _baris: 2,
      no_resi: "RS-1",
      customer: "PT A",
      jumlah_koli: "3",
      hp_sopir: "0812",
      vendor: "",
      arrival_at: "2026-12-09 10:00",
    });
  });

  it("reports missing required columns", () => {
    const res = readShipmentCsv("no_resi,customer\nRS-1,PT A");
    expect(res).toEqual({ ok: false, error: expect.stringContaining("no_ti") });
  });

  it("rejects a header-only file", () => {
    expect(readShipmentCsv(HEADER)).toEqual({ ok: false, error: "File hanya berisi baris judul" });
  });
});

describe("toCsv", () => {
  it("quotes values containing delimiters or quotes", () => {
    expect(toCsv(["a", "b"], [["x,y", 'he said "ok"']])).toBe('a,b\r\n"x,y","he said ""ok"""');
  });
});
