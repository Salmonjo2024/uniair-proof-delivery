// globalSetup bun run test:db: penjaga database bersama untuk SEMUA berkas src/test/db/*.db.test.ts.
// Dijalankan sekali sebelum berkas uji mana pun; bila gagal, seluruh suite dibatalkan.
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "vite";
import { pastikanDbUji } from "../../../scripts/penjaga-db.mjs";

export default async function penjaga() {
  const env = { ...loadEnv("", process.cwd(), ""), ...process.env };
  const url = env["VITE_SUPABASE_URL"];
  const key = env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key)
    throw new Error("Penjaga DB uji: VITE_SUPABASE_URL atau service role belum ada");
  const service = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const hasil = await pastikanDbUji(service, env);
  if (hasil.dilewati) {
    console.warn(
      `Penjaga DB uji: ${hasil.resiBukanContoh} resi bukan contoh ada, tetapi UJI_DB_BERSAMA=izinkan.`,
    );
  }
}
