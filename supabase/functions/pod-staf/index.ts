// API staf untuk foto POD (Tahap 3). Bucket pod-photos privat tanpa policy storage: staf melihat
// foto hanya lewat signed URL 300 detik yang diterbitkan di sini, dan menulis ke storage hanya
// lewat fungsi ini. Hak akses selalu diperiksa di database dengan JWT pemanggil (RLS untuk baca,
// fungsi pod_staf_izin / staf_kirim_pod untuk tulis); service role hanya dipakai untuk storage dan
// pembatas laju setelah hak akses lolos.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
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

const EXTRA_HEADERS = ["x-shipment", "x-kiriman", "x-halaman"];
const UMUR_URL = 300;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const db = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PESAN: Record<string, string> = {
  ...PESAN_POD,
  tidak_berhak: "Anda tidak berhak melihat data ini.",
  resi_tidak_valid: "Resi tidak valid.",
  permintaan_tidak_valid: "Permintaan tidak valid.",
};

type Ctx = { req: Request; origin: string | null; caller: SupabaseClient };
type Handler = (ctx: Ctx) => Promise<Response>;

const gagal = (kode: string, status: number, origin: string | null, pesan?: string) =>
  json({ kode, error: pesan ?? PESAN[kode] ?? "Permintaan gagal." }, status, origin, EXTRA_HEADERS);

const ok = (body: object, origin: string | null) =>
  json({ ok: true, ...body }, 200, origin, EXTRA_HEADERS);

// Galat dari fungsi database: hanya pesan dari raise exception kita sendiri (42501, P0002, 22023)
// yang diteruskan ke klien; PT409 (resi sudah tidak menerima kiriman, atau kiriman sudah tercatat)
// menjadi sudah_terkirim 409 seperti fungsi sopir; selain itu dilempar agar menjadi 500 tanpa
// detail internal.
function galatRpc(
  error: { code?: string; message: string },
  origin: string | null,
  nama: string,
): Response {
  if (error.code === "PT409") return gagal("sudah_terkirim", 409, origin);
  if (error.code === "42501") return gagal("tidak_berhak", 403, origin, error.message);
  if (error.code === "P0002") return gagal("tidak_ditemukan", 404, origin, error.message);
  if (error.code === "22023") return gagal("tidak_valid", 400, origin, error.message);
  throw new Error(`${nama}: ${error.message}`);
}

async function signedUrls(paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const { data, error } = await db.storage.from(BUCKET).createSignedUrls(paths, UMUR_URL);
  if (error) throw new Error(`signed url: ${error.message}`);
  const urls = new Map<string, string>();
  for (const d of data ?? []) if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
  return urls;
}

// ---------------------------------------------------------------- aksi
type PodRow = {
  id: string;
  shipment_id: string;
  versi: number;
  status: string;
  sumber: string;
  uploaded_at: string;
  uploaded_by: string | null;
  link_id: string | null;
  nama_penerima: string;
  catatan: string | null;
  cap_tidak_tersedia: boolean;
  alasan_tanpa_cap: string | null;
  lokasi: unknown;
  pod_files: {
    id: string;
    halaman: number;
    storage_path: string;
    ukuran: number;
    sumber: string;
    peringatan: string[];
  }[];
};

const KOLOM_POD =
  "id, shipment_id, versi, status, sumber, uploaded_at, uploaded_by, link_id, nama_penerima, " +
  "catatan, cap_tidak_tersedia, alasan_tanpa_cap, lokasi, " +
  "pod_files (id, halaman, storage_path, ukuran, sumber, peringatan)";

