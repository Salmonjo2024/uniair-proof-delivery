import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/session";
import type { AntreanRow } from "@/lib/trucking";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));

import {
  bolehPutuskan,
  bolehTerima,
  capDiganti,
  CHECKLIST_ITEM,
  CHECKLIST_KOSONG,
  checklistKirim,
  bacaGalat,
  GalatAksi,
  inputWib,
  izinAksi,
  kirimAtasNama,
  unggahBukti,
  validasiAsli,
  validasiPengajuan,
  validasiTolak,
  validasiUnggahAtasNama,
  wibKeIso,
  type Checklist,
} from "./aksi-pod";

const semua: Checklist = {
  resi_cocok: true,
  ttd_nama: true,
  cap: true,
  koli_catatan: true,
  halaman_terbaca: true,
};

describe("checklist verifikasi", () => {
  it("memakai kunci JSON persis dan label spec (a)-(e)", () => {
    expect(CHECKLIST_ITEM.map((i) => [i.huruf, i.key])).toEqual([
      ["a", "resi_cocok"],
      ["b", "ttd_nama"],
      ["c", "cap"],
      ["d", "koli_catatan"],
      ["e", "halaman_terbaca"],
    ]);
    expect(CHECKLIST_ITEM[2]!.label).toBe("Cap perusahaan customer ada dan terbaca");
  });

  it("terima hanya bila semua tercentang", () => {
    expect(bolehTerima(CHECKLIST_KOSONG, false)).toBe(false);
    expect(bolehTerima(semua, false)).toBe(true);
    for (const { key } of CHECKLIST_ITEM) {
      expect(bolehTerima({ ...semua, [key]: false }, false)).toBe(false);
    }
  });

  it("(c) boleh diganti pengecualian disetujui, poin lain tetap wajib", () => {
    const tanpaCap = { ...semua, cap: false };
    expect(bolehTerima(tanpaCap, true)).toBe(true);
    expect(bolehTerima({ ...tanpaCap, ttd_nama: false }, true)).toBe(false);
    expect(capDiganti({ status: "disetujui" })).toBe(true);
    expect(capDiganti({ status: "diajukan" })).toBe(false);
    expect(capDiganti({ status: "ditolak" })).toBe(false);
    expect(capDiganti(null)).toBe(false);
  });

  it("sopir melaporkan cap tidak tersedia: terima hanya dengan pengecualian disetujui", () => {
    // Sama dengan terima_pod: cap_tidak_tersedia tanpa pengecualian disetujui selalu ditolak server,
    // walau poin (c) dicentang.
    expect(bolehTerima(semua, false, true)).toBe(false);
    expect(bolehTerima({ ...semua, cap: false }, true, true)).toBe(true);
    expect(bolehTerima({ ...semua, cap: false, koli_catatan: false }, true, true)).toBe(false);
    expect(bolehTerima(semua, false, false)).toBe(true);
  });

  it("checklist yang dikirim: cap false bila diganti pengecualian", () => {
    expect(checklistKirim({ ...semua, cap: true }, true).cap).toBe(false);
    expect(checklistKirim(semua, false)).toEqual(semua);
  });
});

function me(o: Partial<Me> & Pick<Me, "roles">): Me {
  return { userId: "u-me", email: "x@example.com", nama: "Saya", vendorId: null, ...o };
}
function resi(o: Partial<AntreanRow> = {}): AntreanRow {
  return {
    id: "s1",
    no_resi: "RS-1",
    cs_id: "u-me",
    vendor_id: null,
    driver_id: "d1",
    photo_status: "MENUNGGU_VERIFIKASI",
    original_status: "BELUM_DITERIMA",
    arrival_at: "2026-12-10T00:00:00Z",
    skor_urgensi: 0,
    ...o,
  } as AntreanRow;
}

