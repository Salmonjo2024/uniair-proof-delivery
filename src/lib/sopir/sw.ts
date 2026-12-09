// Service worker halaman sopir: menyimpan kerangka halaman agar /p/:token tetap terbuka saat offline.
// Hanya aktif di build produksi; di dev server modul Vite berubah terus sehingga tidak di-cache.
export function daftarkanServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker
    .register("/sopir-sw.js", { scope: "/p/" })
    .then(async () => {
      const reg = await navigator.serviceWorker.ready;
      // Saat kunjungan pertama service worker belum mengendalikan halaman, jadi aset yang sudah
      // dimuat dikirim untuk disimpan sekarang.
      const aset = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => u.startsWith(location.origin) && !u.includes("/functions/"));
      reg.active?.postMessage({ type: "simpan", urls: [location.href, ...aset] });
    })
    .catch(() => {
      // Tanpa service worker halaman tetap berjalan; hanya muat ulang saat offline yang tidak bisa.
    });
}
