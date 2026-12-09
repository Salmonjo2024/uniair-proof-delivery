// Waktu untuk sopir, selalu WIB.
const waktu = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
export const fmt = (iso: string | null | undefined) =>
  iso ? `${waktu.format(new Date(iso))} WIB` : "—";
