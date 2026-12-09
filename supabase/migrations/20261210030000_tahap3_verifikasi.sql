-- Tahap 3: verifikasi POD oleh CS, pengecualian cap, kertas asli, ganti sopir, dan antrean.
-- Semua aturan verifikasi ditegakkan di sini (bukan hanya di layar): klien hanya memanggil
-- fungsi SECURITY DEFINER di bawah ini. Tabel yang berubah (pods, pod_reviews, stamp_exceptions,
-- pod_originals, shipments, pod_upload_links) sudah ber-trigger audit sejak Tahap 1.

-- ---------------------------------------------------------------- indeks dan batasan
create index if not exists pod_reviews_pod_idx on public.pod_reviews (pod_id, created_at);
create index if not exists stamp_exceptions_pod_idx on public.stamp_exceptions (pod_id, created_at);
-- Satu pengajuan yang masih menunggu keputusan per POD.
create unique index stamp_exceptions_one_open on public.stamp_exceptions (pod_id)
  where status = 'diajukan';

-- ---------------------------------------------------------------- ganti sopir mencabut tautan
-- Aturan bisnis 1 di satu tempat: setiap perubahan driver_id (impor, ganti_sopir, atau lainnya)
-- mencabut tautan aktif resi itu. Sesi sopir ikut berakhir lewat trigger
-- pod_upload_links_revoke_sessions (Tahap 2).
create function private.revoke_links_on_driver_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.pod_upload_links
  set status = 'dicabut', revoked_at = now(), revoked_by = auth.uid()
  where shipment_id = new.id and status = 'aktif';
  return null;
end;
$$;

create trigger shipments_driver_change_revoke_links
  after update of driver_id on public.shipments
  for each row when (old.driver_id is distinct from new.driver_id)
  execute function private.revoke_links_on_driver_change();

