// Uji "Selesai bila" Tahap 1 dan batas hak akses, langsung lewat API Supabase dengan akun contoh
// dari scripts/seed-contoh.ts. Tidak memakai mock: RLS dan fungsi database yang sebenarnya diuji.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;

type Client = SupabaseClient<Database>;

const EMAILS = {
  admin: "admin.contoh@example.com",
  supervisor: "supervisor.contoh@example.com",
  csA: "cs.a.contoh@example.com",
  csB: "cs.b.contoh@example.com",
  trucking: "trucking.contoh@example.com",
  vendor: "vendor.contoh@example.com",
} as const;

const CS_A_RESI = ["RS-CONTOH-001", "RS-CONTOH-002", "RS-CONTOH-003", "RS-CONTOH-004"];
const CS_B_RESI = ["RS-CONTOH-005", "RS-CONTOH-006", "RS-CONTOH-007", "RS-CONTOH-008"];
const TEST_RESI = `RS-CONTOH-UJI-${Date.now()}`;

const newClient = (): Client =>
  createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

async function signIn(email: string): Promise<Client> {
  const c = newClient();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Login ${email} gagal: ${error.message}`);
  return c;
}

const service: Client = createClient<Database>(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const users = {} as Record<keyof typeof EMAILS, Client>;
// Sopir yang dibuat impor uji (0800-0000-0099 dinormalkan menjadi +6280000000099).
const HP_SOPIR_UJI = "+6280000000099";
let sopirUjiSudahAda = true;

async function sampleResi(c: Client): Promise<string[]> {
  const { data, error } = await c
    .from("shipments")
    .select("no_resi")
    .eq("is_sample", true)
    .order("no_resi");
  if (error) throw error;
  // Hanya set seed RS-CONTOH-001..008: resi contoh lain (dibuat manual di DB bersama) tidak dihitung.
  return data.map((r) => r.no_resi).filter((r) => /^RS-CONTOH-00[1-8]$/.test(r));
}

beforeAll(async () => {
  // Putaran cron sungguhan (penjadwal tiap 5 menit) tidak menyentuh resi uji ini selama uji berjalan.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: TEST_RESI });
  if (kecuali.error) throw kecuali.error;
  for (const [key, email] of Object.entries(EMAILS)) {
    users[key as keyof typeof EMAILS] = await signIn(email);
  }
  const { data: sopir } = await service
    .from("drivers")
    .select("id")
    .eq("hp", HP_SOPIR_UJI)
    .maybeSingle();
  sopirUjiSudahAda = !!sopir;
});

afterAll(async () => {
  await service.from("shipments").delete().like("no_resi", "RS-CONTOH-UJI-%");
  // Sopir dihapus hanya bila dibuat oleh putaran uji ini dan tidak dipakai resi atau tautan mana pun.
  const { data: sopirUji } = await service
    .from("drivers")
    .select("id")
    .eq("hp", HP_SOPIR_UJI)
    .maybeSingle();
  if (sopirUji && !sopirUjiSudahAda) {
    const [{ count: dipakaiResi }, { count: dipakaiTautan }] = await Promise.all([
      service
        .from("shipments")
        .select("id", { count: "exact", head: true })
        .eq("driver_id", sopirUji.id),
      service
        .from("pod_upload_links")
        .select("id", { count: "exact", head: true })
        .eq("driver_id", sopirUji.id),
    ]);
    if (!dipakaiResi && !dipakaiTautan) {
      await service.from("drivers").delete().eq("id", sopirUji.id);
    }
  }
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", TEST_RESI);
});

describe("Selesai bila: cs A tidak bisa membaca resi cs B", () => {
  it("cs A hanya melihat resi miliknya", async () => {
    expect(await sampleResi(users.csA)).toEqual(CS_A_RESI);
  });

  it("cs A tidak mendapat resi cs B walau memintanya langsung lewat API", async () => {
    const { data, error } = await users.csA.from("shipments").select("*").in("no_resi", CS_B_RESI);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("cs B hanya melihat resi miliknya", async () => {
    expect(await sampleResi(users.csB)).toEqual(CS_B_RESI);
  });

  it("cs A tidak melihat sopir yang hanya mengantar resi cs B", async () => {
    const { data } = await users.csA.from("drivers").select("hp");
    expect(data?.map((d) => d.hp)).not.toContain("+628000000004");
  });
});

describe("Hak baca per peran", () => {
  it("supervisor_cs, admin_trucking, dan admin melihat semua resi contoh", async () => {
    const all = [...CS_A_RESI, ...CS_B_RESI];
    expect(await sampleResi(users.supervisor)).toEqual(all);
    expect(await sampleResi(users.trucking)).toEqual(all);
    expect(await sampleResi(users.admin)).toEqual(all);
  });

  it("vendor_koordinator hanya melihat resi vendornya", async () => {
    expect(await sampleResi(users.vendor)).toEqual(["RS-CONTOH-003", "RS-CONTOH-004"]);
  });

  it("vendor_koordinator tidak membaca profil pengguna lain", async () => {
    const { data } = await users.vendor.from("profiles").select("email");
    expect(data?.map((p) => p.email)).toEqual([EMAILS.vendor]);
  });

  it("pengguna tanpa login tidak bisa membaca resi", async () => {
    const { data, error } = await newClient().from("shipments").select("no_resi");
    expect(data ?? []).toEqual([]);
    expect(error?.code).toBe("42501");
  });

  it("cs tidak bisa membaca audit log", async () => {
    const { data } = await users.csA.from("audit_logs").select("id").limit(1);
    expect(data).toEqual([]);
  });
});

describe("Penulisan hanya lewat fungsi server", () => {
  it("cs tidak bisa mengubah resi secara langsung", async () => {
    const { error } = await users.csA
      .from("shipments")
      .update({ customer: "DIUBAH" })
      .eq("no_resi", "RS-CONTOH-001");
    expect(error?.code).toBe("42501");
    const { data } = await service
      .from("shipments")
      .select("customer")
      .eq("no_resi", "RS-CONTOH-001")
      .single();
    expect(data?.customer).not.toBe("DIUBAH");
  });

  it("cs tidak bisa memberi dirinya peran admin", async () => {
    const { data: me } = await users.csA.auth.getUser();
    const { error } = await users.csA
      .from("user_roles")
      .insert({ user_id: me.user!.id, role: "admin" });
    expect(error?.code).toBe("42501");
    const rpc = await users.csA.rpc("set_user_role", {
      _user_id: me.user!.id,
      _role: "admin",
      _grant: true,
    });
    expect(rpc.error?.code).toBe("42501");
  });

  it("cs tidak bisa mengimpor resi atau menandai tiba", async () => {
    const imp = await users.csA.rpc("import_shipments", { _rows: [], _dry_run: true });
    expect(imp.error?.code).toBe("42501");
    const { data: own } = await users.csA
      .from("shipments")
      .select("id")
      .eq("no_resi", "RS-CONTOH-002")
      .single();
    const arr = await users.csA.rpc("mark_arrived", { _shipment_id: own!.id });
    expect(arr.error?.code).toBe("42501");
  });

  it("audit log tidak bisa diubah, bahkan oleh service role", async () => {
    const { error } = await service.from("audit_logs").update({ aksi: "x" }).gt("id", 0);
    expect(error?.message).toMatch(/hanya bisa ditambah/);
  });
});

describe("Impor CSV oleh admin_trucking", () => {
  const row = {
    _baris: 2,
    no_resi: TEST_RESI,
    no_ti: "TI-UJI",
    no_job: "JOB-UJI",
    customer: "PT Uji",
    alamat: "Jl. Uji 1",
    jumlah_koli: "2",
    nama_sopir: "Sopir Uji (contoh)",
    hp_sopir: "0800-0000-0099",
    vendor: "",
    email_cs: EMAILS.csA,
    arrival_at: "",
  };

  it("pratinjau tidak menulis apa pun", async () => {
    const { data, error } = await users.trucking.rpc("import_shipments", {
      _rows: [row],
      _dry_run: true,
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ dry_run: true, baru: 1, gagal: 0 });
    const { data: found } = await service.from("shipments").select("id").eq("no_resi", TEST_RESI);
    expect(found).toEqual([]);
  });

  it("impor ulang no_resi yang sama memperbarui, tidak menggandakan", async () => {
    const first = await users.trucking.rpc("import_shipments", { _rows: [row], _dry_run: false });
    expect(first.data).toMatchObject({ baru: 1, perbarui: 0, gagal: 0 });
    const again = await users.trucking.rpc("import_shipments", {
      _rows: [{ ...row, customer: "PT Uji Baru" }],
      _dry_run: false,
    });
    expect(again.data).toMatchObject({ baru: 0, perbarui: 1, gagal: 0 });
    const { data } = await service.from("shipments").select("customer").eq("no_resi", TEST_RESI);
    expect(data).toEqual([{ customer: "PT Uji Baru" }]);
  });

  it("melaporkan baris gagal dengan alasannya", async () => {
    const { data } = await users.trucking.rpc("import_shipments", {
      _rows: [
        { ...row, _baris: 2, no_resi: `${TEST_RESI}-A`, jumlah_koli: "nol" },
        { ...row, _baris: 3, no_resi: `${TEST_RESI}-B`, vendor: "Vendor Tidak Ada" },
        { ...row, _baris: 4, no_resi: `${TEST_RESI}-C`, email_cs: "bukan.cs@example.com" },
        { ...row, _baris: 5, no_resi: `${TEST_RESI}-D`, arrival_at: "31/02/2026 10:00" },
        { ...row, _baris: 6, no_resi: `${TEST_RESI}-D` },
      ],
      _dry_run: true,
    });
    const result = data as unknown as { baris: { baris: number; aksi: string; alasan?: string }[] };
    expect(result.baris.map((b) => [b.baris, b.aksi])).toEqual([
      [2, "gagal"],
      [3, "gagal"],
      [4, "gagal"],
      [5, "gagal"],
      [6, "gagal"],
    ]);
    expect(result.baris[1]!.alasan).toMatch(/Vendor/);
    // No resi ganda di satu file selalu ditolak, walau baris pertamanya juga gagal.
    expect(result.baris[4]!.alasan).toMatch(/lebih dari sekali/);
  });

  it("menandai tiba sekali; tanda kedua ditolak", async () => {
    const { data: s } = await service
      .from("shipments")
      .select("id")
      .eq("no_resi", TEST_RESI)
      .single();
    const first = await users.trucking.rpc("mark_arrived", { _shipment_id: s!.id });
    expect(first.error).toBeNull();
    const second = await users.trucking.rpc("mark_arrived", { _shipment_id: s!.id });
    expect(second.error?.message).toMatch(/sudah ditandai tiba/);
  });

  it("menulis audit log untuk impor", async () => {
    const { data } = await service
      .from("audit_logs")
      .select("aksi")
      .eq("entitas", "shipments")
      .eq("aksi", "impor_resi")
      .limit(1);
    expect(data?.length).toBe(1);
  });
});

describe("Undangan pengguna (Edge Function)", () => {
  it("menolak pemanggil yang bukan admin", async () => {
    const { error } = await users.csA.functions.invoke("admin-invite-user", {
      body: { email: "x@example.com", nama: "X", role: "cs" },
    });
    expect((error as { context?: Response })?.context?.status).toBe(403);
  });

  it("menolak data undangan yang tidak valid dari admin", async () => {
    const { error } = await users.admin.functions.invoke("admin-invite-user", {
      body: { email: "bukan-email", nama: "X", role: "cs" },
    });
    expect((error as { context?: Response })?.context?.status).toBe(400);
  });
});
