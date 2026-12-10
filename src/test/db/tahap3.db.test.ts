// Uji Tahap 3 lewat API Supabase sungguhan: verifikasi POD (terima/tolak), pengecualian cap,
// kertas asli, ganti sopir, view antrean_pod, dan audit. POD uji dibuat lewat Edge Function
// `sopir` (tautan, OTP dari outbox, unggah, kirim) seperti sopir sungguhan. Resi uji sementara
// (RS-CONTOH-UJI-T3-*) dan sopir uji dihapus di akhir.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, Json } from "@/integrations/supabase/types";

const url = process.env["VITE_SUPABASE_URL"]!;
const anonKey = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
const serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"]!;
const password = process.env["SEED_PASSWORD"]!;
const FN = `${url}/functions/v1`;

type Client = SupabaseClient<Database>;
type Akun = { client: Client; jwt: string; id: string };
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service: Client = createClient<Database>(url, serviceKey, opts);

async function login(email: string): Promise<Akun> {
  const client = createClient<Database>(url, anonKey, opts);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { client, jwt: data.session.access_token, id: data.user.id };
}

type Jawaban = { status: number; body: Record<string, unknown> };

async function sopir(aksi: string, body: unknown): Promise<Jawaban> {
  const res = await fetch(`${FN}/sopir?aksi=${aksi}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: anonKey },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function unggah(sesi: string, kiriman: string, halaman: number) {
  const res = await fetch(`${FN}/sopir?aksi=unggah`, {
    method: "POST",
    headers: {
      "Content-Type": "image/jpeg",
      apikey: anonKey,
      "x-sesi": sesi,
      "x-kiriman": kiriman,
      "x-halaman": String(halaman),
    },
    body: new Blob([JPEG as Uint8Array<ArrayBuffer>]),
  });
  return res.status;
}

async function tautan(jwt: string, shipmentId: string): Promise<Jawaban> {
  const res = await fetch(`${FN}/tautan-sopir`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${jwt}`,
    },
    body: JSON.stringify({ shipment_id: shipmentId }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const tokenDari = (u: unknown) => String(u).split("/p/")[1]!;

async function otpTerakhir(shipmentId: string): Promise<string> {
  const { data } = await service
    .from("messages_outbox")
    .select("isi")
    .eq("shipment_id", shipmentId)
    .eq("templat", "otp")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  return /: (\d{6})\./.exec(data!.isi)![1]!;
}

async function masuk(token: string, shipmentId: string): Promise<string> {
  expect((await sopir("kirim_otp", { token })).status).toBe(200);
  const r = await sopir("cek_otp", { token, kode: await otpTerakhir(shipmentId) });
  expect(r.status).toBe(200);
  return String(r.body["sesi"]);
}

// JPEG 1x1 minimal yang valid.
const JPEG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);

const STAMP = Date.now();
const PREFIX = `RS-CONTOH-UJI-T3-${STAMP}-`;
const HP_SOPIR_BARU = "+628000000098";
const HP_SOPIR_NONAKTIF = "+628000000097";
const ids: Record<string, string> = {};
const pod: Record<string, { podId: string; sesi: string; token: string }> = {};
let admin: Akun, supervisor: Akun, csA: Akun, csB: Akun, trucking: Akun, vendor: Akun;
let drv: Record<"uniair" | "vendorSatu" | "vendorDua" | "baru" | "nonaktif", string>;
let vendorSatuId: string;
// Nilai billing_requires_original sebelum uji (keputusan keuangan masih terbuka): dibaca di
// beforeAll, dan hanya dikembalikan persis ke nilai itu bila uji ini mengubahnya.
let billingAwal: boolean | null = null;
let billingDiubah = false;

async function pulihkanBilling() {
  if (!billingDiubah || billingAwal === null) return;
  const { error } = await service
    .from("settings")
    .update({ value: billingAwal })
    .eq("key", "billing_requires_original");
  if (error) throw new Error(`billing_requires_original gagal dipulihkan: ${error.message}`);
  billingDiubah = false;
}

const jamLalu = (jam: number) => new Date(Date.now() - jam * 3600_000).toISOString();

async function buatResi(
  key: string,
  extra: Partial<Database["public"]["Tables"]["shipments"]["Insert"]> = {},
) {
  const { data, error } = await service
    .from("shipments")
    .insert({
      no_resi: PREFIX + key,
      customer: "PT Uji Verifikasi",
      alamat: "Jl. Uji Verifikasi 3",
      jumlah_koli: 2,
      driver_id: drv.uniair,
      cs_id: csA.id,
      arrival_at: jamLalu(2),
      is_sample: true,
      ...extra,
    })
    .select("id")
    .single();
  if (error) throw error;
  ids[key] = data.id;
  return data.id;
}

// Sopir mengirim POD satu halaman lewat Edge Function. Tanpa sesi: terbitkan tautan dan masuk OTP.
async function kirimPod(key: string, capTidakTersedia = false) {
  const id = ids[key]!;
  if (!pod[key]) {
    const token = tokenDari((await tautan(admin.jwt, id)).body["url"]);
    pod[key] = { token, sesi: await masuk(token, id), podId: "" };
  }
  const { sesi } = pod[key];
  const kiriman = crypto.randomUUID();
  expect(await unggah(sesi, kiriman, 1)).toBe(200);
  const r = await sopir("kirim", {
    sesi,
    kiriman,
    nama_penerima: "Penerima Uji",
    cap_ok: !capTidakTersedia,
    cap_tidak_tersedia: capTidakTersedia,
    ...(capTidakTersedia ? { alasan_tanpa_cap: "Cap dibawa kantor pusat customer" } : {}),
    halaman: [{ halaman: 1, sumber: "kamera" }],
  });
  expect(r.status).toBe(200);
  const { data } = await service
    .from("pods")
    .select("id")
    .eq("shipment_id", id)
    .eq("versi", Number(r.body["versi"]))
    .single();
  pod[key].podId = data!.id;
  return { podId: data!.id, versi: Number(r.body["versi"]) };
}

const CHECKLIST_OK = {
  resi_cocok: true,
  ttd_nama: true,
  cap: true,
  koli_catatan: true,
  halaman_terbaca: true,
};

async function shipment(key: string) {
  const { data } = await service.from("shipments").select("*").eq("id", ids[key]!).single();
  return data!;
}

async function unggahBukti(key: string): Promise<string> {
  const path = `${ids[key]}/pengecualian/${crypto.randomUUID()}.jpg`;
  const { error } = await service.storage
    .from("pod-photos")
    .upload(path, JPEG, { contentType: "image/jpeg" });
  if (error) throw error;
  return path;
}

async function hapusFolder(prefix: string) {
  const { data } = await service.storage.from("pod-photos").list(prefix, { limit: 100 });
  for (const item of data ?? []) {
    const p = `${prefix}/${item.name}`;
    if (item.id === null) await hapusFolder(p);
    else await service.storage.from("pod-photos").remove([p]);
  }
}

beforeAll(async () => {
  const { data: billing, error: billingErr } = await service
    .from("settings")
    .select("value")
    .eq("key", "billing_requires_original")
    .single();
  if (billingErr) throw billingErr;
  if (typeof billing.value !== "boolean") {
    throw new Error("billing_requires_original harus boolean sebelum uji");
  }
  billingAwal = billing.value;
  // Putaran cron sungguhan (penjadwal tiap 5 menit) tidak menyentuh resi uji ini selama uji berjalan.
  const kecuali = await service.from("penjadwal_kecuali_uji").insert({ awalan: PREFIX });
  if (kecuali.error) throw kecuali.error;
  [admin, supervisor, csA, csB, trucking, vendor] = await Promise.all([
    login("admin.contoh@example.com"),
    login("supervisor.contoh@example.com"),
    login("cs.a.contoh@example.com"),
    login("cs.b.contoh@example.com"),
    login("trucking.contoh@example.com"),
    login("vendor.contoh@example.com"),
  ]);
  await service.from("rate_limits").delete().like("kunci", "otp_ip:%");

  const { data: v } = await service
    .from("vendors")
    .select("id")
    .eq("nama", "PT Contoh Angkut Satu")
    .single();
  vendorSatuId = v!.id;
  const { data: d } = await service
    .from("drivers")
    .select("id, hp")
    .in("hp", ["+628000000001", "+628000000003", "+628000000004"]);
  const byHp = (hp: string) => d!.find((x) => x.hp === hp)!.id;
  const { data: baru, error } = await service
    .from("drivers")
    .upsert(
      [
        {
          nama: "Sopir Vendor Uji T3 (contoh)",
          hp: HP_SOPIR_BARU,
          vendor_id: vendorSatuId,
          aktif: true,
        },
        {
          nama: "Sopir Nonaktif Uji T3 (contoh)",
          hp: HP_SOPIR_NONAKTIF,
          vendor_id: vendorSatuId,
          aktif: false,
        },
      ],
      { onConflict: "hp" },
    )
    .select("id, hp");
  if (error) throw error;
  drv = {
    uniair: byHp("+628000000001"),
    vendorSatu: byHp("+628000000003"),
    vendorDua: byHp("+628000000004"),
    baru: baru!.find((x) => x.hp === HP_SOPIR_BARU)!.id,
    nonaktif: baru!.find((x) => x.hp === HP_SOPIR_NONAKTIF)!.id,
  };

  await Promise.all([
    buatResi("cap"),
    buatResi("tanpacap"),
    buatResi("tolak"),
    buatResi("vendorpod", { driver_id: drv.vendorSatu, vendor_id: vendorSatuId }),
    buatResi("ganti", { driver_id: drv.vendorSatu, vendor_id: vendorSatuId }),
    buatResi("gantics"),
    buatResi("lama", { arrival_at: jamLalu(30) }),
    buatResi("lewat", { arrival_at: jamLalu(24 * 10) }),
  ]);
  await kirimPod("cap");
  await kirimPod("tanpacap", true);
  await kirimPod("tolak");
  await kirimPod("vendorpod");
});

afterAll(async () => {
  await pulihkanBilling();
  // Outbox dihapus sebelum resi (shipment_id menjadi null saat resi dihapus).
  for (const id of Object.values(ids)) {
    await service.from("messages_outbox").delete().eq("shipment_id", id);
  }
  // Resi dihapus dulu (pods/pod_files/stamp_exceptions ikut terhapus): foto yang masih tercatat
  // dilindungi trigger storage pod_photos_lindungi_tercatat dan tidak bisa dihapus.
  await service.from("shipments").delete().like("no_resi", `${PREFIX}%`);
  for (const id of Object.values(ids)) {
    await hapusFolder(id);
  }
  await service.from("drivers").delete().in("hp", [HP_SOPIR_BARU, HP_SOPIR_NONAKTIF]);
  await service.from("penjadwal_kecuali_uji").delete().eq("awalan", PREFIX);
});

describe("Selesai bila: POD tanpa cap dan tanpa pengecualian tidak bisa diterima", () => {
  it("checklist cap: false tanpa pengecualian ditolak lewat RPC langsung", async () => {
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["cap"]!.podId,
      _checklist: { ...CHECKLIST_OK, cap: false },
    });
    expect(error?.code).toBe("22023");
    expect(error?.message).toMatch(/pengecualian cap yang sudah disetujui/);
    expect((await shipment("cap")).photo_status).toBe("MENUNGGU_VERIFIKASI");
  });

  it("POD cap_tidak_tersedia dengan checklist cap: true tanpa pengecualian ditolak", async () => {
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["tanpacap"]!.podId,
      _checklist: CHECKLIST_OK,
    });
    expect(error?.code).toBe("22023");
    expect(error?.message).toMatch(/pengecualian cap/);
  });

  it("checklist kurang satu kunci, bernilai non-boolean, berkunci asing, atau bukan objek ditolak", async () => {
    const { halaman_terbaca: _, ...kurang } = CHECKLIST_OK;
    const salah: Json[] = [
      kurang,
      { ...CHECKLIST_OK, cap: "true" },
      { ...CHECKLIST_OK, resi_cocok: 1 },
      { ...CHECKLIST_OK, resi_cocok: null },
      { ...CHECKLIST_OK, tambahan: true },
      [true, true, true, true, true],
      "semua",
    ];
    for (const c of salah) {
      const { error } = await csA.client.rpc("terima_pod", {
        _pod_id: pod["cap"]!.podId,
        _checklist: c,
      });
      expect(error?.code).toBe("22023");
      expect(error?.message).toMatch(/Checklist harus berisi/);
    }
  });

  it("poin selain cap yang tidak dicentang ditolak", async () => {
    for (const k of ["resi_cocok", "ttd_nama", "koli_catatan", "halaman_terbaca"]) {
      const { error } = await csA.client.rpc("terima_pod", {
        _pod_id: pod["cap"]!.podId,
        _checklist: { ...CHECKLIST_OK, [k]: false },
      });
      expect(error?.message).toMatch(/wajib dicentang/);
    }
    expect((await shipment("cap")).photo_status).toBe("MENUNGGU_VERIFIKASI");
  });
});