-- Sama dengan versi Tahap 1, tanpa blok pencabutan tautan (kini dikerjakan trigger di atas).
create or replace function private.apply_shipment_row(_r jsonb, _baris integer, _dry_run boolean,
                                                      _allow_update boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_resi text := btrim(coalesce(_r ->> 'no_resi', ''));
  v_ti text := nullif(btrim(coalesce(_r ->> 'no_ti', '')), '');
  v_job text := nullif(btrim(coalesce(_r ->> 'no_job', '')), '');
  v_customer text := btrim(coalesce(_r ->> 'customer', ''));
  v_alamat text := btrim(coalesce(_r ->> 'alamat', ''));
  v_koli_text text := btrim(coalesce(_r ->> 'jumlah_koli', ''));
  v_sopir text := nullif(btrim(coalesce(_r ->> 'nama_sopir', '')), '');
  v_hp_raw text := nullif(btrim(coalesce(_r ->> 'hp_sopir', '')), '');
  v_vendor_nama text := nullif(btrim(coalesce(_r ->> 'vendor', '')), '');
  v_email_cs text := nullif(btrim(coalesce(_r ->> 'email_cs', '')), '');
  v_arrival_text text := nullif(btrim(coalesce(_r ->> 'arrival_at', '')), '');
  v_koli integer;
  v_hp text;
  v_vendor_id uuid;
  v_cs_id uuid;
  v_arrival timestamptz;
  v_driver record;
  v_driver_id uuid;
  v_existing record;
  v_aksi text;
  fail text;
begin
  -- validasi kolom
  if v_resi = '' then
    fail := 'no_resi wajib diisi';
  elsif v_resi !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$' then
    fail := 'Format no_resi tidak valid (huruf, angka, . _ / -, maksimal 64 karakter)';
  elsif v_customer = '' then
    fail := 'customer wajib diisi';
  elsif v_alamat = '' then
    fail := 'alamat wajib diisi';
  elsif length(v_customer) > 200 or length(v_alamat) > 500 then
    fail := 'customer atau alamat terlalu panjang';
  elsif v_koli_text !~ '^[0-9]{1,6}$' then
    fail := 'jumlah_koli harus angka 1 sampai 100000';
  elsif v_koli_text::integer not between 1 and 100000 then
    fail := 'jumlah_koli harus angka 1 sampai 100000';
  elsif (v_sopir is null) <> (v_hp_raw is null) then
    fail := 'nama_sopir dan hp_sopir harus diisi bersamaan';
  elsif v_ti is not null and length(v_ti) > 64 or v_job is not null and length(v_job) > 64 then
    fail := 'no_ti atau no_job terlalu panjang';
  end if;
  if fail is not null then
    return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal', 'alasan', fail);
  end if;

  v_koli := v_koli_text::integer;

  if v_hp_raw is not null then
    v_hp := private.normalize_hp(v_hp_raw);
    if v_hp is null or v_hp !~ '^\+628[0-9]{7,12}$' then
      return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                                'alasan', 'hp_sopir bukan nomor HP Indonesia yang valid');
    end if;
  end if;

  if v_vendor_nama is not null then
    select id into v_vendor_id from public.vendors
    where lower(btrim(nama)) = lower(v_vendor_nama) and aktif;
    if v_vendor_id is null then
      return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                                'alasan', format('Vendor "%s" tidak ditemukan', v_vendor_nama));
    end if;
  end if;

  if v_email_cs is not null then
    select p.id into v_cs_id
    from public.profiles p
    join public.user_roles ur on ur.user_id = p.id and ur.role = 'cs'
    where lower(p.email) = lower(v_email_cs);
    if v_cs_id is null then
      return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                                'alasan', format('CS dengan email %s tidak ditemukan', v_email_cs));
    end if;
  end if;

  begin
    v_arrival := private.parse_arrival(v_arrival_text);
  exception when others then
    return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                              'alasan', 'Format arrival_at tidak valid (contoh: 2026-12-10 14:30)');
  end;
  if v_arrival > now() + interval '5 minutes' then
    return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                              'alasan', 'arrival_at tidak boleh di masa depan');
  end if;

  if v_hp is not null then
    select id, vendor_id into v_driver from public.drivers where hp = v_hp;
    if found and v_driver.vendor_id is distinct from v_vendor_id then
      return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                                'alasan', 'Nomor HP sopir sudah terdaftar untuk vendor lain');
    end if;
  end if;

  select id, driver_id into v_existing from public.shipments where no_resi = v_resi for update;
  if found and not _allow_update then
    return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                              'alasan', 'No resi sudah ada');
  end if;
  v_aksi := case when found then 'perbarui' else 'baru' end;

  if _dry_run then
    return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', v_aksi);
  end if;

  if v_hp is not null then
    insert into public.drivers (nama, hp, vendor_id) values (v_sopir, v_hp, v_vendor_id)
    on conflict (hp) do update set nama = excluded.nama
    returning id into v_driver_id;
  end if;

  if v_aksi = 'baru' then
    insert into public.shipments (no_resi, no_ti, no_job, customer, alamat, jumlah_koli,
                                  driver_id, vendor_id, cs_id, arrival_at, is_sample)
    values (v_resi, v_ti, v_job, v_customer, v_alamat, v_koli,
            v_driver_id, v_vendor_id, v_cs_id, v_arrival, v_resi like 'RS-CONTOH-%');
  else
    -- Kolom sopir/vendor, email_cs, dan arrival_at yang kosong tidak mengubah data lama.
    -- Ganti sopir mencabut tautan lama lewat trigger shipments_driver_change_revoke_links.
    update public.shipments set
      no_ti = v_ti,
      no_job = v_job,
      customer = v_customer,
      alamat = v_alamat,
      jumlah_koli = v_koli,
      driver_id = coalesce(v_driver_id, driver_id),
      vendor_id = case when v_driver_id is not null then v_vendor_id else vendor_id end,
      cs_id = coalesce(v_cs_id, cs_id),
      arrival_at = coalesce(v_arrival, arrival_at)
    where id = v_existing.id;
  end if;

  return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', v_aksi);
exception when others then
  return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                            'alasan', 'Baris tidak dapat disimpan: ' || sqlerrm);
end;
$$;

