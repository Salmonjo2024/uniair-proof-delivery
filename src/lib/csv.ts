// Parser CSV kecil (RFC 4180): tanda kutip, koma/titik koma, CRLF, dan BOM.
// Excel berbahasa Indonesia sering memakai titik koma, jadi pemisah ditebak dari baris judul.

export const SHIPMENT_CSV_COLUMNS = [
  "no_resi",
  "no_ti",
  "no_job",
  "customer",
  "alamat",
  "jumlah_koli",
  "nama_sopir",
  "hp_sopir",
  "vendor",
  "email_cs",
  "arrival_at",
] as const;

export type ShipmentCsvColumn = (typeof SHIPMENT_CSV_COLUMNS)[number];
export type ShipmentCsvRow = Record<ShipmentCsvColumn, string> & { _baris: number };

export function detectDelimiter(text: string): "," | ";" {
  const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semicolons = (firstLine.match(/;/g) ?? []).length;
  return semicolons > commas ? ";" : ",";
}

/** Mengembalikan baris beserta nomor baris aslinya di file (dimulai dari 1). */
export function parseCsv(
  text: string,
  delimiter = detectDelimiter(text),
): { cells: string[]; line: number }[] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let rowStart = 1;

  const endField = () => {
    cells.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (cells.some((c) => c.trim() !== "")) rows.push({ cells, line: rowStart });
    cells = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
    } else if (ch === '"' && field === "") {
      inQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRow();
      line++;
      rowStart = line;
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error(`Tanda kutip tidak ditutup mulai baris ${rowStart}`);
  if (field !== "" || cells.length > 0) endRow();
  return rows;
}

export type ShipmentCsvResult = { ok: true; rows: ShipmentCsvRow[] } | { ok: false; error: string };

export function readShipmentCsv(text: string): ShipmentCsvResult {
  let parsed;
  try {
    parsed = parseCsv(text);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (parsed.length === 0) return { ok: false, error: "File kosong" };

  const header = parsed[0]!.cells.map((h) => h.trim().toLowerCase());
  const missing = SHIPMENT_CSV_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0) {
    return { ok: false, error: `Kolom wajib tidak ada: ${missing.join(", ")}` };
  }
  const index = Object.fromEntries(
    SHIPMENT_CSV_COLUMNS.map((c) => [c, header.indexOf(c)]),
  ) as Record<ShipmentCsvColumn, number>;

  const rows = parsed.slice(1).map(({ cells, line }) => {
    const row = { _baris: line } as ShipmentCsvRow;
    for (const c of SHIPMENT_CSV_COLUMNS) row[c] = (cells[index[c]] ?? "").trim();
    return row;
  });
  if (rows.length === 0) return { ok: false, error: "File hanya berisi baris judul" };
  return { ok: true, rows };
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
}

/** Isi berkas CSV siap unduh: BOM UTF-8 di depan agar Excel membaca huruf non-ASCII dengan benar. */
export function csvBlob(text: string): Blob {
  return new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" });
}

/** Mengunduh teks CSV sebagai berkas (dengan BOM untuk Excel). */
export function unduhCsv(namaFile: string, text: string) {
  const url = URL.createObjectURL(csvBlob(text));
  const a = document.createElement("a");
  a.href = url;
  a.download = namaFile;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Menetralkan sel TEKS yang bisa dijalankan sebagai rumus oleh Excel/Sheets (awalan `=`, `+`, `-`,
 * `@`, tab, atau CR) dengan menambah tanda kutip tunggal di depan. Hanya untuk teks bebas; jangan
 * dipakai pada sel angka (angka negatif harus tetap angka).
 */
export function netralkanRumus(v: string | null | undefined): string {
  const s = v ?? "";
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}