describe("izinAksi per peran", () => {
  it("cs pemilik: verifikasi, ajukan, asli, tautan, ganti sopir; bukan putuskan", () => {
    const i = izinAksi(me({ roles: ["cs"] }), resi());
    expect(i).toMatchObject({
      verifikasi: true,
      ajukanPengecualian: true,
      putuskanPengecualian: false,
      tandaiAsli: true,
      tautan: true,
      gantiSopir: true,
      unggahAtasNama: false,
    });
  });

  it("cs lain (bukan pemilik) tidak mendapat aksi apa pun", () => {
    const i = izinAksi(me({ roles: ["cs"], userId: "u-lain" }), resi());
    expect(Object.values(i).some(Boolean)).toBe(false);
  });

  it("supervisor_cs: verifikasi, ajukan, putuskan, tautan; tanpa asli/ganti sopir/unggah", () => {
    const i = izinAksi(me({ roles: ["supervisor_cs"], userId: "u-sup" }), resi());
    expect(i).toMatchObject({
      verifikasi: true,
      ajukanPengecualian: true,
      putuskanPengecualian: true,
      tandaiAsli: false,
      tautan: true,
      gantiSopir: false,
      unggahAtasNama: false,
    });
  });

  it("admin_trucking: asli, tautan, ganti sopir, unggah; tanpa verifikasi", () => {
    const i = izinAksi(me({ roles: ["admin_trucking"], userId: "u-t" }), resi());
    expect(i).toMatchObject({
      verifikasi: false,
      ajukanPengecualian: false,
      putuskanPengecualian: false,
      tandaiAsli: true,
      tautan: true,
      gantiSopir: true,
      unggahAtasNama: false,
    });
    expect(
      izinAksi(me({ roles: ["admin_trucking"] }), resi({ photo_status: "BELUM_DIUNGGAH" }))
        .unggahAtasNama,
    ).toBe(true);
  });

  it("admin: semua aksi sesuai status", () => {
    const a = me({ roles: ["admin"], userId: "u-a" });
    const i = izinAksi(a, resi({ photo_status: "DITOLAK" }));
    expect(i).toMatchObject({
      verifikasi: true,
      putuskanPengecualian: true,
      tandaiAsli: true,
      tautan: true,
      gantiSopir: true,
      unggahAtasNama: true,
    });
  });

  it("vendor_koordinator: hanya ganti sopir, hanya untuk resi vendornya", () => {
    const v = me({ roles: ["vendor_koordinator"], vendorId: "v1", userId: "u-v" });
    expect(Object.entries(izinAksi(v, resi({ vendor_id: "v1" }))).filter(([, b]) => b)).toEqual([
      ["gantiSopir", true],
    ]);
    expect(izinAksi(v, resi({ vendor_id: "v2" })).gantiSopir).toBe(false);
  });

  it("resi yang sudah diterima: tanpa tautan, ganti sopir, unggah; asli yang sudah dicatat disembunyikan", () => {
    const i = izinAksi(
      me({ roles: ["admin"] }),
      resi({ photo_status: "DITERIMA", original_status: "DITERIMA_KANTOR" }),
    );
    expect(i).toMatchObject({
      tautan: false,
      gantiSopir: false,
      unggahAtasNama: false,
      tandaiAsli: false,
    });
  });

  it("asli butuh resi yang sudah tiba", () => {
    expect(izinAksi(me({ roles: ["admin"] }), resi({ arrival_at: null })).tandaiAsli).toBe(false);
  });
});

describe("pengaju tidak boleh memutuskan pengajuannya sendiri", () => {
  const e = { status: "diajukan" as const, diajukan_oleh: "u-cs" };
  it("pengaju: tidak boleh (juga bila ia supervisor)", () => {
    expect(bolehPutuskan({ userId: "u-cs" }, e)).toBe(false);
  });
  it("orang lain: boleh bila masih diajukan", () => {
    expect(bolehPutuskan({ userId: "u-sup" }, e)).toBe(true);
    expect(bolehPutuskan({ userId: "u-sup" }, { ...e, status: "disetujui" })).toBe(false);
    expect(bolehPutuskan(null, e)).toBe(false);
  });
});

