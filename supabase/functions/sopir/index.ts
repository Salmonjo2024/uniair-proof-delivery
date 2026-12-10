// API publik halaman sopir (/p/:token). Sopir tidak punya akun: akses lewat token tautan (HMAC)
// lalu OTP, menghasilkan sesi 24 jam untuk satu resi. Semua akses database dan storage lewat
// fungsi sopir_* dengan service role; halaman sopir tidak pernah menyentuh database langsung.
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors, json } from "../_shared/http.ts";
import {
  bacaIsianKiriman,
  bacaJpeg,
  bacaJson,
  BUCKET,
  buangBadan,
  kirimanTercatat,
  PESAN_POD,
  UUID_RE,
} from "../_shared/pod.ts";
import { isiOtp, kirimSegera } from "../_shared/pesan.ts";
import { acak, bacaToken, hashOtp, kodeOtp, sha256 } from "../_shared/tautan.ts";

const EXTRA_HEADERS = ["x-sesi", "x-kiriman", "x-halaman"];

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Satu pesan untuk semua alasan tautan gagal, agar tidak membocorkan apakah resi ada.
const TAUTAN_TIDAK_BERLAKU = {
  kode: "tautan_tidak_berlaku",
  error: "Tautan tidak berlaku. Minta tautan baru ke CS Uniair.",
};

const PESAN: Record<string, string> = {
  ...PESAN_POD,
  batas_kirim: "Kode sudah dikirim 3 kali dalam 1 jam. Coba lagi nanti.",
  kode_salah: "Kode salah.",
  kode_kedaluwarsa: "Kode sudah tidak berlaku. Minta kode baru.",
  terlalu_banyak: "Terlalu banyak percobaan. Minta kode baru.",
  sesi_habis: "Sesi berakhir. Masukkan kode baru untuk melanjutkan.",
  pengiriman_belum_tersedia:
    "Pengiriman kode lewat WhatsApp/SMS belum tersedia. Hubungi CS Uniair.",
};

type Handler = (req: Request, origin: string | null, ip: string) => Promise<Response>;

const gagal = (kode: string, status: number, origin: string | null, extra: object = {}) =>
  json(
    { kode, error: PESAN[kode] ?? "Permintaan gagal.", ...extra },
    status,
    origin,
    EXTRA_HEADERS,
  );

const ok = (body: object, origin: string | null) => json(body, 200, origin, EXTRA_HEADERS);

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function batasLaju(kunci: string, detik: number, maks: number): Promise<boolean> {
  return rpc<boolean>("hit_rate_limit", { _kunci: kunci, _detik: detik, _maks: maks });
}

function samarkanHp(hp: string): string {
  return `nomor berakhiran ${hp.slice(-4)}`;
}

// ---------------------------------------------------------------- aksi
const buka: Handler = async (req, origin) => {
  const body = await bacaJson(req);
  const t = await bacaToken(body?.["token"]);
  const info = t
    ? await rpc<{ hp: string } | null>("sopir_buka", { _link_id: t.linkId, _versi: t.versi })
    : null;
  if (!info) return json(TAUTAN_TIDAK_BERLAKU, 404, origin, EXTRA_HEADERS);
  return ok({ ok: true, tujuan: samarkanHp(info.hp) }, origin);
};

