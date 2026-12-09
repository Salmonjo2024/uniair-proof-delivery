import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import path from "node:path";

// Uji akses database terhadap project Supabase sungguhan dengan akun contoh.
// Jalankan: bun run test:db (butuh SUPABASE_SERVICE_ROLE_KEY dan SEED_PASSWORD di .env.local).
export default defineConfig(({ mode }) => ({
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: loadEnv(mode, process.cwd(), ""),
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
}));