-- ---------------------------------------------------------------- helper
-- Setting boolean dibaca dengan hak pemilik, agar view untuk vendor tetap memakai nilai sebenarnya.
create function private.billing_requires_original() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::boolean from public.settings
                   where key = 'billing_requires_original'), true);
$$;

-- Memeriksa hak memproses POD (cs pemilik resi, supervisor_cs, admin), mengunci baris resi
-- (keputusan bersamaan diproses satu per satu), lalu memastikan POD adalah versi terbaru dan
-- masih MENUNGGU_VERIFIKASI. Mengembalikan baris POD terkini setelah kunci.
create function private.pod_untuk_verifikasi(_pod_id uuid) returns public.pods
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid;
  p public.pods;
begin
  if not private.has_any_role(array['admin', 'supervisor_cs', 'cs']::public.app_role[]) then
    raise exception 'Anda tidak berhak memproses POD resi ini' using errcode = '42501';
  end if;
  select shipment_id into v_sid from public.pods where id = _pod_id;
  if v_sid is null then
    raise exception 'POD tidak ditemukan' using errcode = 'P0002';
  end if;
  if not (private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[])
          or (private.has_role('cs')
              and exists (select 1 from public.shipments s
                          where s.id = v_sid and s.cs_id = auth.uid()))) then
    raise exception 'Anda tidak berhak memproses POD resi ini' using errcode = '42501';
  end if;

  perform 1 from public.shipments where id = v_sid for update;
  select * into p from public.pods where id = _pod_id;
  if p.versi <> (select max(versi) from public.pods where shipment_id = v_sid) then
    raise exception 'Hanya versi POD terbaru yang bisa diproses' using errcode = '22023';
  end if;
  if p.status <> 'MENUNGGU_VERIFIKASI' then
    raise exception 'POD ini tidak sedang menunggu verifikasi' using errcode = '22023';
  end if;
  return p;
end;
$$;

