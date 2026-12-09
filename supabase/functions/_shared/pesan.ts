// Lapisan pesan Uniair POD: adapter simulasi, whatsapp, dan sms, serta pengirim antrean
// messages_outbox. Dipakai Edge Function penjadwal (antrean dan cadangan SMS) dan sopir (OTP).
//
// Pemilihan adapter: setiap baris dikirim lewat adapter untuk salurannya, dan setiap adapter
// memeriksa mode pesan efektif (setting mode_pesan, lihat private.mode_pesan):
//   simulasi : tidak mengirim ke luar, hanya untuk resi contoh dan hanya pada mode simulasi.
//   whatsapp, sms : hanya untuk resi bukan contoh, butuh kredensial di secret Edge Function, dan
//                   hanya mengirim pada mode langsung.
// Kredensial penyedia (nama env generik, nilai hanya di secret Edge Function):
//   WHATSAPP_API_URL, WHATSAPP_API_TOKEN, WHATSAPP_SENDER, SMS_API_URL, SMS_API_TOKEN, SMS_SENDER.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

export type Saluran = "simulasi" | "whatsapp" | "sms";
export type ModePesan = "simulasi" | "langsung" | "ditahan";

export type Pesan = {
  id: string;
  penerima: string;
  saluran: Saluran;
  templat: string;
  isi: string;
  idempotency_key: string;
  /** Resi contoh (data fiktif). */
  is_sample: boolean;
  /** Mode pesan efektif saat pesan dikirim. */
  mode: ModePesan;
};

/** ulang: galat sementara, pesan boleh dicoba lagi nanti. */
export type HasilKirim = { ok: true } | { ok: false; error: string; ulang?: boolean };

export interface Adapter {
  kirim(pesan: Pesan): Promise<HasilKirim>;
}

export const PENYEDIA_BELUM_DIKONFIGURASI = "penyedia belum dikonfigurasi";

const simulasi: Adapter = {
  kirim(p) {
    if (!p.is_sample) {
      return Promise.resolve({ ok: false, error: "Simulasi hanya untuk resi contoh" });
    }
    if (p.mode !== "simulasi") {
      return Promise.resolve({ ok: false, error: "Mode simulasi tidak aktif" });
    }
    return Promise.resolve({ ok: true });
  },
};

type Penyedia = "WHATSAPP" | "SMS";
type Kredensial = { url: string; token: string; pengirim: string };

function kredensial(penyedia: Penyedia): Kredensial | null {
  const url = Deno.env.get(`${penyedia}_API_URL`)?.trim();
  const token = Deno.env.get(`${penyedia}_API_TOKEN`)?.trim();
  const pengirim = Deno.env.get(`${penyedia}_SENDER`)?.trim();
  return url && token && pengirim ? { url, token, pengirim } : null;
}

// TITIK INTEGRASI PENYEDIA. Nama penyedia WhatsApp Business dan SMS, endpoint, format permintaan,
// templat WhatsApp yang disetujui, dan arti status balasan belum ditentukan, jadi sengaja belum
// ditulis. Setelah penyedia dipilih: bangun permintaan ke k.url dengan k.token dan k.pengirim untuk
// p.penerima dan p.isi, kembalikan { ok: true } bila penyedia menerima pesan, { ok: false, error,
// ulang: true } untuk galat sementara (batas laju, 5xx, jaringan), atau { ok: false, error } untuk
// galat tetap. Lalu setting penyedia_siap diubah menjadi true oleh service role.
function kirimKePenyedia(penyedia: Penyedia, k: Kredensial, p: Pesan): Promise<HasilKirim> {
  void k;
  void p;
  return Promise.resolve({
    ok: false,
    error: `Format permintaan penyedia ${penyedia.toLowerCase()} belum diterapkan`,
  });
}

function adapterPenyedia(penyedia: Penyedia): Adapter {
  return {
    kirim(p) {
      if (p.is_sample) {
        return Promise.resolve({ ok: false, error: "Resi contoh tidak dikirim lewat penyedia" });
      }
      const k = kredensial(penyedia);
      if (!k) return Promise.resolve({ ok: false, error: PENYEDIA_BELUM_DIKONFIGURASI });
      if (p.mode !== "langsung") {
        return Promise.resolve({ ok: false, error: "Mode pesan bukan langsung" });
      }
      return kirimKePenyedia(penyedia, k, p);
    },
  };
}

export const ADAPTER: Record<Saluran, Adapter> = {
  simulasi,
  whatsapp: adapterPenyedia("WHATSAPP"),
  sms: adapterPenyedia("SMS"),
};

async function kirimSatu(p: Pesan): Promise<HasilKirim> {
  try {
    return await ADAPTER[p.saluran].kirim(p);
  } catch (e) {
    console.error("adapter", p.saluran, e instanceof Error ? e.message : e);
    return { ok: false, error: "Galat adapter", ulang: true };
  }
}

