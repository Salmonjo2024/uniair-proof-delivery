// Tautan unggah POD untuk sopir, diminta oleh staf. Hak akses diperiksa oleh fungsi database
// terbitkan_tautan_sopir yang dipanggil dengan JWT staf; fungsi ini hanya menandatangani token
// dengan LINK_SECRET yang tidak pernah keluar dari server.
import { createClient } from "npm:@supabase/supabase-js@2";
import { allowedOrigin, cors, DEFAULT_ORIGIN, json } from "../_shared/http.ts";
import { buatToken } from "../_shared/tautan.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405, origin);

  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("authorization") ?? "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return json({ error: "Sesi tidak valid" }, 401, origin);

  let body: { shipment_id?: unknown; ulang?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Permintaan tidak valid" }, 400, origin);
  }
  if (typeof body.shipment_id !== "string" || !UUID_RE.test(body.shipment_id)) {
    return json({ error: "Resi tidak valid" }, 400, origin);
  }

  const { data, error } = await caller.rpc("terbitkan_tautan_sopir", {
    _shipment_id: body.shipment_id,
    _ulang: body.ulang === true,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 400;
    return json({ error: error.message }, status, origin);
  }
  const link = (data as { link_id: string; versi: number }[])[0];
  if (!link) return json({ error: "Tautan gagal dibuat" }, 500, origin);

  const base = allowedOrigin(origin) ?? DEFAULT_ORIGIN;
  const token = await buatToken(link.link_id, link.versi);
  return json({ url: `${base}/p/${token}`, versi: link.versi }, 200, origin);
});