const kirimOtp: Handler = async (req, origin, ip) => {
  if (!(await batasLaju(`otp_ip:${ip}`, 3600, 60))) return gagal("terlalu_cepat", 429, origin);
  const body = await bacaJson(req);
  const t = await bacaToken(body?.["token"]);
  const info = t
    ? await rpc<{ hp: string; is_sample: boolean } | null>("sopir_buka", {
        _link_id: t.linkId,
        _versi: t.versi,
      })
    : null;
  if (!t || !info) return json(TAUTAN_TIDAK_BERLAKU, 404, origin, EXTRA_HEADERS);
  // Saluran menurut mode pesan: simulasi hanya untuk resi contoh (mode simulasi), whatsapp hanya
  // untuk resi bukan contoh (mode langsung). Selain itu (resi bukan contoh pada mode simulasi, resi
  // contoh pada mode langsung, atau mode ditahan) kode tidak bisa dikirim.
  const saluran = await rpc<"simulasi" | "whatsapp" | null>("saluran_pesan", {
    _is_sample: info.is_sample,
  });
  if (!saluran) return gagal("pengiriman_belum_tersedia", 503, origin);

  const kode = kodeOtp();
  const hasil = await rpc<{
    ok: boolean;
    kode?: string;
    challenge_id?: string;
    hp?: string;
    shipment_id?: string;
    no_resi?: string;
  }>("sopir_otp_buat", {
    _link_id: t.linkId,
    _versi: t.versi,
    _code_hash: await hashOtp(t.linkId, kode),
  });
  if (!hasil.ok) {
    if (hasil.kode === "tautan_tidak_berlaku") {
      return json(TAUTAN_TIDAK_BERLAKU, 404, origin, EXTRA_HEADERS);
    }
    return gagal(hasil.kode!, 429, origin);
  }
  // Lewat lapisan pesan: dicatat di messages_outbox lalu dikirim adapter. Kode hanya disimpan untuk
  // simulasi (resi contoh, terbaca admin di Kotak keluar); saluran sungguhan menyimpan {kode} dan
  // kodenya dikirim dari memori, tanpa percobaan ulang dari antrean.
  const templat = await rpc<string>("isi_templat_pesan", {
    _kode: "otp",
    _vars: { no_resi: hasil.no_resi },
    _simulasi: saluran === "simulasi",
  });
  const isi = isiOtp(templat, kode, saluran);
  const terkirim = await kirimSegera(db, {
    shipment_id: hasil.shipment_id!,
    penerima: hasil.hp!,
    saluran,
    templat: "otp",
    isi: isi.simpan,
    isiKirim: isi.kirim,
    idempotency_key: `otp:${hasil.challenge_id}`,
    is_sample: info.is_sample,
  });
  if (!terkirim) return gagal("pengiriman_belum_tersedia", 503, origin);
  return ok({ ok: true, tujuan: samarkanHp(info.hp), berlaku_detik: 300 }, origin);
};

const cekOtp: Handler = async (req, origin) => {
  const body = await bacaJson(req);
  const t = await bacaToken(body?.["token"]);
  if (!t) return json(TAUTAN_TIDAK_BERLAKU, 404, origin, EXTRA_HEADERS);
  const kode = body?.["kode"];
  if (typeof kode !== "string" || !/^[0-9]{6}$/.test(kode)) return gagal("kode_salah", 400, origin);
  const sesi = acak(32);
  const hasil = await rpc<{ ok: boolean; kode?: string; sisa?: number; expires_at?: string }>(
    "sopir_otp_cek",
    {
      _link_id: t.linkId,
      _versi: t.versi,
      _code_hash: await hashOtp(t.linkId, kode),
      _session_hash: await sha256(sesi),
    },
  );
  if (!hasil.ok) {
    if (hasil.kode === "tautan_tidak_berlaku") {
      return json(TAUTAN_TIDAK_BERLAKU, 404, origin, EXTRA_HEADERS);
    }
    return gagal(hasil.kode!, 400, origin, hasil.sisa !== undefined ? { sisa: hasil.sisa } : {});
  }
  return ok({ ok: true, sesi, expires_at: hasil.expires_at }, origin);
};

const status: Handler = async (req, origin) => {
  const body = await bacaJson(req);
  const sesi = body?.["sesi"];
  if (typeof sesi !== "string" || sesi.length > 100) return gagal("sesi_habis", 401, origin);
  const data = await rpc<Record<string, unknown> | null>("sopir_status", {
    _session_hash: await sha256(sesi),
  });
  if (!data) return gagal("sesi_habis", 401, origin);
  return ok({ ok: true, resi: data }, origin);
};

