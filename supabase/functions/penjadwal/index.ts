// Penjadwal Uniair POD. Dipanggil pg_cron tiap 5 menit (job uniair-penjadwal, lewat pg_net) dengan
// header Authorization: Bearer <PENJADWAL_SECRET>; tanpa JWT (verify_jwt = false), rahasia diperiksa
// di sini dengan perbandingan waktu-konstan.
//
// Satu putaran:
// 1. penjadwal_tick() tanpa argumen: waktu server, semua resi, mode global. Penimpaan khusus uji
//    (_hanya, _mode, _langsung_sejak) sengaja tidak bisa diteruskan lewat HTTP.
// 2. Setiap permintaan kirim_tautan: penjadwal_terbitkan_tautan (versi tautan), token HMAC lewat
//    buatToken, URL <dasar>/p/<token>, lalu penjadwal_antre_tautan (pesan tautan_sopir dan
//    pod_upload_links.saluran).
// 3. Cadangan SMS, kirim semua pesan antre, lalu cadangan SMS sekali lagi untuk WhatsApp yang baru
//    gagal pada putaran ini dan kirim SMS-nya.
// Jawaban hanya berisi hitungan, tanpa nomor HP, isi pesan, atau token.
import { createClient } from "npm:@supabase/supabase-js@2";
import { allowedOrigin, DEFAULT_ORIGIN, json } from "../_shared/http.ts";
import { buatCadanganSms, prosesAntrean, type RingkasanKirim } from "../_shared/pesan.ts";
import { buatToken, rahasiaSama } from "../_shared/tautan.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type PermintaanTautan = { shipment_id: string; driver_id: string };
type HasilTick = {
  mode_pesan: string;
  pesan: Record<string, number>;
  tugas: Record<string, number>;
  tugas_ditutup: number;
  kirim_tautan: PermintaanTautan[];
};

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

async function berwenang(req: Request): Promise<boolean> {
  const rahasia = Deno.env.get("PENJADWAL_SECRET");
  if (!rahasia || rahasia.length < 32) {
    console.error("PENJADWAL_SECRET belum diatur");
    return false;
  }
  const auth = req.headers.get("authorization") ?? "";
  const diberikan = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  // Selalu dibandingkan (juga saat header kosong) agar waktu proses tidak membedakan kasusnya.
  return (await rahasiaSama(diberikan, rahasia)) && diberikan.length > 0;
}

// URL dasar halaman sopir: env APP_BASE_URL bila termasuk origin yang diizinkan, selain itu URL
// publish Lovable (DEFAULT_ORIGIN).
function urlDasar(): string {
  const env = Deno.env.get("APP_BASE_URL")?.trim().replace(/\/+$/, "") ?? null;
  return allowedOrigin(env) ?? DEFAULT_ORIGIN;
}

async function kirimTautan(daftar: PermintaanTautan[]) {
  const r = { diminta: daftar.length, diantre: 0, dilewati: 0, gagal: 0 };
  const dasar = urlDasar();
  for (const k of daftar) {
    try {
      const t = await rpc<{ ok: boolean; link_id?: string; versi?: number }>(
        "penjadwal_terbitkan_tautan",
        { _shipment_id: k.shipment_id, _driver_id: k.driver_id },
      );
      if (!t.ok || !t.link_id || !t.versi) {
        r.dilewati++;
        continue;
      }
      const tautan = `${dasar}/p/${await buatToken(t.link_id, t.versi)}`;
      const a = await rpc<{ ok: boolean; baru?: boolean; kode?: string }>(
        "penjadwal_antre_tautan",
        { _shipment_id: k.shipment_id, _driver_id: k.driver_id, _tautan: tautan },
      );
      if (a.ok && a.baru) r.diantre++;
      else r.dilewati++;
    } catch (e) {
      r.gagal++;
      console.error("tautan", k.shipment_id, e instanceof Error ? e.message : e);
    }
  }
  return r;
}

const tambah = (a: RingkasanKirim, b: RingkasanKirim): RingkasanKirim => ({
  terkirim: a.terkirim + b.terkirim,
  gagal: a.gagal + b.gagal,
  diulang: a.diulang + b.diulang,
});

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405, null);
  if (!(await berwenang(req))) return json({ error: "Tidak diizinkan" }, 401, null);

  try {
    const tick = await rpc<HasilTick>("penjadwal_tick");
    const tautan = await kirimTautan(tick.kirim_tautan ?? []);
    let cadangan = await buatCadanganSms(db);
    let kirim = await prosesAntrean(db);
    const cadanganBaru = await buatCadanganSms(db);
    if (cadanganBaru > 0) {
      cadangan += cadanganBaru;
      kirim = tambah(kirim, await prosesAntrean(db));
    }
    return json(
      {
        ok: true,
        mode_pesan: tick.mode_pesan,
        pesan: tick.pesan,
        tugas: tick.tugas,
        tugas_ditutup: tick.tugas_ditutup,
        tautan,
        cadangan_sms: cadangan,
        kirim,
      },
      200,
      null,
    );
  } catch (e) {
    console.error("penjadwal", e instanceof Error ? e.message : e);
    return json({ error: "Terjadi gangguan pada penjadwal" }, 500, null);
  }
});