describe("validasi isian", () => {
  it("tolak: alasan wajib, lainnya wajib catatan", () => {
    expect(validasiTolak("", "")).toMatch(/Pilih alasan/);
    expect(validasiTolak("buram", "")).toBeNull();
    expect(validasiTolak("lainnya", "   ")).toMatch(/wajib disertai catatan/);
    expect(validasiTolak("lainnya", "Foto terpotong")).toBeNull();
    expect(validasiTolak("buram", "x".repeat(1001))).toMatch(/1000/);
  });
  it("pengajuan pengecualian: alasan dan foto bukti wajib", () => {
    expect(validasiPengajuan("", true)).toMatch(/alasan/);
    expect(validasiPengajuan("Tidak ada cap", false)).toMatch(/foto bukti/);
    expect(validasiPengajuan("Tidak ada cap", true)).toBeNull();
  });
  it("tandai asli: tanggal, penerima, dan centang cocok wajib", () => {
    const ok = { diterimaIso: "2026-12-10T03:00:00.000Z", penerima: "Rina", cocok: true };
    expect(validasiAsli(ok)).toBeNull();
    expect(validasiAsli({ ...ok, diterimaIso: null })).toMatch(/tanggal/);
    expect(validasiAsli({ ...ok, penerima: " " })).toMatch(/penerima/);
    expect(validasiAsli({ ...ok, cocok: false })).toMatch(/Cocok dengan foto/);
  });
  it("unggah atas nama: 1-10 foto, penerima, alasan bila tanpa cap", () => {
    const ok = { jumlahFoto: 2, penerima: "Siti", tanpaCap: false, alasanTanpaCap: "" };
    expect(validasiUnggahAtasNama(ok)).toBeNull();
    expect(validasiUnggahAtasNama({ ...ok, jumlahFoto: 0 })).toMatch(/minimal satu/);
    expect(validasiUnggahAtasNama({ ...ok, jumlahFoto: 11 })).toMatch(/Maksimal 10/);
    expect(validasiUnggahAtasNama({ ...ok, penerima: "" })).toMatch(/penerima/);
    expect(validasiUnggahAtasNama({ ...ok, tanpaCap: true })).toMatch(/alasan/);
    expect(
      validasiUnggahAtasNama({ ...ok, tanpaCap: true, alasanTanpaCap: "Tidak ada" }),
    ).toBeNull();
  });
});

describe("tanggal-jam WIB", () => {
  it("inputWib menampilkan waktu dinding WIB", () => {
    expect(inputWib(new Date("2026-12-10T00:05:00Z"))).toBe("2026-12-10T07:05");
    expect(inputWib(new Date("2026-12-10T17:30:00Z"))).toBe("2026-12-11T00:30");
  });
  it("wibKeIso mengartikan nilai sebagai WIB (UTC+7)", () => {
    expect(wibKeIso("2026-12-10T07:05")).toBe("2026-12-10T00:05:00.000Z");
    expect(wibKeIso("")).toBeNull();
    expect(wibKeIso("bukan tanggal")).toBeNull();
  });
  it("bolak-balik tetap sama", () => {
    const d = new Date("2026-12-10T09:41:00Z");
    expect(wibKeIso(inputWib(d))).toBe(d.toISOString());
  });
});

function galatHttp(status: number, body: unknown) {
  return { context: new Response(JSON.stringify(body), { status }), message: "non-2xx" };
}

