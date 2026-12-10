import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import path from "node:path";

// Uji akses database terhadap project Supabase sungguhan dengan akun contoh.
// Jalankan: bun run test:db (butuh SUPABASE_SERVICE_ROLE_KEY dan SEED_PASSWORD di .env.local).
// Hanya untuk project berisi data contoh; setelah ada data sungguhan, pakai project staging atau
// Supabase branch (penjaga di globalSetup menolak, kecuali UJI_DB_BERSAMA=izinkan).
export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts"],
    // Menolak berjalan di project yang berisi resi bukan contoh (lihat scripts/penjaga-db.mjs).
    globalSetup: ["./src/test/db/penjaga.global.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: loadEnv(mode, process.cwd(), ""),
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
}));
