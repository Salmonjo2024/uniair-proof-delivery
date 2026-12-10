// Uji unit lapisan pesan (Deno): render placeholder rahasia saat kirim, isi OTP yang disimpan vs
// dikirim, adapter penyedia tanpa kredensial, dan jalur pengirim dengan adapter whatsapp tiruan.
// Jalankan: deno test --allow-env supabase/functions/_shared/pesan_test.ts
// LINK_SECRET di sini nilai uji acak (bukan secret project).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  ADAPTER,
  type HasilKirim,
  isiOtp,
  KODE_TIDAK_DISIMPAN,
  type Pesan,
  PENYEDIA_BELUM_DIKONFIGURASI,
  prosesAntrean,
  renderIsi,
  TAUTAN_TIDAK_BISA_DIBUAT,
} from "./pesan.ts";
import { bacaToken } from "./tautan.ts";

Deno.env.set("LINK_SECRET", crypto.randomUUID() + crypto.randomUUID());
for (const k of ["WHATSAPP_API_URL", "WHATSAPP_API_TOKEN", "WHATSAPP_SENDER", "APP_BASE_URL"]) {
  Deno.env.delete(k);
}

function sama(a: unknown, b: unknown, pesan = "") {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${pesan} diharapkan ${JSON.stringify(b)}, didapat ${JSON.stringify(a)}`);
  }
}
function benar(x: unknown, pesan: string) {
  if (!x) throw new Error(pesan);
}

const LINK = "0b9f6c1e-2d3a-4b5c-8d7e-6f5a4b3c2d1e";
const DASAR = "https://uniair-proof-delivery.lovable.app";
const ISI_TAUTAN =
  "Uniair POD: foto dan unggah POD resi R1 untuk PT A lewat tautan ini: {tautan} (berlaku sampai 7 hari setelah barang tiba).";

async function tokenDari(isi: string): Promise<string> {
  const m = /\/p\/([A-Za-z0-9_.-]+) /.exec(isi);
  benar(m, `tidak ada tautan di: ${isi}`);
  return m![1]!;
}

Deno.test(
  "renderIsi: {tautan} dirender dari link_id + versi, token sah untuk versi itu",
  async () => {
    const r = await renderIsi({ isi: ISI_TAUTAN, link_id: LINK, link_versi: 3 }, DASAR);
    benar(r.ok, "render gagal");
    if (!r.ok) return;
    benar(!r.isi.includes("{tautan}"), "placeholder tersisa");
    benar(r.isi.includes(`${DASAR}/p/`), "URL dasar tidak dipakai");
    sama(await bacaToken(await tokenDari(r.isi)), { linkId: LINK, versi: 3 }, "token");
  },
);

Deno.test("renderIsi: tanpa link_id gagal; {kode} tidak pernah dirender dari antrean", async () => {
  sama(await renderIsi({ isi: ISI_TAUTAN, link_id: null, link_versi: null }, DASAR), {
    ok: false,
    error: TAUTAN_TIDAK_BISA_DIBUAT,
  });
  sama(await renderIsi({ isi: "Kode: {kode}." }, DASAR), {
    ok: false,
    error: KODE_TIDAK_DISIMPAN,
  });
  sama(await renderIsi({ isi: "[SIMULASI] Kode: 123456." }, DASAR), {
    ok: true,
    isi: "[SIMULASI] Kode: 123456.",
  });
});

Deno.test(
  "isiOtp: saluran sungguhan menyimpan {kode}, simulasi menyimpan kode; kirim selalu lengkap",
  () => {
    const templat =
      "Kode Uniair POD untuk resi R1: {kode}. Berlaku 5 menit. Jangan bagikan kode ini.";
    for (const saluran of ["whatsapp", "sms"] as const) {
      const x = isiOtp(templat, "654321", saluran);
      sama(x.simpan, templat, saluran);
      benar(!/[0-9]{6}/.test(x.simpan), `${saluran}: kode tersimpan`);
      benar(x.kirim.includes(": 654321."), `${saluran}: kode tidak terkirim`);
    }
    const s = isiOtp(`[SIMULASI] ${templat}`, "654321", "simulasi");
    sama(s.simpan, s.kirim);
    benar(s.simpan.includes(": 654321."), "simulasi tanpa kode");
  },
);

const pesanWa = (extra: Partial<Pesan> = {}): Pesan => ({
  id: "x",
  penerima: "+628000000001",
  saluran: "whatsapp",
  templat: "tautan_sopir",
  isi: ISI_TAUTAN,
  idempotency_key: "k",
  is_sample: false,
  mode: "langsung",
  link_id: LINK,
  link_versi: 1,
  ...extra,
});

Deno.test(
  "adapter whatsapp: resi contoh ditolak, tanpa kredensial 'penyedia belum dikonfigurasi'",
  async () => {
    sama(await ADAPTER.whatsapp.kirim(pesanWa({ is_sample: true })), {
      ok: false,
      error: "Resi contoh tidak dikirim lewat penyedia",
    });
    sama(await ADAPTER.whatsapp.kirim(pesanWa()), {
      ok: false,
      error: PENYEDIA_BELUM_DIKONFIGURASI,
    });
  },
);

// db tiruan: pengirim_ambil mengembalikan baris sekali, pengirim_tandai dicatat.
function dbTiruan(baris: Pesan[]) {
  const tandai: Record<string, unknown>[] = [];
  let diambil = false;
  const db = {
    rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "pengirim_ambil") {
        const data = diambil ? [] : baris;
        diambil = true;
        return Promise.resolve({ data, error: null });
      }
      if (fn === "pengirim_tandai") {
        tandai.push(args);
        return Promise.resolve({ data: null, error: null });
      }
      throw new Error(`rpc tak terduga ${fn}`);
    },
  } as unknown as SupabaseClient;
  return { db, tandai };
}

Deno.test(
  "prosesAntrean: adapter whatsapp menerima isi yang sudah dirender; baris {kode} gagal",
  async () => {
    const asli = ADAPTER.whatsapp;
    const diterima: Pesan[] = [];
    ADAPTER.whatsapp = {
      kirim(p): Promise<HasilKirim> {
        diterima.push(p);
        return Promise.resolve({ ok: true });
      },
    };
    try {
      const { db, tandai } = dbTiruan([
        pesanWa({ id: "tautan", link_versi: 2 }),
        pesanWa({
          id: "otp",
          templat: "otp",
          isi: "Kode: {kode}.",
          link_id: null,
          link_versi: null,
        }),
      ]);
      const r = await prosesAntrean(db);
      sama(r, { terkirim: 1, gagal: 1, diulang: 0 }, "ringkasan");
      sama(diterima.length, 1, "jumlah kiriman");
      benar(!diterima[0]!.isi.includes("{tautan}"), "placeholder terkirim");
      sama(await bacaToken(await tokenDari(diterima[0]!.isi)), { linkId: LINK, versi: 2 }, "token");
      sama(
        tandai.map((t) => [t["_id"], t["_ok"], t["_error"]]),
        [
          ["tautan", true, null],
          ["otp", false, KODE_TIDAK_DISIMPAN],
        ],
        "tandai",
      );
    } finally {
      ADAPTER.whatsapp = asli;
    }
  },
);