const unggah: Handler = async (req, origin) => {
  const sesi = req.headers.get("x-sesi") ?? "";
  const kiriman = req.headers.get("x-kiriman") ?? "";
  const halaman = Number(req.headers.get("x-halaman"));
  if (!sesi || sesi.length > 100) return gagal("sesi_habis", 401, origin);
  if (!UUID_RE.test(kiriman) || !Number.isInteger(halaman) || halaman < 1 || halaman > 10) {
    return gagal("halaman_tidak_valid", 400, origin);
  }
  const hash = await sha256(sesi);
  if (!(await batasLaju(`unggah:${hash}`, 600, 80))) return gagal("terlalu_cepat", 429, origin);

  const info = await rpc<{ shipment_id: string; boleh_unggah: boolean } | null>("sopir_sesi", {
    _session_hash: hash,
  });
  if (!info) return gagal("sesi_habis", 401, origin);
  if (!info.boleh_unggah) return gagal("sudah_terkirim", 409, origin);
  // Kiriman yang sudah tercatat (misalnya jawaban kirim sebelumnya hilang di jalan) tidak boleh
  // ditimpa; klien sopir lanjut ke kirim dan mendapat ulang: true.
  if (await kirimanTercatat(db, kiriman)) return gagal("sudah_terkirim", 409, origin);

  const bytes = await bacaJpeg(req);
  if (!(bytes instanceof Uint8Array)) return gagal(bytes.kode, bytes.status, origin);

  const path = `${info.shipment_id}/${kiriman}/${halaman}.jpg`;
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) {
    // Kiriman tercatat di sela pemeriksaan dan unggah: storage menolak menimpa foto tercatat.
    if (await kirimanTercatat(db, kiriman)) return gagal("sudah_terkirim", 409, origin);
    throw new Error(`storage: ${error.message}`);
  }
  return ok({ ok: true, halaman, ukuran: bytes.length }, origin);
};

const kirim: Handler = async (req, origin) => {
  const body = await bacaJson(req);
  const sesi = body?.["sesi"];
  if (typeof sesi !== "string" || sesi.length > 100) return gagal("sesi_habis", 401, origin);
  const isian = bacaIsianKiriman(body, (o) => (o["sumber"] === "galeri" ? "galeri" : "kamera"));
  if ("status" in isian) return gagal(isian.kode, isian.status, origin);
  const { kiriman, halaman } = isian;

  const hash = await sha256(sesi);
  const info = await rpc<{ shipment_id: string } | null>("sopir_sesi", { _session_hash: hash });
  if (!info) return gagal("sesi_habis", 401, origin);

  // Pastikan setiap halaman benar-benar ada di storage sebelum kiriman dicatat.
  const folder = `${info.shipment_id}/${kiriman}`;
  const { data: files, error: listError } = await db.storage
    .from(BUCKET)
    .list(folder, { limit: 20 });
  if (listError) throw new Error(`storage list: ${listError.message}`);
  const ukuran = new Map(
    (files ?? []).map((f) => [f.name, Number((f.metadata as { size?: number } | null)?.size ?? 0)]),
  );
  const daftar = halaman.map((h) => ({
    ...h,
    path: `${folder}/${h.halaman}.jpg`,
    ukuran: ukuran.get(`${h.halaman}.jpg`) ?? 0,
  }));
  if (daftar.some((h) => h.ukuran <= 0)) return gagal("halaman_tidak_valid", 400, origin);

  const hasil = await rpc<{
    ok: boolean;
    kode?: string;
    versi?: number;
    uploaded_at?: string;
    ulang?: boolean;
  }>("sopir_kirim", {
    _session_hash: hash,
    _client_submission_id: kiriman,
    _nama_penerima: isian.namaPenerima,
    _catatan: isian.catatan,
    _cap_tidak_tersedia: isian.capTidakTersedia,
    _alasan_tanpa_cap: isian.alasanTanpaCap,
    _lokasi: isian.lokasi,
    _halaman: daftar,
  });
  if (!hasil.ok) {
    const st = hasil.kode === "sesi_habis" ? 401 : hasil.kode === "sudah_terkirim" ? 409 : 400;
    return gagal(hasil.kode!, st, origin);
  }
  return ok(
    { ok: true, versi: hasil.versi, uploaded_at: hasil.uploaded_at, ulang: hasil.ulang },
    origin,
  );
};

const AKSI: Record<string, Handler> = {
  buka,
  kirim_otp: kirimOtp,
  cek_otp: cekOtp,
  status,
  unggah,
  kirim,
};

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(origin, EXTRA_HEADERS) });
  }
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405, origin);

  const ip =
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "tanpa-ip";
  const aksi = new URL(req.url).searchParams.get("aksi") ?? "";
  const handler = AKSI[aksi];
  if (!handler) return json({ error: "Aksi tidak dikenal" }, 400, origin, EXTRA_HEADERS);

  try {
    const res = (await batasLaju(`ip:${ip}`, 60, 120))
      ? await handler(req, origin, ip)
      : gagal("terlalu_cepat", 429, origin);
    await buangBadan(req);
    return res;
  } catch (e) {
    console.error(aksi, e instanceof Error ? e.message : e);
    return json(
      { kode: "server", error: "Terjadi gangguan. Coba lagi sebentar lagi." },
      500,
      origin,
      EXTRA_HEADERS,
    );
  }
});