describe("Pengecualian cap", () => {
  let exceptionId: string;

  it("cs B tidak bisa mengajukan untuk resi cs A", async () => {
    const { error } = await csB.client.rpc("ajukan_pengecualian_cap", {
      _pod_id: pod["cap"]!.podId,
      _alasan: "Customer tidak punya cap",
      _bukti_path: await unggahBukti("cap"),
    });
    expect(error?.code).toBe("42501");
  });

  it("bukti wajib ada di storage dan berada di folder pengecualian resi itu", async () => {
    const buktiLain = await unggahBukti("tolak");
    for (const path of [
      "",
      buktiLain,
      `${ids["cap"]}/pengecualian/${crypto.randomUUID()}.jpg`,
      `${ids["cap"]}/pengecualian/../x.jpg`,
    ]) {
      const { error } = await csA.client.rpc("ajukan_pengecualian_cap", {
        _pod_id: pod["cap"]!.podId,
        _alasan: "Customer tidak punya cap",
        _bukti_path: path,
      });
      expect(error?.code).toBe("22023");
      expect(error?.message).toMatch(/Bukti pengganti cap/);
    }
  });

  it("supervisor mengajukan; pengajuan ganda ditolak", async () => {
    const { data, error } = await supervisor.client.rpc("ajukan_pengecualian_cap", {
      _pod_id: pod["cap"]!.podId,
      _alasan: "Customer tidak punya cap, diganti surat jalan bertanda tangan",
      _bukti_path: await unggahBukti("cap"),
    });
    expect(error).toBeNull();
    exceptionId = data!;
    const ganda = await csA.client.rpc("ajukan_pengecualian_cap", {
      _pod_id: pod["cap"]!.podId,
      _alasan: "Ganda",
      _bukti_path: await unggahBukti("cap"),
    });
    expect(ganda.error?.message).toMatch(/sudah punya pengajuan/);
  });

  it("pengecualian yang masih diajukan belum membuat POD tanpa cap bisa diterima", async () => {
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["cap"]!.podId,
      _checklist: { ...CHECKLIST_OK, cap: false },
    });
    expect(error?.message).toMatch(/pengecualian cap yang sudah disetujui/);
  });

  it("pengaju (supervisor_cs) tidak bisa menyetujui pengajuannya sendiri", async () => {
    const { error } = await supervisor.client.rpc("putuskan_pengecualian_cap", {
      _exception_id: exceptionId,
      _setuju: true,
      _catatan: "",
    });
    expect(error?.code).toBe("42501");
    expect(error?.message).toMatch(/Pengaju tidak boleh memutuskan/);
  });

  it("cs dan vendor tidak bisa memutuskan pengecualian", async () => {
    for (const a of [csA, vendor]) {
      const { error } = await a.client.rpc("putuskan_pengecualian_cap", {
        _exception_id: exceptionId,
        _setuju: true,
        _catatan: "",
      });
      expect(error?.code).toBe("42501");
    }
  });

  it("setelah disetujui akun lain, POD dengan cap: false diterima", async () => {
    const ok = await admin.client.rpc("putuskan_pengecualian_cap", {
      _exception_id: exceptionId,
      _setuju: true,
      _catatan: "Bukti pengganti cukup",
    });
    expect(ok.error).toBeNull();
    const lagi = await admin.client.rpc("putuskan_pengecualian_cap", {
      _exception_id: exceptionId,
      _setuju: false,
      _catatan: "",
    });
    expect(lagi.error?.message).toMatch(/sudah diputuskan/);

    const { data: reviewId, error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["cap"]!.podId,
      _checklist: { ...CHECKLIST_OK, cap: false },
    });
    expect(error).toBeNull();
    const { data: review } = await service
      .from("pod_reviews")
      .select("keputusan, exception_id, reviewer_id, checklist")
      .eq("id", reviewId!)
      .single();
    expect(review).toEqual({
      keputusan: "terima",
      exception_id: exceptionId,
      reviewer_id: csA.id,
      checklist: { ...CHECKLIST_OK, cap: false },
    });
    expect((await shipment("cap")).photo_status).toBe("DITERIMA");
    const { data: p } = await service
      .from("pods")
      .select("status")
      .eq("id", pod["cap"]!.podId)
      .single();
    expect(p!.status).toBe("DITERIMA");
  });

  it("terima dua kali ditolak", async () => {
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["cap"]!.podId,
      _checklist: CHECKLIST_OK,
    });
    expect(error?.message).toMatch(/tidak sedang menunggu verifikasi/);
  });

  it("setelah diterima tautan berstatus selesai dan sopir mendapat 'tautan tidak berlaku'", async () => {
    const { data } = await service
      .from("pod_upload_links")
      .select("status")
      .eq("shipment_id", ids["cap"]!);
    expect(data).toEqual([{ status: "selesai" }]);
    const r = await sopir("buka", { token: pod["cap"]!.token });
    expect(r.status).toBe(404);
    expect(r.body["kode"]).toBe("tautan_tidak_berlaku");
    expect((await sopir("status", { sesi: pod["cap"]!.sesi })).status).toBe(401);
  });

  it("pengecualian ditolak supervisor: POD cap_tidak_tersedia tetap tidak bisa diterima", async () => {
    const { data: exc } = await csA.client.rpc("ajukan_pengecualian_cap", {
      _pod_id: pod["tanpacap"]!.podId,
      _alasan: "Customer tidak memberi cap",
      _bukti_path: await unggahBukti("tanpacap"),
    });
    const putus = await supervisor.client.rpc("putuskan_pengecualian_cap", {
      _exception_id: exc!,
      _setuju: false,
      _catatan: "Bukti tidak cukup",
    });
    expect(putus.error).toBeNull();
    const { error } = await csA.client.rpc("terima_pod", {
      _pod_id: pod["tanpacap"]!.podId,
      _checklist: CHECKLIST_OK,
    });
    expect(error?.message).toMatch(/pengecualian cap yang sudah disetujui/);
  });
});

