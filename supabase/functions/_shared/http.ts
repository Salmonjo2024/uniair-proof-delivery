// CORS dan respons JSON bersama untuk semua Edge Function Uniair POD.

export const ALLOWED_ORIGINS = [
  /^https:\/\/uniair-proof-delivery\.lovable\.app$/,
  /^https:\/\/[a-z0-9-]+--uniair-proof-delivery\.lovable\.app$/,
  /^https:\/\/[a-z0-9-]+--ee215d01-5aa6-4360-9d06-982fee7178dd(-dev)?\.lovable\.app$/,
  /^https:\/\/ee215d01-5aa6-4360-9d06-982fee7178dd[a-z0-9-]*\.lovableproject\.com$/,
  /^http:\/\/localhost:808[01]$/,
];

export const DEFAULT_ORIGIN = "https://uniair-proof-delivery.lovable.app";

export function allowedOrigin(origin: string | null): string | null {
  return origin && ALLOWED_ORIGINS.some((re) => re.test(origin)) ? origin : null;
}

/**
 * URL dasar halaman sopir (/p/<token>) untuk pesan otomatis: env APP_BASE_URL bila termasuk origin
 * yang diizinkan, selain itu URL publish Lovable (DEFAULT_ORIGIN).
 */
export function urlDasarSopir(): string {
  const env = Deno.env.get("APP_BASE_URL")?.trim().replace(/\/+$/, "") ?? null;
  return allowedOrigin(env) ?? DEFAULT_ORIGIN;
}

const BASE_HEADERS = "authorization, x-client-info, apikey, content-type";

export function cors(origin: string | null, extraHeaders: string[] = []): Record<string, string> {
  const allowed = allowedOrigin(origin);
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": allowed, Vary: "Origin" } : {}),
    "Access-Control-Allow-Headers": [BASE_HEADERS, ...extraHeaders].join(", "),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

export function json(
  body: unknown,
  status: number,
  origin: string | null,
  extraHeaders: string[] = [],
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors(origin, extraHeaders),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}