// {pod_id} -> halaman POD itu; {pod_id, riwayat: true} atau {shipment_id} -> semua versi resi.
// Baris dibaca dengan JWT pemanggil, jadi RLS pods/pod_files (staf internal yang boleh melihat
// resi) yang menentukan hak akses; untuk {shipment_id} hak diperiksa dulu lewat
// pod_staf_izin('lihat') agar resi tanpa POD menghasilkan daftar kosong, bukan 403.
// vendor_koordinator dan cs lain -> 403.
const foto: Handler = async ({ req, origin, caller }) => {
  const body = await bacaJson(req);
  const podId = body?.["pod_id"];
  const shipmentId = body?.["shipment_id"];
  let sid: string;
  if (typeof podId === "string" && UUID_RE.test(podId)) {
    const { data, error } = await caller.from("pods").select("shipment_id").eq("id", podId);
    if (error) throw new Error(`pods: ${error.message}`);
    if (!data || data.length === 0) return gagal("tidak_berhak", 403, origin);
    sid = (data[0] as { shipment_id: string }).shipment_id;
  } else if (typeof shipmentId === "string" && UUID_RE.test(shipmentId)) {
    sid = shipmentId;
    const izin = await caller.rpc("pod_staf_izin", { _aksi: "lihat", _shipment_id: sid });
    if (izin.error) return galatRpc(izin.error, origin, "pod_staf_izin");
  } else {
    return gagal("permintaan_tidak_valid", 400, origin);
  }

  let q = caller.from("pods").select(KOLOM_POD).eq("shipment_id", sid);
  if (typeof podId === "string" && body?.["riwayat"] !== true) q = q.eq("id", podId);
  const { data, error } = await q.order("versi", { ascending: false });
  if (error) throw new Error(`pods: ${error.message}`);
  const pods = (data ?? []) as unknown as PodRow[];

  const urls = await signedUrls(pods.flatMap((p) => p.pod_files.map((f) => f.storage_path)));
  return ok(
    {
      shipment_id: sid,
      expires_in: UMUR_URL,
      pods: pods.map(({ pod_files, ...p }) => ({
        ...p,
        files: [...pod_files]
          .sort((a, b) => a.halaman - b.halaman)
          .map((f) => ({
            id: f.id,
            halaman: f.halaman,
            sumber: f.sumber,
            peringatan: f.peringatan,
            ukuran: f.ukuran,
            signed_url: urls.get(f.storage_path) ?? null,
          })),
      })),
    },
    origin,
  );
};

// Bukti pengganti cap: badan JPEG mentah, header x-shipment. Mengembalikan path untuk
// ajukan_pengecualian_cap.
const bukti: Handler = async ({ req, origin, caller }) => {
  const sid = req.headers.get("x-shipment") ?? "";
  if (!UUID_RE.test(sid)) return gagal("resi_tidak_valid", 400, origin);
  const izin = await caller.rpc("pod_staf_izin", { _aksi: "bukti", _shipment_id: sid });
  if (izin.error) return galatRpc(izin.error, origin, "pod_staf_izin");

  const bytes = await bacaJpeg(req);
  if (!(bytes instanceof Uint8Array)) return gagal(bytes.kode, bytes.status, origin);
  const path = `${sid}/pengecualian/${crypto.randomUUID()}.jpg`;
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`storage: ${error.message}`);
  return ok({ path, ukuran: bytes.length }, origin);
};

// Signed URL bukti pengganti cap: {exception_id}. Dibaca lewat RLS stamp_exceptions.
const buktiUrl: Handler = async ({ req, origin, caller }) => {
  const body = await bacaJson(req);
  const id = body?.["exception_id"];
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    return gagal("permintaan_tidak_valid", 400, origin);
  }
  const { data, error } = await caller.from("stamp_exceptions").select("bukti_path").eq("id", id);
  if (error) throw new Error(`stamp_exceptions: ${error.message}`);
  const path = (data?.[0] as { bukti_path: string | null } | undefined)?.bukti_path;
  if (!data || data.length === 0) return gagal("tidak_berhak", 403, origin);
  if (!path) return gagal("tidak_ditemukan", 404, origin, "Pengajuan ini tidak punya bukti.");
  const urls = await signedUrls([path]);
  const url = urls.get(path);
  if (!url) return gagal("tidak_ditemukan", 404, origin, "File bukti tidak ditemukan.");
  return ok({ signed_url: url, expires_in: UMUR_URL }, origin);
};