describe("Hak akses verifikasi", () => {
  it("cs B tidak bisa menerima atau menolak POD resi cs A", async () => {
    const t = await csB.client.rpc("terima_pod", {
      _pod_id: pod["tolak"]!.podId,
      _checklist: CHECKLIST_OK,
    });
    expect(t.error?.code).toBe("42501");
    const r = await csB.client.rpc("tolak_pod", {
      _pod_id: pod["tolak"]!.podId,
      _alasan: "buram",
      _catatan: "",
    });
    expect(r.error?.code).toBe("42501");
  });

  it("vendor_koordinator dan admin_trucking tidak bisa menerima POD", async () => {
    for (const a of [vendor, trucking]) {
      const { error } = await a.client.rpc("terima_pod", {
        _pod_id: pod["vendorpod"]!.podId,
        _checklist: CHECKLIST_OK,
      });
      expect(error?.code).toBe("42501");
    }
    expect((await shipment("vendorpod")).photo_status).toBe("MENUNGGU_VERIFIKASI");
  });
});

describe("Tolak dan unggah ulang", () => {
  let versi1: string;

  it("alasan 'lainnya' tanpa catatan ditolak", async () => {
    for (const catatan of ["", "   "]) {
      const { error } = await csA.client.rpc("tolak_pod", {
        _pod_id: pod["tolak"]!.podId,
        _alasan: "lainnya",
        _catatan: catatan,
      });
      expect(error?.code).toBe("22023");
      expect(error?.message).toMatch(/wajib disertai catatan/);
    }
  });

  it("tolak sah membuat status DITOLAK dan tautan tetap aktif", async () => {
    versi1 = pod["tolak"]!.podId;
    const { data: reviewId, error } = await csA.client.rpc("tolak_pod", {
      _pod_id: versi1,
      _alasan: "buram",
      _catatan: "Halaman 1 buram",
    });
    expect(error).toBeNull();
    const { data: review } = await service
      .from("pod_reviews")
      .select("keputusan, alasan_tolak, catatan")
      .eq("id", reviewId!)
      .single();
    expect(review).toEqual({
      keputusan: "tolak",
      alasan_tolak: "buram",
      catatan: "Halaman 1 buram",
    });
    expect((await shipment("tolak")).photo_status).toBe("DITOLAK");
    const { data: links } = await service
      .from("pod_upload_links")
      .select("status")
      .eq("shipment_id", ids["tolak"]!);
    expect(links).toEqual([{ status: "aktif" }]);
  });

  it("unggah ulang sopir dengan kiriman yang sudah tercatat: 409 sudah_terkirim, foto v1 tetap", async () => {
    const { data: f } = await service
      .from("pod_files")
      .select("storage_path")
      .eq("pod_id", versi1)
      .single();
    const kirimanV1 = f!.storage_path.split("/")[1]!;
    const res = await fetch(`${FN}/sopir?aksi=unggah`, {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        apikey: anonKey,
        "x-sesi": pod["tolak"]!.sesi,
        "x-kiriman": kirimanV1,
        "x-halaman": "1",
      },
      body: new Blob([Uint8Array.from([...JPEG, 1, 2, 3, 4])]),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { kode: string }).kode).toBe("sudah_terkirim");
    const { data } = await service.storage.from("pod-photos").download(f!.storage_path);
    expect(data!.size).toBe(JPEG.length);
  });

  it("sopir mengirim ulang (versi 2), status kembali MENUNGGU_VERIFIKASI, versi 1 tetap ada", async () => {
    const { versi } = await kirimPod("tolak");
    expect(versi).toBe(2);
    expect((await shipment("tolak")).photo_status).toBe("MENUNGGU_VERIFIKASI");
    const { data } = await service
      .from("pods")
      .select("id, versi, status")
      .eq("shipment_id", ids["tolak"]!)
      .order("versi");
    expect(data!.map((p) => [p.versi, p.status])).toEqual([
      [1, "DITOLAK"],
      [2, "MENUNGGU_VERIFIKASI"],
    ]);
    expect(data![0]!.id).toBe(versi1);
  });

  it("menerima versi lama ditolak; versi terbaru diterima", async () => {
    const lama = await csA.client.rpc("terima_pod", { _pod_id: versi1, _checklist: CHECKLIST_OK });
    expect(lama.error?.message).toMatch(/versi POD terbaru/);
    const baru = await csA.client.rpc("terima_pod", {
      _pod_id: pod["tolak"]!.podId,
      _checklist: CHECKLIST_OK,
    });
    expect(baru.error).toBeNull();
    expect((await shipment("tolak")).photo_status).toBe("DITERIMA");
  });
});

