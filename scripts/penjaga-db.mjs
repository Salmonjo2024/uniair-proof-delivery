// Penjaga uji pada database bersama. Uji DB (src/test/db/*) dan uji layar (scripts/uji-layar/*.mjs)
// membuat dan menghapus resi uji, menulis setting/templat/kontak vendor sementara, membersihkan
// rate_limits, dan memanggil penjadwal global. Itu hanya aman di project yang isinya data contoh.
// Penjaga ini menolak berjalan bila ada resi bukan contoh (is_sample = false) selain resi uji
// sementara (awalan RS-CONTOH-UJI-, yang dibuat dan dihapus uji itu sendiri), kecuali env
// UJI_DB_BERSAMA=izinkan diset secara sadar. Setelah ada data sungguhan, jalankan uji di project
// staging atau Supabase branch.

export const IZIN_ENV = "UJI_DB_BERSAMA";
export const IZIN_NILAI = "izinkan";

/**
 * Melempar Error bila database berisi resi bukan contoh dan izin env tidak diberikan.
 * @param {{ from: (t: string) => any }} service klien Supabase service role
 * @param {Record<string, string | undefined>} [env]
 * @returns {Promise<{ dilewati: boolean; resiBukanContoh: number }>}
 */
export async function pastikanDbUji(service, env = process.env) {
  const { count, error } = await service
    .from("shipments")
    .select("id", { count: "exact", head: true })
    .eq("is_sample", false)
    .not("no_resi", "like", "RS-CONTOH-UJI-%");
  if (error) throw new Error(`Penjaga DB uji: gagal memeriksa resi (${error.message}).`);
  const n = count ?? 0;
  if (n > 0 && env[IZIN_ENV] !== IZIN_NILAI) {
    throw new Error(
      `Penjaga DB uji: project ini berisi ${n} resi bukan contoh (is_sample = false). ` +
        "Uji ini mengubah data dan setting bersama, jadi harus dijalankan di project staging atau " +
        `Supabase branch. Untuk tetap menjalankannya di sini, set ${IZIN_ENV}=${IZIN_NILAI}.`,
    );
  }
  return { dilewati: n > 0, resiBukanContoh: n };
}