// bolehUlang false: galat sementara pun langsung final (gagal), tanpa percobaan ulang.
async function tandai(
  db: SupabaseClient,
  id: string,
  hasil: HasilKirim,
  bolehUlang = true,
): Promise<void> {
  const { error } = await db.rpc("pengirim_tandai", {
    _id: id,
    _ok: hasil.ok,
    _error: hasil.ok ? null : hasil.error,
    _ulang_detik: !hasil.ok && hasil.ulang && bolehUlang ? 300 : null,
  });
  if (error) throw new Error(`pengirim_tandai: ${error.message}`);
}

export type RingkasanKirim = { terkirim: number; gagal: number; diulang: number };

/** Mengirim semua pesan yang siap (status antre, next_attempt_at <= now()), per klaim 50 baris. */
export async function prosesAntrean(db: SupabaseClient, maks = 500): Promise<RingkasanKirim> {
  const r: RingkasanKirim = { terkirim: 0, gagal: 0, diulang: 0 };
  let diproses = 0;
  while (diproses < maks) {
    const { data, error } = await db.rpc("pengirim_ambil", { _batas: 50 });
    if (error) throw new Error(`pengirim_ambil: ${error.message}`);
    const baris = (data ?? []) as Pesan[];
    if (!baris.length) break;
    for (const p of baris) {
      const hasil = await kirimSatu(p);
      await tandai(db, p.id, hasil);
      if (hasil.ok) r.terkirim++;
      else if (hasil.ulang) r.diulang++;
      else r.gagal++;
    }
    diproses += baris.length;
  }
  return r;
}

/** Membuat pesan SMS cadangan untuk WhatsApp yang belum terkirim. Mengembalikan jumlah baru. */
export async function buatCadanganSms(db: SupabaseClient): Promise<number> {
  const { data, error } = await db.rpc("pengirim_cadangan_sms");
  if (error) throw new Error(`pengirim_cadangan_sms: ${error.message}`);
  return Number(data ?? 0);
}

export type PesanBaru = {
  shipment_id: string;
  penerima: string;
  /** Saluran utama dari saluran_pesan(is_sample): simulasi (mode simulasi) atau whatsapp (langsung). */
  saluran: "simulasi" | "whatsapp";
  templat: string;
  isi: string;
  idempotency_key: string;
  is_sample: boolean;
};

async function antreDanKirim(
  db: SupabaseClient,
  b: PesanBaru,
  saluran: Saluran,
  kunci: string,
  kejadian: string,
  mode: ModePesan,
): Promise<boolean> {
  // Baris dibuat dalam keadaan diklaim (upaya 1, sewa 5 menit) agar pengirim terjadwal tidak ikut
  // mengirimnya; bila fungsi ini terhenti di tengah jalan, pengirim terjadwal mencobanya setelah sewa
  // habis.
  const { data, error } = await db
    .from("messages_outbox")
    .insert({
      shipment_id: b.shipment_id,
      penerima: b.penerima,
      saluran,
      templat: b.templat,
      isi: b.isi,
      idempotency_key: kunci,
      kejadian,
      upaya: 1,
      next_attempt_at: new Date(Date.now() + 300_000).toISOString(),
    })
    .select("id")
    .single();
  // Kunci sudah ada: cadangan yang sama sudah dibuat pengirim terjadwal dan dikirim olehnya.
  if (error?.code === "23505") return false;
  if (error) throw new Error(`messages_outbox: ${error.message}`);
  const hasil = await kirimSatu({
    id: data.id as string,
    penerima: b.penerima,
    saluran,
    templat: b.templat,
    isi: b.isi,
    idempotency_key: kunci,
    is_sample: b.is_sample,
    mode,
  });
  // Tanpa percobaan ulang: pesan segera (OTP) yang gagal tidak boleh terkirim belakangan, misalnya
  // WhatsApp yang sudah digantikan SMS atau kode yang sudah kedaluwarsa.
  await tandai(db, data.id as string, hasil, false);
  return hasil.ok;
}

/**
 * Mengirim satu pesan segera (OTP). Pesan dicatat di messages_outbox lalu dikirim lewat adapter,
 * tanpa percobaan ulang. WhatsApp yang gagal (sudah final 'gagal', tidak akan dikirim lagi) langsung
 * dicadangkan dengan SMS (kunci '<kunci>:sms', kejadian sama). Mengembalikan true bila salah satu
 * saluran berhasil.
 */
export async function kirimSegera(db: SupabaseClient, b: PesanBaru): Promise<boolean> {
  const mode: ModePesan = b.saluran === "simulasi" ? "simulasi" : "langsung";
  if (await antreDanKirim(db, b, b.saluran, b.idempotency_key, b.idempotency_key, mode)) {
    return true;
  }
  if (b.saluran !== "whatsapp") return false;
  return antreDanKirim(db, b, "sms", `${b.idempotency_key}:sms`, b.idempotency_key, mode);
}