describe("Kertas asli diterima", () => {
  const ok = () => ({
    _shipment_id: ids["tolak"]!,
    _diterima_at: new Date(Date.now() - 60_000).toISOString(),
    _penerima: "Resepsionis Kantor",
    _cocok_dengan_foto: true,
  });

  it("cocok_dengan_foto false, tanggal masa depan, atau sebelum arrival ditolak", async () => {
    const cases = [
      { ...ok(), _cocok_dengan_foto: false },
      { ...ok(), _diterima_at: new Date(Date.now() + 86400_000).toISOString() },
      { ...ok(), _diterima_at: jamLalu(5) },
    ];
    const pesan = [/cocok dengan foto/, /masa depan/, /sebelum waktu tiba/];
    for (const [i, args] of cases.entries()) {
      const { error } = await trucking.client.rpc("tandai_asli_diterima", args);
      expect(error?.code).toBe("22023");
      expect(error?.message).toMatch(pesan[i]!);
    }
  });

  it("cs B dan vendor ditolak", async () => {
    for (const a of [csB, vendor]) {
      const { error } = await a.client.rpc("tandai_asli_diterima", ok());
      expect(error?.code).toBe("42501");
    }
  });

  it("admin_trucking berhasil sekali; siap_tagih menyala; pencatatan kedua ditolak", async () => {
    const sebelum = await csA.client
      .from("antrean_pod")
      .select("siap_tagih")
      .eq("id", ids["tolak"]!)
      .single();
    expect(sebelum.data!.siap_tagih).toBe(false);

    const { error } = await trucking.client.rpc("tandai_asli_diterima", ok());
    expect(error).toBeNull();
    const s = await shipment("tolak");
    expect(s.original_status).toBe("DITERIMA_KANTOR");
    const { data: po } = await service
      .from("pod_originals")
      .select("penerima, cocok_dengan_foto, dicatat_oleh")
      .eq("shipment_id", ids["tolak"]!)
      .single();
    expect(po).toEqual({
      penerima: "Resepsionis Kantor",
      cocok_dengan_foto: true,
      dicatat_oleh: trucking.id,
    });

    const sesudah = await csA.client
      .from("antrean_pod")
      .select("siap_tagih")
      .eq("id", ids["tolak"]!)
      .single();
    expect(sesudah.data!.siap_tagih).toBe(true);

    const lagi = await csA.client.rpc("tandai_asli_diterima", ok());
    expect(lagi.error?.message).toMatch(/sudah dicatat/);
  });

  it("siap_tagih mengikuti billing_requires_original", async () => {
    const baca = async () =>
      (await csA.client.from("antrean_pod").select("siap_tagih").eq("id", ids["cap"]!).single())
        .data!.siap_tagih;
    // Resi "cap": foto DITERIMA, kertas asli belum: siap_tagih = tidak butuh kertas asli.
    const awal = billingAwal === true;
    expect(await baca()).toBe(!awal);
    try {
      billingDiubah = true;
      const { error } = await service
        .from("settings")
        .update({ value: !awal })
        .eq("key", "billing_requires_original");
      expect(error).toBeNull();
      expect(await baca()).toBe(awal);
    } finally {
      await pulihkanBilling();
    }
    expect(await baca()).toBe(!awal);
  });
});

