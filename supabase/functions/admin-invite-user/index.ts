// Undangan pengguna oleh admin. Pemanggil diverifikasi dari JWT-nya dan peran admin dicek
// di tabel user_roles; undangan dan peran ditulis dengan service role yang hanya ada di sini.
import { createClient } from "npm:@supabase/supabase-js@2";
import { allowedOrigin, cors, json } from "../_shared/http.ts";

const ROLES = ["admin", "supervisor_cs", "cs", "admin_trucking", "vendor_koordinator"] as const;
type Role = (typeof ROLES)[number];

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung" }, 405, origin);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  const authHeader = req.headers.get("authorization") ?? "";
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return json({ error: "Sesi tidak valid" }, 401, origin);

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: isAdmin } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userData.user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!isAdmin) return json({ error: "Hanya admin yang boleh mengundang pengguna" }, 403, origin);

  let body: { email?: unknown; nama?: unknown; role?: unknown; vendor_id?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Data tidak valid" }, 400, origin);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const nama = typeof body.nama === "string" ? body.nama.trim() : "";
  const role = body.role as Role;
  const vendorId = typeof body.vendor_id === "string" && body.vendor_id ? body.vendor_id : null;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return json({ error: "Email tidak valid" }, 400, origin);
  }
  if (!nama || nama.length > 120)
    return json({ error: "Nama wajib diisi (maksimal 120 karakter)" }, 400, origin);
  if (!ROLES.includes(role)) return json({ error: "Peran tidak valid" }, 400, origin);
  if ((role === "vendor_koordinator") !== (vendorId !== null)) {
    return json({ error: "Vendor wajib diisi hanya untuk koordinator vendor" }, 400, origin);
  }
  if (vendorId) {
    const { data: vendor } = await admin
      .from("vendors")
      .select("id")
      .eq("id", vendorId)
      .maybeSingle();
    if (!vendor) return json({ error: "Vendor tidak ditemukan" }, 400, origin);
  }

  const allowed = allowedOrigin(origin);
  const redirectTo = allowed ? `${allowed}/atur-sandi` : undefined;
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { nama },
    redirectTo,
  });
  if (inviteError || !invited.user) {
    return json(
      { error: `Undangan gagal: ${inviteError?.message ?? "tidak diketahui"}` },
      400,
      origin,
    );
  }

  const userId = invited.user.id;
  const { error: profileError } = await admin
    .from("profiles")
    .update({ nama, vendor_id: vendorId })
    .eq("id", userId);
  const { error: roleError } = await admin
    .from("user_roles")
    .upsert({ user_id: userId, role }, { onConflict: "user_id,role", ignoreDuplicates: true });
  if (profileError || roleError) {
    return json(
      { error: "Undangan terkirim, tetapi peran gagal disimpan. Atur peran di tabel pengguna." },
      500,
      origin,
    );
  }

  await admin.from("audit_logs").insert({
    actor_id: userData.user.id,
    aksi: "undang_pengguna",
    entitas: "profiles",
    entitas_id: userId,
    data: { email, role, vendor_id: vendorId },
  });

  return json({ invited: true, user_id: userId }, 200, origin);
});
