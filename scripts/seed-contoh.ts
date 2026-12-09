// Isi data contoh fiktif Tahap 1: 2 vendor, 4 sopir, 8 resi RS-CONTOH-, dan pengguna per peran.
// Jalankan: bun scripts/seed-contoh.ts
// Butuh di .env.local (tidak di-commit): SUPABASE_SERVICE_ROLE_KEY dan SEED_PASSWORD.
// Aman dijalankan ulang: data dicocokkan lewat email, nama vendor, nomor HP, dan no_resi.
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.SEED_PASSWORD;
if (!url || !serviceKey || !password) {
  throw new Error(
    "Butuh SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, dan SEED_PASSWORD di .env/.env.local",
  );
}

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Role = "admin" | "supervisor_cs" | "cs" | "admin_trucking" | "vendor_koordinator";

// cs-b ada untuk uji "cs A tidak bisa membaca resi cs B".
export const SAMPLE_USERS: {
  key: string;
  email: string;
  nama: string;
  role: Role;
  vendor?: string;
}[] = [
  { key: "admin", email: "admin.contoh@example.com", nama: "Admin Contoh", role: "admin" },
  {
    key: "supervisor",
    email: "supervisor.contoh@example.com",
    nama: "Supervisor CS Contoh",
    role: "supervisor_cs",
  },
  { key: "cs-a", email: "cs.a.contoh@example.com", nama: "CS A Contoh", role: "cs" },
  { key: "cs-b", email: "cs.b.contoh@example.com", nama: "CS B Contoh", role: "cs" },
  {
    key: "trucking",
    email: "trucking.contoh@example.com",
    nama: "Admin Trucking Contoh",
    role: "admin_trucking",
  },
  {
    key: "vendor",
    email: "vendor.contoh@example.com",
    nama: "Koordinator Vendor Contoh",
    role: "vendor_koordinator",
    vendor: "PT Contoh Angkut Satu",
  },
];

const VENDORS = ["PT Contoh Angkut Satu", "CV Contoh Kirim Dua"];

// Awalan +62800 bukan prefiks nomor HP seluler, jadi tidak akan menjangkau orang sungguhan.
const DRIVERS = [
  { nama: "Sopir Uniair Satu (contoh)", hp: "+628000000001", vendor: null },
  { nama: "Sopir Uniair Dua (contoh)", hp: "+628000000002", vendor: null },
  { nama: "Sopir Vendor Satu (contoh)", hp: "+628000000003", vendor: "PT Contoh Angkut Satu" },
  { nama: "Sopir Vendor Dua (contoh)", hp: "+628000000004", vendor: "CV Contoh Kirim Dua" },
];

const yesterday = new Date(Date.now() - 26 * 3600 * 1000).toISOString();
const SHIPMENTS = [
  { no: "001", cs: "cs-a", hp: "+628000000001", arrival: yesterday },
  { no: "002", cs: "cs-a", hp: "+628000000002", arrival: null },
  { no: "003", cs: "cs-a", hp: "+628000000003", arrival: null },
  { no: "004", cs: "cs-a", hp: "+628000000003", arrival: yesterday },
  { no: "005", cs: "cs-b", hp: "+628000000001", arrival: yesterday },
  { no: "006", cs: "cs-b", hp: "+628000000002", arrival: null },
  { no: "007", cs: "cs-b", hp: "+628000000004", arrival: null },
  { no: "008", cs: "cs-b", hp: "+628000000004", arrival: yesterday },
];

async function must<T>(
  label: string,
  p: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${label}: ${error.message}`);
  return data;
}

async function findUserId(email: string): Promise<string | undefined> {
  for (let page = 1; page < 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit.id;
    if (data.users.length < 200) return undefined;
  }
  return undefined;
}

async function main() {
  const vendorIds = new Map<string, string>();
  for (const nama of VENDORS) {
    const rows = await must("vendor", admin.from("vendors").select("id").eq("nama", nama));
    const id =
      rows[0]?.id ??
      (await must("vendor insert", admin.from("vendors").insert({ nama }).select("id").single()))
        .id;
    vendorIds.set(nama, id);
  }

  const userIds = new Map<string, string>();
  for (const u of SAMPLE_USERS) {
    let id = await findUserId(u.email);
    if (!id) {
      const { data, error } = await admin.auth.admin.createUser({
        email: u.email,
        password,
        email_confirm: true,
        user_metadata: { nama: u.nama },
      });
      if (error) throw new Error(`createUser ${u.email}: ${error.message}`);
      id = data.user.id;
    } else {
      await must("update password", admin.auth.admin.updateUserById(id, { password }));
    }
    userIds.set(u.key, id);
    await must(
      "profile",
      admin
        .from("profiles")
        .update({ nama: u.nama, vendor_id: u.vendor ? vendorIds.get(u.vendor)! : null })
        .eq("id", id),
    );
    await must(
      "role",
      admin
        .from("user_roles")
        .upsert(
          { user_id: id, role: u.role },
          { onConflict: "user_id,role", ignoreDuplicates: true },
        ),
    );
  }

  const driverIds = new Map<string, string>();
  for (const d of DRIVERS) {
    const row = await must(
      "driver",
      admin
        .from("drivers")
        .upsert(
          { nama: d.nama, hp: d.hp, vendor_id: d.vendor ? vendorIds.get(d.vendor)! : null },
          { onConflict: "hp" },
        )
        .select("id")
        .single(),
    );
    driverIds.set(d.hp, row.id);
  }

  for (const s of SHIPMENTS) {
    const driver = DRIVERS.find((d) => d.hp === s.hp)!;
    await must(
      "shipment",
      admin.from("shipments").upsert(
        {
          no_resi: `RS-CONTOH-${s.no}`,
          no_ti: `TI-CONTOH-${s.no}`,
          no_job: `JOB-CONTOH-${s.no}`,
          customer: `PT Customer Contoh ${s.no}`,
          alamat: `Jl. Contoh No. ${Number(s.no)}, Jakarta`,
          jumlah_koli: Number(s.no) + 1,
          driver_id: driverIds.get(s.hp)!,
          vendor_id: driver.vendor ? vendorIds.get(driver.vendor)! : null,
          cs_id: userIds.get(s.cs)!,
          arrival_at: s.arrival,
          is_sample: true,
        },
        { onConflict: "no_resi" },
      ),
    );
  }

  console.log(
    `Selesai: ${VENDORS.length} vendor, ${DRIVERS.length} sopir, ${SHIPMENTS.length} resi, ${SAMPLE_USERS.length} pengguna.`,
  );
  for (const u of SAMPLE_USERS) console.log(`  ${u.role.padEnd(18)} ${u.email}`);
}

await main();