describe("pemanggilan pod-staf", () => {
  beforeEach(() => invoke.mockReset());

  it("unggahBukti mengirim JPEG dengan header resi dan mengembalikan path", async () => {
    invoke.mockResolvedValue({ data: { ok: true, path: "s1/pengecualian/a.jpg" }, error: null });
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
    expect(await unggahBukti("s1", blob)).toBe("s1/pengecualian/a.jpg");
    expect(invoke).toHaveBeenCalledWith("pod-staf?aksi=bukti", {
      body: blob,
      headers: { "Content-Type": "image/jpeg", "x-shipment": "s1" },
    });
  });

  it("galat server dibawa apa adanya (pesan, kode, status)", async () => {
    invoke.mockResolvedValue({
      data: null,
      error: galatHttp(413, { kode: "ukuran", error: "Foto terlalu besar (maks. 5 MB)." }),
    });
    const e = await unggahBukti("s1", new Blob(["x"])).catch((x) => x);
    expect(e).toBeInstanceOf(GalatAksi);
    expect(e).toMatchObject({
      message: "Foto terlalu besar (maks. 5 MB).",
      kode: "ukuran",
      status: 413,
    });
  });

  const isian = (n = 2, tanpaCap = false) => ({
    shipmentId: "s1",
    kiriman: "k1",
    halaman: Array.from({ length: n }, () => ({ blob: new Blob(["x"]), peringatan: ["buram"] })),
    namaPenerima: " Siti ",
    catatan: "",
    tanpaCap,
    alasanTanpaCap: tanpaCap ? " Cap dibawa pusat " : "",
  });

  it("kirimAtasNama: unggah per halaman lalu kirim dengan client_submission_id yang sama", async () => {
    invoke.mockResolvedValue({ data: { ok: true, versi: 2 }, error: null });
    const selesai: number[] = [];
    const r = await kirimAtasNama(isian(2), (n) => selesai.push(n));
    expect(r).toEqual({ versi: 2, ulang: false });
    expect(selesai).toEqual([1, 2]);
    const panggilan = invoke.mock.calls.map((c) => c[0]);
    expect(panggilan).toEqual([
      "pod-staf?aksi=unggah",
      "pod-staf?aksi=unggah",
      "pod-staf?aksi=kirim",
    ]);
    expect(invoke.mock.calls[1]![1].headers).toMatchObject({
      "x-kiriman": "k1",
      "x-halaman": "2",
      "x-shipment": "s1",
    });
    expect(invoke.mock.calls[2]![1].body).toEqual({
      shipment_id: "s1",
      kiriman: "k1",
      nama_penerima: "Siti",
      cap_ok: true,
      cap_tidak_tersedia: false,
      halaman: [
        { halaman: 1, peringatan: ["buram"] },
        { halaman: 2, peringatan: ["buram"] },
      ],
    });
  });

  it("tanpa cap: alasan ikut terkirim, cap_ok false", async () => {
    invoke.mockResolvedValue({ data: { ok: true, versi: 1 }, error: null });
    await kirimAtasNama(isian(1, true));
    expect(invoke.mock.calls[1]![1].body).toMatchObject({
      cap_ok: false,
      cap_tidak_tersedia: true,
      alasan_tanpa_cap: "Cap dibawa pusat",
    });
  });

  it("409 sudah_terkirim saat unggah: berhenti mengunggah, lanjut kirim, terima ulang:true", async () => {
    invoke
      .mockResolvedValueOnce({ data: { ok: true }, error: null })
      .mockResolvedValueOnce({
        data: null,
        error: galatHttp(409, { kode: "sudah_terkirim", error: "POD sudah terkirim." }),
      })
      .mockResolvedValueOnce({ data: { ok: true, versi: 3, ulang: true }, error: null });
    const r = await kirimAtasNama(isian(3));
    expect(r).toEqual({ versi: 3, ulang: true });
    expect(invoke.mock.calls.map((c) => c[0])).toEqual([
      "pod-staf?aksi=unggah",
      "pod-staf?aksi=unggah",
      "pod-staf?aksi=kirim",
    ]);
  });

  it("galat lain saat unggah menghentikan proses tanpa memanggil kirim", async () => {
    invoke.mockResolvedValue({
      data: null,
      error: galatHttp(403, { kode: "tidak_berhak", error: "Anda tidak berhak." }),
    });
    await expect(kirimAtasNama(isian(2))).rejects.toMatchObject({ message: "Anda tidak berhak." });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("bacaGalat (satu-satunya pembaca galat Edge Function)", () => {
  it("memakai pesan, kode, dan status dari body JSON server", async () => {
    const e = await bacaGalat(
      galatHttp(403, { kode: "tidak_berhak", error: "Anda tidak berhak." }),
    );
    expect(e).toBeInstanceOf(GalatAksi);
    expect(e).toMatchObject({ message: "Anda tidak berhak.", kode: "tidak_berhak", status: 403 });
  });

  it("body tanpa field error: jatuh ke pesan galat asli, status tetap terbaca", async () => {
    const e = await bacaGalat(galatHttp(500, { x: 1 }));
    expect(e).toMatchObject({ message: "non-2xx", kode: null, status: 500 });
  });

  it("body bukan JSON: jatuh ke pesan galat asli", async () => {
    const e = await bacaGalat({
      context: new Response("<html>", { status: 502 }),
      message: "gagal",
    });
    expect(e).toMatchObject({ message: "gagal", kode: null, status: 502 });
  });

  it("galat tanpa Response (jaringan, galat biasa): pesan galat atau pesan umum", async () => {
    expect(await bacaGalat(new Error("Failed to fetch"))).toMatchObject({
      message: "Failed to fetch",
      kode: null,
      status: null,
    });
    expect((await bacaGalat(undefined)).message).toBe("Terjadi kesalahan. Coba lagi.");
  });
});