-- ---------------------------------------------------------------- terima POD
-- _checklist harus objek dengan tepat lima kunci boolean: resi_cocok (a), ttd_nama (b), cap (c),
-- koli_catatan (d), halaman_terbaca (e). Semua true, kecuali cap boleh false bila POD punya
-- pengecualian cap berstatus disetujui. POD dengan cap_tidak_tersedia selalu butuh pengecualian
-- disetujui. Mengembalikan id pod_reviews.
create function public.terima_pod(_pod_id uuid, _checklist jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p public.pods;
  v_exc uuid;
  v_review uuid;
begin
  p := private.pod_untuk_verifikasi(_pod_id);

  if jsonb_typeof(_checklist) is distinct from 'object'
     or (select count(*) from jsonb_object_keys(_checklist)) <> 5
     or exists (select 1
                from unnest(array['resi_cocok', 'ttd_nama', 'cap', 'koli_catatan',
                                  'halaman_terbaca']) k
                where jsonb_typeof(_checklist -> k) is distinct from 'boolean') then
    raise exception 'Checklist harus berisi resi_cocok, ttd_nama, cap, koli_catatan, dan halaman_terbaca bernilai benar/salah'
      using errcode = '22023';
  end if;

  if not ((_checklist ->> 'resi_cocok')::boolean and (_checklist ->> 'ttd_nama')::boolean
          and (_checklist ->> 'koli_catatan')::boolean
          and (_checklist ->> 'halaman_terbaca')::boolean) then
    raise exception 'Semua poin checklist wajib dicentang sebelum POD diterima' using errcode = '22023';
  end if;

  if not (_checklist ->> 'cap')::boolean or p.cap_tidak_tersedia then
    select e.id into v_exc from public.stamp_exceptions e
    where e.pod_id = p.id and e.status = 'disetujui'
    order by e.diputuskan_at desc limit 1;
    if v_exc is null then
      raise exception 'POD tanpa cap hanya bisa diterima dengan pengecualian cap yang sudah disetujui supervisor_cs'
        using errcode = '22023';
    end if;
  end if;

  insert into public.pod_reviews (pod_id, reviewer_id, keputusan, checklist, exception_id)
  values (p.id, auth.uid(), 'terima', _checklist, v_exc)
  returning id into v_review;
  update public.pods set status = 'DITERIMA' where id = p.id;
  update public.shipments set photo_status = 'DITERIMA' where id = p.shipment_id;
  -- Aturan bisnis 1: tautan berlaku sampai POD diterima. Sesi sopir ikut berakhir (trigger Tahap 2).
  update public.pod_upload_links set status = 'selesai'
  where shipment_id = p.shipment_id and status = 'aktif';
  return v_review;
end;
$$;

-- ---------------------------------------------------------------- tolak POD
-- Tautan tetap aktif agar sopir bisa unggah ulang (sopir_kirim menerima status DITOLAK).
-- Pesan "unggah ulang" ke sopir dibuat Tahap 4 dari baris pod_reviews. Mengembalikan id review.
create function public.tolak_pod(_pod_id uuid, _alasan public.reject_reason, _catatan text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p public.pods;
  v_catatan text := nullif(btrim(coalesce(_catatan, '')), '');
  v_review uuid;
begin
  p := private.pod_untuk_verifikasi(_pod_id);
  if _alasan is null then
    raise exception 'Pilih alasan penolakan' using errcode = '22023';
  end if;
  if _alasan = 'lainnya' and v_catatan is null then
    raise exception 'Alasan "lainnya" wajib disertai catatan' using errcode = '22023';
  end if;
  if length(v_catatan) > 1000 then
    raise exception 'Catatan maksimal 1000 karakter' using errcode = '22023';
  end if;

  insert into public.pod_reviews (pod_id, reviewer_id, keputusan, alasan_tolak, catatan)
  values (p.id, auth.uid(), 'tolak', _alasan, v_catatan)
  returning id into v_review;
  update public.pods set status = 'DITOLAK' where id = p.id;
  update public.shipments set photo_status = 'DITOLAK' where id = p.shipment_id;
  return v_review;
end;
$$;

-- ---------------------------------------------------------------- pengecualian cap
-- _bukti_path: objek di bucket pod-photos di bawah <shipment_id>/pengecualian/ yang sudah diunggah
-- (Edge Function pod-staf). Mengembalikan id stamp_exceptions.
create function public.ajukan_pengecualian_cap(_pod_id uuid, _alasan text, _bukti_path text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p public.pods;
  v_alasan text := btrim(coalesce(_alasan, ''));
  v_bukti text := btrim(coalesce(_bukti_path, ''));
  v_id uuid;
begin
  p := private.pod_untuk_verifikasi(_pod_id);
  if length(v_alasan) not between 1 and 1000 then
    raise exception 'Alasan pengecualian wajib diisi (maksimal 1000 karakter)' using errcode = '22023';
  end if;
  if v_bukti !~ ('^' || p.shipment_id::text || '/pengecualian/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
     or position('..' in v_bukti) > 0
     or not exists (select 1 from storage.objects o
                    where o.bucket_id = 'pod-photos' and o.name = v_bukti) then
    raise exception 'Bukti pengganti cap wajib diunggah untuk resi ini' using errcode = '22023';
  end if;
  if exists (select 1 from public.stamp_exceptions e
             where e.pod_id = p.id and e.status in ('diajukan', 'disetujui')) then
    raise exception 'POD ini sudah punya pengajuan pengecualian cap yang menunggu atau disetujui'
      using errcode = '22023';
  end if;

  insert into public.stamp_exceptions (pod_id, diajukan_oleh, alasan, bukti_path)
  values (p.id, auth.uid(), v_alasan, v_bukti)
  returning id into v_id;
  return v_id;
end;
$$;

-- Diputuskan supervisor_cs (atau admin). Pengaju tidak boleh memutuskan pengajuannya sendiri,
-- juga bila pengaju punya peran supervisor_cs. Hanya pengajuan diajukan untuk POD yang masih
-- menunggu verifikasi.
create function public.putuskan_pengecualian_cap(_exception_id uuid, _setuju boolean, _catatan text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  e public.stamp_exceptions;
  v_sid uuid;
  v_catatan text := nullif(btrim(coalesce(_catatan, '')), '');
begin
  if not private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[]) then
    raise exception 'Hanya supervisor_cs atau admin yang boleh memutuskan pengecualian cap'
      using errcode = '42501';
  end if;
  if _setuju is null then
    raise exception 'Pilih setujui atau tolak' using errcode = '22023';
  end if;
  if length(v_catatan) > 1000 then
    raise exception 'Catatan maksimal 1000 karakter' using errcode = '22023';
  end if;
  select p.shipment_id into v_sid
  from public.stamp_exceptions x join public.pods p on p.id = x.pod_id
  where x.id = _exception_id;
  if v_sid is null then
    raise exception 'Pengajuan pengecualian tidak ditemukan' using errcode = 'P0002';
  end if;

  perform 1 from public.shipments where id = v_sid for update;
  select * into e from public.stamp_exceptions where id = _exception_id for update;
  if e.diajukan_oleh = auth.uid() then
    raise exception 'Pengaju tidak boleh memutuskan pengajuan pengecualian cap miliknya sendiri'
      using errcode = '42501';
  end if;
  if e.status <> 'diajukan' then
    raise exception 'Pengajuan ini sudah diputuskan' using errcode = '22023';
  end if;
  if not exists (select 1 from public.pods p
                 where p.id = e.pod_id and p.status = 'MENUNGGU_VERIFIKASI') then
    raise exception 'POD ini tidak sedang menunggu verifikasi' using errcode = '22023';
  end if;

  update public.stamp_exceptions set
    status = case when _setuju then 'disetujui' else 'ditolak' end::public.exception_status,
    diputuskan_oleh = auth.uid(),
    diputuskan_at = now(),
    catatan_keputusan = v_catatan
  where id = e.id;
end;
$$;

-- ---------------------------------------------------------------- kertas asli
-- Oleh cs pemilik resi, admin_trucking, atau admin. Sekali per resi. Mengembalikan id pod_originals.
create function public.tandai_asli_diterima(_shipment_id uuid, _diterima_at timestamptz,
                                            _penerima text, _cocok_dengan_foto boolean)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  v_penerima text := btrim(coalesce(_penerima, ''));
  v_id uuid;
begin
  if not private.has_any_role(array['admin', 'admin_trucking', 'cs']::public.app_role[]) then
    raise exception 'Anda tidak berhak mencatat kertas asli resi ini' using errcode = '42501';
  end if;
  select * into s from public.shipments where id = _shipment_id for update;
  if not found then
    raise exception 'Resi tidak ditemukan' using errcode = 'P0002';
  end if;
  if not (private.has_any_role(array['admin', 'admin_trucking']::public.app_role[])
          or (private.has_role('cs') and s.cs_id = auth.uid())) then
    raise exception 'Anda tidak berhak mencatat kertas asli resi ini' using errcode = '42501';
  end if;

  if s.original_status = 'DITERIMA_KANTOR'
     or exists (select 1 from public.pod_originals o where o.shipment_id = s.id) then
    raise exception 'Kertas asli resi ini sudah dicatat diterima' using errcode = '22023';
  end if;
  if s.arrival_at is null then
    raise exception 'Resi belum ditandai tiba' using errcode = '22023';
  end if;
  if _cocok_dengan_foto is distinct from true then
    raise exception 'Kertas asli harus dicek cocok dengan foto POD' using errcode = '22023';
  end if;
  if _diterima_at is null then
    raise exception 'Isi tanggal kertas asli diterima' using errcode = '22023';
  end if;
  -- Toleransi 5 menit untuk selisih jam perangkat, sama seperti mark_arrived.
  if _diterima_at > now() + interval '5 minutes' then
    raise exception 'Tanggal diterima tidak boleh di masa depan' using errcode = '22023';
  end if;
  if _diterima_at < s.arrival_at then
    raise exception 'Tanggal diterima tidak boleh sebelum waktu tiba' using errcode = '22023';
  end if;
  if length(v_penerima) not between 1 and 120 then
    raise exception 'Isi nama penerima kertas asli (maksimal 120 karakter)' using errcode = '22023';
  end if;

  insert into public.pod_originals (shipment_id, diterima_at, penerima, cocok_dengan_foto, dicatat_oleh)
  values (s.id, _diterima_at, v_penerima, true, auth.uid())
  returning id into v_id;
  update public.shipments set original_status = 'DITERIMA_KANTOR' where id = s.id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- ganti sopir
-- Oleh admin, admin_trucking, cs pemilik resi, atau vendor_koordinator untuk resi vendornya dengan
-- sopir dari vendornya sendiri. vendor_id resi mengikuti sopir. Tautan aktif dicabut oleh trigger
-- shipments_driver_change_revoke_links.
create function public.ganti_sopir(_shipment_id uuid, _driver_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  d public.drivers;
  v_vendor uuid := private.my_vendor_id();
begin
  if not private.has_any_role(array['admin', 'admin_trucking', 'cs', 'vendor_koordinator']::public.app_role[]) then
    raise exception 'Anda tidak berhak mengganti sopir resi ini' using errcode = '42501';
  end if;
  select * into s from public.shipments where id = _shipment_id for update;
  if not found then
    raise exception 'Resi tidak ditemukan' using errcode = 'P0002';
  end if;
  select * into d from public.drivers where id = _driver_id;

  if not (private.has_any_role(array['admin', 'admin_trucking']::public.app_role[])
          or (private.has_role('cs') and s.cs_id = auth.uid())) then
    -- Jalur vendor_koordinator: resi milik vendornya dan sopir dari vendornya sendiri.
    if v_vendor is null or s.vendor_id is distinct from v_vendor then
      raise exception 'Anda tidak berhak mengganti sopir resi ini' using errcode = '42501';
    end if;
    if d.id is null or d.vendor_id is distinct from v_vendor then
      raise exception 'Sopir pengganti harus sopir dari vendor Anda' using errcode = '42501';
    end if;
  end if;

  if d.id is null then
    raise exception 'Sopir tidak ditemukan' using errcode = 'P0002';
  end if;
  if not d.aktif then
    raise exception 'Sopir tidak aktif' using errcode = '22023';
  end if;
  if s.photo_status = 'DITERIMA' then
    raise exception 'POD resi ini sudah diterima; sopir tidak bisa diganti' using errcode = '22023';
  end if;
  if s.driver_id = d.id then
    raise exception 'Sopir pengganti sama dengan sopir saat ini' using errcode = '22023';
  end if;

  update public.shipments set driver_id = d.id, vendor_id = d.vendor_id where id = s.id;
end;
$$;

-- ---------------------------------------------------------------- antrean
-- Satu baris per resi yang terlihat oleh pemanggil (security_invoker: RLS shipments, pods,
-- stamp_exceptions, pod_reviews, drivers, vendors, dan profiles berlaku). vendor_koordinator tidak
-- lolos RLS pods/stamp_exceptions/pod_reviews, jadi kolom pod_*, pengecualian_*, dan
-- pod_diterima_at selalu null untuknya.
--
-- Aturan urgensi (skor_urgensi, makin besar makin mendesak; ambil yang pertama cocok):
--   500 foto BELUM_DIUNGGAH dan sudah lewat 24 jam sejak arrival (eskalasi)
--   400 foto MENUNGGU_VERIFIKASI (pekerjaan CS)
--   300 kertas asli BELUM_DITERIMA dan sudah lewat batas 3 hari kerja
--   200 foto DITOLAK, menunggu unggah ulang sopir
--   100 foto BELUM_DIUNGGAH, sudah arrival, belum 24 jam
--    50 foto DITERIMA, kertas asli belum diterima (masih dalam batas)
--     0 lainnya (belum arrival, atau selesai)
-- Urutan antrean: skor_urgensi desc, arrival_at asc nulls last, no_resi asc.
create view public.antrean_pod with (security_invoker = true) as
select
  s.id,
  s.no_resi,
  s.no_job,
  s.no_ti,
  s.customer,
  s.alamat,
  s.jumlah_koli,
  s.cs_id,
  cs.nama as cs_nama,
  s.vendor_id,
  vd.nama as vendor_nama,
  s.driver_id,
  d.nama as sopir_nama,
  (d.vendor_id is not null) as sopir_vendor,
  s.arrival_at,
  s.photo_status,
  s.original_status,
  round((extract(epoch from (now() - s.arrival_at)) / 3600)::numeric, 1) as jam_sejak_arrival,
  (s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at <= now() - interval '24 hours')
    is true as belum_unggah_lewat_24j,
  x.original_deadline,
  (s.original_status = 'BELUM_DITERIMA' and now() > x.original_deadline)
    is true as asli_lewat_batas,
  (s.photo_status = 'DITERIMA'
   and (not private.billing_requires_original() or s.original_status = 'DITERIMA_KANTOR'))
    as siap_tagih,
  exists (select 1 from public.pod_upload_links l
          where l.shipment_id = s.id and l.status = 'aktif') as tautan_aktif,
  p.id as pod_id,
  p.versi as pod_versi,
  p.uploaded_at as pod_uploaded_at,
  p.cap_tidak_tersedia as pod_cap_tidak_tersedia,
  e.id as pengecualian_id,
  e.status as pengecualian_status,
  r.created_at as pod_diterima_at,
  case when s.photo_status <> 'DITERIMA' then false
       else (r.created_at at time zone 'Asia/Jakarta')::date
            = (now() at time zone 'Asia/Jakarta')::date
  end as diterima_hari_ini,
  case
    when s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at <= now() - interval '24 hours' then 500
    when s.photo_status = 'MENUNGGU_VERIFIKASI' then 400
    when s.original_status = 'BELUM_DITERIMA' and now() > x.original_deadline then 300
    when s.photo_status = 'DITOLAK' then 200
    when s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at is not null then 100
    when s.photo_status = 'DITERIMA' and s.original_status = 'BELUM_DITERIMA' then 50
    else 0
  end as skor_urgensi
from public.shipments s
left join public.profiles cs on cs.id = s.cs_id
left join public.vendors vd on vd.id = s.vendor_id
left join public.drivers d on d.id = s.driver_id
cross join lateral (select private.original_deadline(s.arrival_at) as original_deadline) x
left join lateral (
  select pp.id, pp.versi, pp.uploaded_at, pp.cap_tidak_tersedia
  from public.pods pp where pp.shipment_id = s.id
  order by pp.versi desc limit 1
) p on true
left join lateral (
  select se.id, se.status from public.stamp_exceptions se
  where se.pod_id = p.id
  order by se.created_at desc limit 1
) e on true
left join lateral (
  select pr.created_at from public.pod_reviews pr
  where pr.pod_id = p.id and pr.keputusan = 'terima'
  order by pr.created_at desc limit 1
) r on true;

revoke all on public.antrean_pod from public, anon, authenticated;
grant select on public.antrean_pod to authenticated;

-- ---------------------------------------------------------------- hak eksekusi
revoke execute on function private.revoke_links_on_driver_change(),
  private.pod_untuk_verifikasi(uuid)
  from public, anon, authenticated;
-- Dipakai view antrean_pod (security_invoker), jadi pemanggil butuh hak eksekusi. Keduanya hanya
-- membaca setting dan hari libur.
revoke execute on function private.billing_requires_original() from public, anon;
grant execute on function private.billing_requires_original(), private.original_deadline(timestamptz)
  to authenticated;

revoke execute on function public.terima_pod(uuid, jsonb),
  public.tolak_pod(uuid, public.reject_reason, text),
  public.ajukan_pengecualian_cap(uuid, text, text),
  public.putuskan_pengecualian_cap(uuid, boolean, text),
  public.tandai_asli_diterima(uuid, timestamptz, text, boolean),
  public.ganti_sopir(uuid, uuid)
  from public, anon;
grant execute on function public.terima_pod(uuid, jsonb),
  public.tolak_pod(uuid, public.reject_reason, text),
  public.ajukan_pengecualian_cap(uuid, text, text),
  public.putuskan_pengecualian_cap(uuid, boolean, text),
  public.tandai_asli_diterima(uuid, timestamptz, text, boolean),
  public.ganti_sopir(uuid, uuid)
  to authenticated;