describe("Ganti sopir", () => {
  let tokenLama: string;

  it("vendor_koordinator hanya bisa memakai sopir dari vendornya sendiri", async () => {
    tokenLama = tokenDari((await tautan(admin.jwt, ids["ganti"]!)).body["url"]);
    expect((await sopir("buka", { token: tokenLama })).status).toBe(200);
    for (const d of [drv.vendorDua, drv.uniair]) {
      const { error } = await vendor.client.rpc("ganti_sopir", {
        _shipment_id: ids["ganti"]!,
        _driver_id: d,
      });
      expect(error?.code).toBe("42501");
      expect(error?.message).toMatch(/vendor Anda/);
    }
    const nonaktif = await vendor.client.rpc("ganti_sopir", {
      _shipment_id: ids["ganti"]!,
      _driver_id: drv.nonaktif,
    });
    expect(nonaktif.error?.message).toMatch(/tidak aktif/);
    expect((await shipment("ganti")).driver_id).toBe(drv.vendorSatu);
  });

  it("vendor_koordinator mengganti sopir resi vendornya; tautan lama dicabut", async () => {
    const { error } = await vendor.client.rpc("ganti_sopir", {
      _shipment_id: ids["ganti"]!,
      _driver_id: drv.baru,
    });
    expect(error).toBeNull();
    const s = await shipment("ganti");
    expect([s.driver_id, s.vendor_id]).toEqual([drv.baru, vendorSatuId]);
    const { data: links } = await service
      .from("pod_upload_links")
      .select("status")
      .eq("shipment_id", ids["ganti"]!);
    expect(links).toEqual([{ status: "dicabut" }]);
    expect((await sopir("buka", { token: tokenLama })).status).toBe(404);
  });

  it("vendor_koordinator dan cs B tidak bisa mengganti sopir resi di luar haknya", async () => {
    for (const a of [vendor, csB]) {
      const { error } = await a.client.rpc("ganti_sopir", {
        _shipment_id: ids["gantics"]!,
        _driver_id: drv.baru,
      });
      expect(error?.code).toBe("42501");
    }
    const trk = await trucking.client.rpc("ganti_sopir", {
      _shipment_id: ids["cap"]!,
      _driver_id: drv.vendorSatu,
    });
    expect(trk.error?.message).toMatch(/sudah diterima/);
  });

  it("cs pemilik mengganti ke sopir vendor: vendor_id mengikuti sopir", async () => {
    const { error } = await csA.client.rpc("ganti_sopir", {
      _shipment_id: ids["gantics"]!,
      _driver_id: drv.vendorSatu,
    });
    expect(error).toBeNull();
    const s = await shipment("gantics");
    expect([s.driver_id, s.vendor_id]).toEqual([drv.vendorSatu, vendorSatuId]);
  });

  it("impor dengan sopir lain mencabut tautan tepat satu kali (trigger, bukan ganda)", async () => {
    await tautan(admin.jwt, ids["gantics"]!);
    const { data: link } = await service
      .from("pod_upload_links")
      .select("id")
      .eq("shipment_id", ids["gantics"]!)
      .eq("status", "aktif")
      .single();
    const { data, error } = await trucking.client.rpc("import_shipments", {
      _rows: [
        {
          no_resi: PREFIX + "gantics",
          customer: "PT Uji Verifikasi",
          alamat: "Jl. Uji Verifikasi 3",
          jumlah_koli: "2",
          nama_sopir: "Sopir Uniair Satu (contoh)",
          hp_sopir: "+628000000001",
          vendor: "",
          email_cs: "cs.a.contoh@example.com",
          arrival_at: "",
        },
      ],
      _dry_run: false,
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ perbarui: 1, gagal: 0 });
    const s = await shipment("gantics");
    expect([s.driver_id, s.vendor_id]).toEqual([drv.uniair, null]);
    const { data: l } = await service
      .from("pod_upload_links")
      .select("status, revoked_by")
      .eq("id", link!.id)
      .single();
    expect(l).toEqual({ status: "dicabut", revoked_by: trucking.id });
    const { data: audit } = await service
      .from("audit_logs")
      .select("id")
      .eq("entitas", "pod_upload_links")
      .eq("entitas_id", link!.id)
      .eq("aksi", "update");
    expect(audit).toHaveLength(1);
  });
});

