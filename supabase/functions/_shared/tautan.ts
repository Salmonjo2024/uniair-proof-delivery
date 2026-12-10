// Token tautan sopir: base64url(link_id) "." versi "." base64url(HMAC-SHA256(LINK_SECRET, link_id:versi)).
// Token utuh tidak disimpan di database; server menghitung ulang HMAC untuk memeriksanya.

const enc = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const bin = atob(
      s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4),
    );
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function uuidToBytes(id: string): Uint8Array {
  const hex = id.replace(/-/g, "");
  return Uint8Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

function bytesToUuid(b: Uint8Array): string {
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function hmac(secretName: string, message: string): Promise<Uint8Array> {
  const secret = Deno.env.get(secretName);
  if (!secret || secret.length < 32) throw new Error(`${secretName} belum diatur`);
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** Membandingkan dua string rahasia tanpa membocorkan isi atau panjangnya lewat waktu proses. */
export async function rahasiaSama(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all(
    [a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)))),
  );
  return timingSafeEqual(ha!, hb!);
}

export async function buatToken(linkId: string, versi: number): Promise<string> {
  const mac = (await hmac("LINK_SECRET", `tautan:${linkId}:${versi}`)).slice(0, 16);
  return `${b64url(uuidToBytes(linkId))}.${versi}.${b64url(mac)}`;
}

/** Mengembalikan link_id dan versi bila tanda tangan token cocok, atau null. */
export async function bacaToken(token: unknown): Promise<{ linkId: string; versi: number } | null> {
  if (typeof token !== "string" || token.length > 80) return null;
  const [idPart, versiPart, macPart, ...rest] = token.split(".");
  if (rest.length || !idPart || !versiPart || !macPart || !/^[1-9][0-9]{0,6}$/.test(versiPart)) {
    return null;
  }
  const idBytes = fromB64url(idPart);
  const mac = fromB64url(macPart);
  if (!idBytes || idBytes.length !== 16 || !mac || mac.length !== 16) return null;
  const linkId = bytesToUuid(idBytes);
  if (!UUID_RE.test(linkId)) return null;
  const versi = Number(versiPart);
  const expected = (await hmac("LINK_SECRET", `tautan:${linkId}:${versi}`)).slice(0, 16);
  return timingSafeEqual(mac, expected) ? { linkId, versi } : null;
}

export async function hashOtp(linkId: string, kode: string): Promise<string> {
  return b64url(await hmac("OTP_SECRET", `otp:${linkId}:${kode}`));
}

export async function sha256(value: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))));
}

export function acak(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function kodeOtp(): string {
  // Tanpa bias modulo: tolak nilai di atas kelipatan 1.000.000 terbesar.
  const buf = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / 1_000_000) * 1_000_000;
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return String(buf[0]! % 1_000_000).padStart(6, "0");
}