// Unggah satu halaman atas nama sopir: badan JPEG mentah, header x-shipment, x-kiriman (uuid
// kiriman), x-halaman (1..10).
const unggah: Handler = async ({ req, origin, caller }) => {
  const sid = req.headers.get("x-shipment") ?? "";
  const kiriman = req.headers.get("x-kiriman") ?? "";
  const halaman = Number(req.headers.get("x-halaman"));
  if (!UUID_RE.test(sid)) return gagal("resi_tidak_valid", 400, origin);
  if (!UUID_RE.test(kiriman) || !Number.isInteger(halaman) || halaman < 1 || halaman > 10) {
    return gagal("halaman_tidak_valid", 400, origin);
  }
  const izin = await caller.rpc("pod_staf_izin", {
    _aksi: "unggah",
    _shipment_id: sid,
    _kiriman: kiriman,
  });
  if (izin.error) return galatRpc(izin.error, origin, "pod_staf_izin");

  const bytes = await bacaJpeg(req);
  if (!(bytes instanceof Uint8Array)) return gagal(bytes.kode, bytes.status, origin);
  const { error } = await db.storage
    .from(BUCKET)
    .upload(`${sid}/${kiriman}/${halaman}.jpg`, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) {
    // Kiriman tercatat di sela izin dan unggah: storage menolak menimpa foto tercatat
    // (trigger pod_photos_lindungi_tercatat), jawab seperti kiriman tercatat.
    if (await kirimanTercatat(db, kiriman)) return gagal("sudah_terkirim", 409, origin);
    throw new Error(`storage: ${error.message}`);
  }
  return ok({ halaman, ukuran: bytes.length }, origin);
};

// Simpan kiriman atas nama sopir. Aturan dan kode galat sama dengan sopir?aksi=kirim.
const kirim: Handler = async ({ req, origin, caller }) => {
  const body = await bacaJson(req);
  const sid = body?.["shipment_id"];
  if (typeof sid !== "string" || !UUID_RE.test(sid)) return gagal("resi_tidak_valid", 400, origin);
  const isian = bacaIsianKiriman(body, () => "atas_nama_sopir");
  if ("status" in isian) return gagal(isian.kode, isian.status, origin);
  if (isian.halaman.some((h) => !Number.isInteger(h.halaman))) {
    return gagal("halaman_tidak_valid", 400, origin);
  }
  const { kiriman } = isian;
  const daftar = isian.halaman.map((h) => ({ ...h, path: `${sid}/${kiriman}/${h.halaman}.jpg` }));

  const { data, error } = await caller.rpc("staf_kirim_pod", {
    _shipment_id: sid,
    _client_submission_id: kiriman,
    _nama_penerima: isian.namaPenerima,
    _catatan: isian.catatan,
    _cap_tidak_tersedia: isian.capTidakTersedia,
    _alasan_tanpa_cap: isian.alasanTanpaCap,
    _lokasi: isian.lokasi,
    _halaman: daftar,
  });
  if (error) return galatRpc(error, origin, "staf_kirim_pod");
  const hasil = data as {
    ok: boolean;
    kode?: string;
    pod_id?: string;
    versi?: number;
    uploaded_at?: string;
    ulang?: boolean;
  };
  if (!hasil.ok) return gagal(hasil.kode!, hasil.kode === "sudah_terkirim" ? 409 : 400, origin);
  return ok(
    {
      pod_id: hasil.pod_id,
      versi: hasil.versi,
      uploaded_at: hasil.uploaded_at,
      ulang: hasil.ulang,
    },
    origin,
  );
};

const AKSI: Record<string, Handler> = { foto, bukti, bukti_url: buktiUrl, unggah, kirim };

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors(origin, EXTRA_HEADERS) });
  }
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405, origin);

  const aksi = new URL(req.url).searchParams.get("aksi") ?? "";
  const handler = AKSI[aksi];
  if (!handler) return json({ error: "Aksi tidak dikenal" }, 400, origin, EXTRA_HEADERS);

  try {
    const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("authorization") ?? "" } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await caller.auth.getUser();
    if (userError || !userData.user) {
      await buangBadan(req);
      return json({ kode: "sesi", error: "Sesi tidak valid" }, 401, origin, EXTRA_HEADERS);
    }
    const { data: boleh, error: limitError } = await db.rpc("hit_rate_limit", {
      _kunci: `pod_staf:${userData.user.id}`,
      _detik: 60,
      _maks: 120,
    });
    if (limitError) throw new Error(`hit_rate_limit: ${limitError.message}`);
    if (boleh !== true) {
      await buangBadan(req);
      return gagal("terlalu_cepat", 429, origin);
    }
    const res = await handler({ req, origin, caller });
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