describe("View antrean_pod", () => {
  const kunci = () => Object.values(ids);

  it("cs A hanya melihat resinya; cs B tidak melihat resi cs A", async () => {
    const { data } = await csA.client.from("antrean_pod").select("id, cs_id, no_resi");
    expect(data!.length).toBeGreaterThan(0);
    expect(data!.every((r) => r.cs_id === csA.id)).toBe(true);
    expect(data!.map((r) => r.no_resi)).not.toContain("RS-CONTOH-005");
    const b = await csB.client.from("antrean_pod").select("id").in("id", kunci());
    expect(b.data).toEqual([]);
  });

  it("vendor hanya melihat status resi vendornya, tanpa kolom POD", async () => {
    const { data } = await vendor.client.from("antrean_pod").select("*").in("id", kunci());
    expect(data!.map((r) => r.no_resi).sort()).toEqual([PREFIX + "ganti", PREFIX + "vendorpod"]);
    const r = data!.find((x) => x.no_resi === PREFIX + "vendorpod")!;
    expect(r.photo_status).toBe("MENUNGGU_VERIFIKASI");
    expect(r).toMatchObject({
      pod_id: null,
      pod_versi: null,
      pod_uploaded_at: null,
      pod_cap_tidak_tersedia: null,
      pengecualian_id: null,
      pengecualian_status: null,
      pod_diterima_at: null,
    });
    const { data: adm } = await admin.client
      .from("antrean_pod")
      .select("pod_id, pod_versi")
      .eq("id", ids["vendorpod"]!)
      .single();
    expect(adm).toEqual({ pod_id: pod["vendorpod"]!.podId, pod_versi: 1 });
    const pods = await vendor.client.from("pods").select("id").eq("shipment_id", ids["vendorpod"]!);
    expect(pods.data).toEqual([]);
  });

  it("kolom turunan dan urutan urgensi", async () => {
    const { data } = await admin.client
      .from("antrean_pod")
      .select("*")
      .in("id", kunci())
      .order("skor_urgensi", { ascending: false })
      .order("arrival_at", { ascending: true, nullsFirst: false });
    const by = (k: string) => data!.find((r) => r.id === ids[k])!;

    expect(by("lama")).toMatchObject({ belum_unggah_lewat_24j: true, skor_urgensi: 500 });
    expect(by("lama").jam_sejak_arrival).toBeGreaterThanOrEqual(29.9);
    expect(by("lewat")).toMatchObject({ asli_lewat_batas: true, skor_urgensi: 500 });
    expect(by("vendorpod")).toMatchObject({ skor_urgensi: 400, sopir_vendor: true });
    expect(by("tanpacap")).toMatchObject({
      skor_urgensi: 400,
      pod_cap_tidak_tersedia: true,
      pengecualian_status: "ditolak",
    });
    expect(by("cap")).toMatchObject({
      skor_urgensi: 50,
      diterima_hari_ini: true,
      pengecualian_status: "disetujui",
      tautan_aktif: false,
      asli_lewat_batas: false,
    });
    expect(by("tolak")).toMatchObject({ skor_urgensi: 0, siap_tagih: true, pod_versi: 2 });
    expect(by("gantics")).toMatchObject({ sopir_vendor: false, belum_unggah_lewat_24j: false });
    expect(new Date(by("lama").original_deadline!).getTime()).toBeGreaterThan(Date.now());
    // Urutan: skor tertinggi di atas, lalu arrival paling lama.
    const skor = data!.map((r) => r.skor_urgensi!);
    expect([...skor].sort((a, b) => b - a)).toEqual(skor);
    expect(data![0]!.id).toBe(ids["lewat"]);
  });
});

