// API publik halaman sopir (/p/:token). Sopir tidak punya akun: akses lewat token tautan (HMAC)
// lalu OTP, menghasilkan sesi 24 jam untuk satu resi. Semua akses database dan storage lewat
// fungsi sopir_* dengan service role; halaman sopir tidak pernah menyentuh database langsung.
import { createClient } from "npm:@supabase/supabase-js@2";
import { cors, json } from "../_shared/http.ts";
import { acak, bacaToken, hashOtp, kodeOtp, sha256 } from "../_shared/tautan.ts";

const EXTRA_HEADERS = ["x-sesi", "x-kiriman", "x-halaman"];
const MAX_BYTES = 5 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUCKET = "pod-photos";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Satu pesan untuk semua alasan tautan gagal, agar tidak membocorkan apakah resi ada.
const TAUTAN_TIDAK_BERLAKU = {
  kode: "tautan_tidak_berlaku",
  error: "Tautan tidak berlaku. Minta tautan baru ke CS Uniair.",
};

const PESAN: Record<string, string> = {
  batas_kirim: "Kode sudah dikirim 3 kali dalam 1 jam. Coba lagi nanti.",
  kode_salah: "Kode salah.",
  kode_kedaluwarsa: "Kode sudah tidak berlaku. Minta kode baru.",
  terlalu_banyak: "Terlalu banyak percobaan. Minta kode baru.",
  sesi_habis: "Sesi berakhir. Masukkan kode baru untuk melanjutkan.",
  sudah_terkirim: "POD untuk resi ini sudah terkirim dan sedang diperiksa CS.",
  jumlah_halaman: "Kirim 1 sampai 10 halaman foto.",
  nama_penerima: "Isi nama penerima.",
  alasan_tanpa_cap: "Tulis alasan customer tidak bisa memberi cap.",
  halaman_tidak_valid: "Data halaman foto tidak lengkap. Coba kirim ulang.",
  kiriman_tidak_valid: "Kiriman tidak valid.",
  pengiriman_belum_tersedia:
    "Pengiriman kode lewat WhatsApp/SMS belum tersedia. Hubungi CS Uniair.",
  terlalu_cepat: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.",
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

async function bacaJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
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
  // Adapter WhatsApp/SMS dibuat di Tahap 4. Sampai saat itu OTP hanya untuk data contoh
  // dan ditulis ke messages_outbox (simulasi), yang hanya bisa dibaca admin.
  if (!info.is_sample) return gagal("pengiriman_belum_tersedia", 503, origin);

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
  const { error } = await db.from("messages_outbox").insert({
    shipment_id: hasil.shipment_id,
    penerima: hasil.hp,
    saluran: "simulasi",
    templat: "otp",
    isi: `[SIMULASI] Kode Uniair POD untuk resi ${hasil.no_resi}: ${kode}. Berlaku 5 menit. Jangan bagikan kode ini.`,
    status: "terkirim",
    sent_at: new Date().toISOString(),
    idempotency_key: `otp:${hasil.challenge_id}`,
  });
  if (error) throw new Error(`messages_outbox: ${error.message}`);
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

  if ((req.headers.get("content-type") ?? "").split(";")[0]!.trim() !== "image/jpeg") {
    return json({ kode: "format", error: "Foto harus JPEG." }, 415, origin, EXTRA_HEADERS);
  }
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) {
    return json(
      { kode: "ukuran", error: "Foto terlalu besar (maks. 5 MB)." },
      413,
      origin,
      EXTRA_HEADERS,
    );
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_BYTES) {
    return json(
      { kode: "ukuran", error: "Foto terlalu besar (maks. 5 MB)." },
      413,
      origin,
      EXTRA_HEADERS,
    );
  }
  // Periksa isi file, bukan hanya header: JPEG selalu diawali FF D8 FF.
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return json({ kode: "format", error: "Foto harus JPEG." }, 415, origin, EXTRA_HEADERS);
  }

  const path = `${info.shipment_id}/${kiriman}/${halaman}.jpg`;
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error(`storage: ${error.message}`);
  return ok({ ok: true, halaman, ukuran: bytes.length }, origin);
};

type HalamanMasuk = { halaman: number; sumber: string; peringatan: string[] };

function bacaLokasi(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const lat = Number(o["lat"]);
  const lng = Number(o["lng"]);
  const akurasi = Number(o["akurasi"]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat, lng, ...(Number.isFinite(akurasi) && akurasi >= 0 ? { akurasi } : {}) };
}

const kirim: Handler = async (req, origin) => {
  const body = await bacaJson(req);
  const sesi = body?.["sesi"];
  const kiriman = body?.["kiriman"];
  if (typeof sesi !== "string" || sesi.length > 100) return gagal("sesi_habis", 401, origin);
  if (typeof kiriman !== "string" || !UUID_RE.test(kiriman)) {
    return gagal("kiriman_tidak_valid", 400, origin);
  }
  const capOk = body?.["cap_ok"] === true;
  const capTidakTersedia = body?.["cap_tidak_tersedia"] === true;
  // Aturan bisnis 4: cap wajib, kecuali sopir menyatakan customer tidak bisa memberi cap.
  if (capOk === capTidakTersedia) {
    return json(
      {
        kode: "cap",
        error:
          'Centang "POD sudah ditandatangani dan dicap" atau pilih "Customer tidak bisa memberi cap".',
      },
      400,
      origin,
      EXTRA_HEADERS,
    );
  }
  const halamanRaw = Array.isArray(body?.["halaman"]) ? (body!["halaman"] as unknown[]) : [];
  const halaman: HalamanMasuk[] = halamanRaw.map((h) => {
    const o = (h ?? {}) as Record<string, unknown>;
    return {
      halaman: Number(o["halaman"]),
      sumber: o["sumber"] === "galeri" ? "galeri" : "kamera",
      peringatan: Array.isArray(o["peringatan"])
        ? (o["peringatan"] as unknown[]).filter((p): p is string => p === "buram" || p === "gelap")
        : [],
    };
  });
  if (halaman.length < 1 || halaman.length > 10) return gagal("jumlah_halaman", 400, origin);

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
    _nama_penerima: typeof body?.["nama_penerima"] === "string" ? body["nama_penerima"] : "",
    _catatan: typeof body?.["catatan"] === "string" ? body["catatan"].slice(0, 1000) : null,
    _cap_tidak_tersedia: capTidakTersedia,
    _alasan_tanpa_cap:
      typeof body?.["alasan_tanpa_cap"] === "string"
        ? body["alasan_tanpa_cap"].slice(0, 500)
        : null,
    _lokasi: bacaLokasi(body?.["lokasi"]),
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
    if (!(await batasLaju(`ip:${ip}`, 60, 120))) return gagal("terlalu_cepat", 429, origin);
    return await handler(req, origin, ip);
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