describe("Audit log", () => {
  it("terima, tolak, pengecualian, dan asli diterima tercatat dengan pelakunya", async () => {
    const { data: reviews } = await service
      .from("pod_reviews")
      .select("id, keputusan, pods!inner(shipment_id)")
      .in("pods.shipment_id", [ids["cap"]!, ids["tolak"]!]);
    expect(reviews!.map((r) => r.keputusan).sort()).toEqual(["terima", "terima", "tolak"]);
    const { data: logReview } = await service
      .from("audit_logs")
      .select("entitas_id, actor_id, aksi")
      .eq("entitas", "pod_reviews")
      .in(
        "entitas_id",
        reviews!.map((r) => r.id),
      );
    expect(logReview).toHaveLength(3);
    expect(logReview!.every((l) => l.actor_id === csA.id && l.aksi === "insert")).toBe(true);

    const { data: exc } = await service
      .from("stamp_exceptions")
      .select("id")
      .eq("pod_id", pod["cap"]!.podId)
      .single();
    const { data: logExc } = await service
      .from("audit_logs")
      .select("aksi, actor_id")
      .eq("entitas", "stamp_exceptions")
      .eq("entitas_id", exc!.id)
      .order("id");
    expect(logExc).toEqual([
      { aksi: "insert", actor_id: supervisor.id },
      { aksi: "update", actor_id: admin.id },
    ]);

    const { data: asli } = await service
      .from("pod_originals")
      .select("id")
      .eq("shipment_id", ids["tolak"]!)
      .single();
    const { data: logAsli } = await service
      .from("audit_logs")
      .select("aksi, actor_id")
      .eq("entitas", "pod_originals")
      .eq("entitas_id", asli!.id);
    expect(logAsli).toEqual([{ aksi: "insert", actor_id: trucking.id }]);
  });
});
