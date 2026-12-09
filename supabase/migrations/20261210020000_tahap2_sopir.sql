-- Tahap 2: halaman HP sopir (/p/:token).
-- Sopir tidak punya akun. Edge Function `sopir` memakai service role dan hanya memanggil fungsi
-- di bawah ini; tidak ada grant untuk anon maupun authenticated pada fungsi sopir_*.

-- ---------------------------------------------------------------- kolom tambahan
-- Peringatan kualitas foto yang sudah dikonfirmasi sopir (buram, gelap), untuk dibaca CS.
alter table public.pod_files
  add column peringatan text[] not null default '{}'
  check (peringatan <@ array['buram', 'gelap']::text[]);

-- ---------------------------------------------------------------- audit: catat tautan pelaku
-- Aksi sopir tidak punya auth.uid(); fungsi sopir_* mengisi app.actor_link_id untuk transaksi itu.
create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.audit_logs (actor_id, actor_link_id, aksi, entitas, entitas_id, data)
  values (
    auth.uid(),
    nullif(current_setting('app.actor_link_id', true), '')::uuid,
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'tanggal'),
    case tg_op
      when 'INSERT' then jsonb_build_object('baru', to_jsonb(new))
      when 'UPDATE' then jsonb_build_object('lama', to_jsonb(old), 'baru', to_jsonb(new))
      else jsonb_build_object('lama', to_jsonb(old))
    end
  );
  return null;
end;
$$;

-- ---------------------------------------------------------------- storage
-- Bucket privat. Tidak ada policy storage untuk anon/authenticated di tahap ini; Edge Function
-- menulis dengan service role. Akses baca staf (signed URL) dibuat di Tahap 3.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pod-photos', 'pod-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- hari kerja (A8)
-- Hari kerja ke-n setelah tanggal _d, melewati Sabtu, Minggu, dan tanggal di public.holidays.
create function private.add_workdays(_d date, _n integer) returns date
language plpgsql stable security definer set search_path = '' as $$
declare
  v_d date := _d;
  v_sisa integer := _n;
begin
  if _n < 1 then
    raise exception 'jumlah hari kerja harus >= 1';
  end if;
  while v_sisa > 0 loop
    v_d := v_d + 1;
    if extract(isodow from v_d) < 6
       and not exists (select 1 from public.holidays h where h.tanggal = v_d) then
      v_sisa := v_sisa - 1;
    end if;
  end loop;
  return v_d;
end;
$$;

-- Batas kertas asli: akhir hari kerja ke-3 setelah tanggal arrival (WIB), 23:59:59.
create function private.original_deadline(_arrival timestamptz) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select case when _arrival is null then null else
    ((private.add_workdays((_arrival at time zone 'Asia/Jakarta')::date,
       coalesce((select (value #>> '{}')::int from public.settings where key = 'original_task_workdays'), 3))
      + time '23:59:59') at time zone 'Asia/Jakarta')
  end;
$$;

-- ---------------------------------------------------------------- pembatas laju (A11)
create function public.hit_rate_limit(_kunci text, _detik integer, _maks integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_jendela timestamptz := to_timestamp(floor(extract(epoch from now()) / _detik) * _detik);
  v_jumlah integer;
begin
  insert into public.rate_limits (kunci, jendela, jumlah)
  values (_kunci, v_jendela, 1)
  on conflict (kunci, jendela) do update set jumlah = public.rate_limits.jumlah + 1
  returning jumlah into v_jumlah;
  -- Bersihkan jendela lama sesekali agar tabel tidak tumbuh tanpa batas.
  if random() < 0.02 then
    delete from public.rate_limits where jendela < now() - interval '1 day';
  end if;
  return v_jumlah <= _maks;
end;
$$;

-- ---------------------------------------------------------------- validasi tautan
-- Mengembalikan baris tautan + resi bila tautan masih berlaku, atau null untuk alasan apa pun.
-- Pemanggil tidak boleh membedakan alasan agar tidak membocorkan keberadaan resi.
create function private.valid_link(_link_id uuid, _versi integer)
returns table (link_id uuid, shipment_id uuid, driver_id uuid, hp text, is_sample boolean, no_resi text)
language sql stable security definer set search_path = '' as $$
  select l.id, s.id, d.id, d.hp, s.is_sample, s.no_resi
  from public.pod_upload_links l
  join public.shipments s on s.id = l.shipment_id
  join public.drivers d on d.id = l.driver_id
  where l.id = _link_id
    and l.versi = _versi
    and l.status = 'aktif'
    and s.driver_id = l.driver_id
    and s.photo_status <> 'DITERIMA'
    and (l.expires_at is null or l.expires_at > now())
    and (s.arrival_at is null or s.arrival_at + make_interval(days =>
          coalesce((select (value #>> '{}')::int from public.settings where key = 'link_valid_days'), 7))
        > now());
$$;

-- Sesi sopir: berlaku bila belum habis/dicabut dan tautannya masih berlaku.
create function private.valid_session(_token_hash text)
returns table (session_id uuid, link_id uuid, shipment_id uuid)
language sql stable security definer set search_path = '' as $$
  select ds.id, ds.link_id, ds.shipment_id
  from public.driver_sessions ds
  join public.pod_upload_links l on l.id = ds.link_id
  where ds.token_hash = _token_hash
    and ds.revoked_at is null
    and ds.expires_at > now()
    and exists (select 1 from private.valid_link(l.id, l.versi));
$$;

-- ---------------------------------------------------------------- fungsi untuk Edge Function sopir
create function public.sopir_buka(_link_id uuid, _versi integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('hp', v.hp, 'is_sample', v.is_sample)
  from private.valid_link(_link_id, _versi) v;
$$;

-- Membuat tantangan OTP baru. Kode di-hash oleh Edge Function (HMAC dengan rahasia server).
-- Batas: 3 kirim per jam per tautan. Tantangan lama yang belum dipakai ikut dinonaktifkan.
create function public.sopir_otp_buat(_link_id uuid, _versi integer, _code_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_id uuid;
begin
  select * into v from private.valid_link(_link_id, _versi);
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'tautan_tidak_berlaku');
  end if;
  -- Kunci baris tautan agar hitungan kirim per jam tidak bisa dilewati lewat permintaan paralel.
  perform 1 from public.pod_upload_links where id = _link_id for update;
  if (select count(*) from public.otp_challenges
      where link_id = _link_id and created_at > now() - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'kode', 'batas_kirim');
  end if;
  update public.otp_challenges set consumed_at = now()
  where link_id = _link_id and consumed_at is null;
  insert into public.otp_challenges (link_id, code_hash, expires_at)
  values (_link_id, _code_hash, now() + interval '5 minutes')
  returning id into v_id;
  return jsonb_build_object('ok', true, 'challenge_id', v_id, 'hp', v.hp,
                            'is_sample', v.is_sample, 'shipment_id', v.shipment_id,
                            'no_resi', v.no_resi);
end;
$$;

-- Memeriksa kode OTP: maksimal 5 percobaan per kode, berlaku 5 menit.
-- Bila benar, membuat sesi sopir 24 jam untuk satu resi (_session_hash = hash token sesi).
create function public.sopir_otp_cek(_link_id uuid, _versi integer, _code_hash text,
                                     _session_hash text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  c public.otp_challenges;
  v_exp timestamptz := now() + interval '24 hours';
begin
  select * into v from private.valid_link(_link_id, _versi);
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'tautan_tidak_berlaku');
  end if;
  select * into c from public.otp_challenges
  where link_id = _link_id and consumed_at is null
  order by created_at desc limit 1
  for update;
  if not found or c.expires_at <= now() then
    return jsonb_build_object('ok', false, 'kode', 'kode_kedaluwarsa');
  end if;
  if c.attempts >= 5 then
    return jsonb_build_object('ok', false, 'kode', 'terlalu_banyak');
  end if;
  update public.otp_challenges set attempts = attempts + 1 where id = c.id;
  if c.code_hash <> _code_hash then
    if c.attempts + 1 >= 5 then
      update public.otp_challenges set consumed_at = now() where id = c.id;
      return jsonb_build_object('ok', false, 'kode', 'terlalu_banyak');
    end if;
    return jsonb_build_object('ok', false, 'kode', 'kode_salah', 'sisa', 5 - (c.attempts + 1));
  end if;
  update public.otp_challenges set consumed_at = now() where id = c.id;
  insert into public.driver_sessions (link_id, shipment_id, token_hash, expires_at)
  values (_link_id, v.shipment_id, _session_hash, v_exp);
  return jsonb_build_object('ok', true, 'expires_at', v_exp);
end;
$$;

-- Data yang boleh dilihat sopir: hanya nomor resi, nama dan alamat penerima, koli, vendor, status.
create function public.sopir_status(_session_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'no_resi', s.no_resi,
    'penerima', s.customer,
    'alamat', s.alamat,
    'jumlah_koli', s.jumlah_koli,
    'vendor', vd.nama,
    'arrival_at', s.arrival_at,
    'photo_status', s.photo_status,
    'original_status', s.original_status,
    'original_deadline', private.original_deadline(s.arrival_at),
    'original_diterima_at', po.diterima_at,
    'boleh_unggah', s.photo_status in ('BELUM_DIUNGGAH', 'DITOLAK'),
    'kiriman_terakhir', (
      select jsonb_build_object(
        'versi', p.versi, 'uploaded_at', p.uploaded_at, 'status', p.status,
        'halaman', (select count(*) from public.pod_files f where f.pod_id = p.id),
        'alasan_tolak', r.alasan_tolak, 'catatan_tolak', r.catatan,
        'diterima_at', case when p.status = 'DITERIMA' then r.created_at end)
      from public.pods p
      left join lateral (
        select pr.alasan_tolak, pr.catatan, pr.created_at from public.pod_reviews pr
        where pr.pod_id = p.id order by pr.created_at desc limit 1
      ) r on true
      where p.shipment_id = s.id
      order by p.versi desc limit 1)
  )
  from private.valid_session(_session_hash) vs
  join public.shipments s on s.id = vs.shipment_id
  left join public.vendors vd on vd.id = s.vendor_id
  left join public.pod_originals po on po.shipment_id = s.id;
$$;

-- Untuk unggah halaman: memastikan sesi berlaku dan resi masih menerima kiriman.
create function public.sopir_sesi(_session_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('shipment_id', s.id, 'link_id', vs.link_id,
                            'boleh_unggah', s.photo_status in ('BELUM_DIUNGGAH', 'DITOLAK'))
  from private.valid_session(_session_hash) vs
  join public.shipments s on s.id = vs.shipment_id;
$$;

-- Menyimpan satu kiriman POD. Idempoten per _client_submission_id: kiriman ulang dengan ID sama
-- mengembalikan kiriman yang sudah ada, tidak membuat yang baru.
-- _halaman: [{"halaman":1,"path":"<shipment>/<kiriman>/1.jpg","ukuran":123,"sumber":"kamera",
--             "peringatan":["buram"]}, ...] dan sudah dicek keberadaannya di storage oleh pemanggil.
create function public.sopir_kirim(
  _session_hash text,
  _client_submission_id uuid,
  _nama_penerima text,
  _catatan text,
  _cap_tidak_tersedia boolean,
  _alasan_tanpa_cap text,
  _lokasi jsonb,
  _halaman jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  vs record;
  s public.shipments;
  p public.pods;
  v_n integer := jsonb_array_length(coalesce(_halaman, '[]'::jsonb));
  v_versi integer;
  v_sumber public.upload_source;
  h jsonb;
  i integer := 0;
begin
  select * into vs from private.valid_session(_session_hash);
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'sesi_habis');
  end if;

  -- Kunci resi: kiriman paralel diproses satu per satu.
  select * into s from public.shipments where id = vs.shipment_id for update;

  select * into p from public.pods where client_submission_id = _client_submission_id;
  if found then
    if p.shipment_id <> s.id then
      return jsonb_build_object('ok', false, 'kode', 'kiriman_tidak_valid');
    end if;
    return jsonb_build_object('ok', true, 'pod_id', p.id, 'versi', p.versi,
                              'uploaded_at', p.uploaded_at, 'ulang', true);
  end if;

  if s.photo_status not in ('BELUM_DIUNGGAH', 'DITOLAK') then
    return jsonb_build_object('ok', false, 'kode', 'sudah_terkirim');
  end if;
  if v_n < 1 or v_n > 10 then
    return jsonb_build_object('ok', false, 'kode', 'jumlah_halaman');
  end if;
  if length(btrim(coalesce(_nama_penerima, ''))) not between 1 and 120 then
    return jsonb_build_object('ok', false, 'kode', 'nama_penerima');
  end if;
  if _cap_tidak_tersedia and length(btrim(coalesce(_alasan_tanpa_cap, ''))) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'kode', 'alasan_tanpa_cap');
  end if;

  -- Halaman harus 1..n berurutan dan path harus milik resi dan kiriman ini.
  for h in select * from jsonb_array_elements(_halaman) loop
    i := i + 1;
    if (h ->> 'halaman')::int <> i
       or h ->> 'path' <> format('%s/%s/%s.jpg', s.id, _client_submission_id, i)
       or (h ->> 'sumber') not in ('kamera', 'galeri') then
      return jsonb_build_object('ok', false, 'kode', 'halaman_tidak_valid');
    end if;
  end loop;

  v_sumber := case when exists (select 1 from jsonb_array_elements(_halaman) e
                                where e ->> 'sumber' = 'galeri')
                   then 'galeri' else 'kamera' end;
  select coalesce(max(versi), 0) + 1 into v_versi from public.pods where shipment_id = s.id;

  perform set_config('app.actor_link_id', vs.link_id::text, true);

  insert into public.pods (shipment_id, link_id, versi, client_submission_id, nama_penerima, catatan,
                           cap_tidak_tersedia, alasan_tanpa_cap, sumber, lokasi)
  values (s.id, vs.link_id, v_versi, _client_submission_id, btrim(_nama_penerima),
          nullif(btrim(coalesce(_catatan, '')), ''), coalesce(_cap_tidak_tersedia, false),
          case when _cap_tidak_tersedia then btrim(_alasan_tanpa_cap) end, v_sumber, _lokasi)
  returning * into p;

  insert into public.pod_files (pod_id, halaman, storage_path, ukuran, mime, sumber, peringatan)
  select p.id, (e ->> 'halaman')::int, e ->> 'path', (e ->> 'ukuran')::int, 'image/jpeg',
         (e ->> 'sumber')::public.upload_source,
         coalesce(array(select jsonb_array_elements_text(coalesce(e -> 'peringatan', '[]'::jsonb))),
                  '{}')
  from jsonb_array_elements(_halaman) e;

  update public.shipments set photo_status = 'MENUNGGU_VERIFIKASI' where id = s.id;

  return jsonb_build_object('ok', true, 'pod_id', p.id, 'versi', p.versi,
                            'uploaded_at', p.uploaded_at, 'ulang', false);
end;
$$;

-- ---------------------------------------------------------------- tautan oleh staf
-- Terbitkan tautan untuk resi. Bila sudah ada tautan aktif: kembalikan yang ada, atau naikkan versi
-- bila _ulang = true (token lama tidak berlaku, sesi lama dicabut).
create function public.terbitkan_tautan_sopir(_shipment_id uuid, _ulang boolean default false)
returns table (link_id uuid, versi integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s public.shipments;
  l public.pod_upload_links;
begin
  if not (private.has_any_role(array['admin', 'admin_trucking', 'supervisor_cs']::public.app_role[])
          or (private.has_role('cs') and private.can_see_shipment(_shipment_id))) then
    raise exception 'Anda tidak berhak menerbitkan tautan untuk resi ini' using errcode = '42501';
  end if;
  select * into s from public.shipments where id = _shipment_id for update;
  if not found then
    raise exception 'Resi tidak ditemukan' using errcode = 'P0002';
  end if;
  if s.driver_id is null then
    raise exception 'Resi belum punya sopir' using errcode = '22023';
  end if;
  if s.photo_status = 'DITERIMA' then
    raise exception 'POD resi ini sudah diterima' using errcode = '22023';
  end if;

  select * into l from public.pod_upload_links pl
  where pl.shipment_id = _shipment_id and pl.status = 'aktif' for update;
  if found and l.driver_id <> s.driver_id then
    update public.pod_upload_links set status = 'dicabut', revoked_at = now(), revoked_by = auth.uid()
    where id = l.id;
    update public.driver_sessions set revoked_at = now() where link_id = l.id and revoked_at is null;
    l := null;
  end if;

  if l.id is null then
    insert into public.pod_upload_links (shipment_id, driver_id, created_by)
    values (_shipment_id, s.driver_id, auth.uid())
    returning * into l;
  elsif _ulang then
    update public.pod_upload_links set versi = l.versi + 1 where id = l.id returning * into l;
    update public.driver_sessions set revoked_at = now() where link_id = l.id and revoked_at is null;
    update public.otp_challenges set consumed_at = now() where link_id = l.id and consumed_at is null;
  end if;

  return query select l.id, l.versi;
end;
$$;

create function public.cabut_tautan_sopir(_shipment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not (private.has_any_role(array['admin', 'admin_trucking', 'supervisor_cs']::public.app_role[])
          or (private.has_role('cs') and private.can_see_shipment(_shipment_id))) then
    raise exception 'Anda tidak berhak mencabut tautan untuk resi ini' using errcode = '42501';
  end if;
  update public.pod_upload_links set status = 'dicabut', revoked_at = now(), revoked_by = auth.uid()
  where shipment_id = _shipment_id and status = 'aktif'
  returning id into v_id;
  if v_id is null then
    raise exception 'Resi ini tidak punya tautan aktif' using errcode = 'P0002';
  end if;
  update public.driver_sessions set revoked_at = now() where link_id = v_id and revoked_at is null;
  update public.otp_challenges set consumed_at = now() where link_id = v_id and consumed_at is null;
end;
$$;

-- Ganti sopir lewat impor juga harus memutus sesi sopir lama.
create function private.revoke_sessions_on_link_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'aktif' and old.status = 'aktif' then
    update public.driver_sessions set revoked_at = now()
    where link_id = new.id and revoked_at is null;
  end if;
  return null;
end;
$$;

create trigger pod_upload_links_revoke_sessions
  after update of status on public.pod_upload_links
  for each row execute function private.revoke_sessions_on_link_change();

-- ---------------------------------------------------------------- hak eksekusi
revoke execute on function private.add_workdays(date, integer), private.original_deadline(timestamptz),
  private.valid_link(uuid, integer), private.valid_session(text),
  private.revoke_sessions_on_link_change()
  from public, anon, authenticated;

revoke execute on function public.hit_rate_limit(text, integer, integer),
  public.sopir_buka(uuid, integer), public.sopir_otp_buat(uuid, integer, text),
  public.sopir_otp_cek(uuid, integer, text, text), public.sopir_status(text), public.sopir_sesi(text),
  public.sopir_kirim(text, uuid, text, text, boolean, text, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer),
  public.sopir_buka(uuid, integer), public.sopir_otp_buat(uuid, integer, text),
  public.sopir_otp_cek(uuid, integer, text, text), public.sopir_status(text), public.sopir_sesi(text),
  public.sopir_kirim(text, uuid, text, text, boolean, text, jsonb, jsonb)
  to service_role;

revoke execute on function public.terbitkan_tautan_sopir(uuid, boolean),
  public.cabut_tautan_sopir(uuid) from public, anon;
grant execute on function public.terbitkan_tautan_sopir(uuid, boolean),
  public.cabut_tautan_sopir(uuid) to authenticated;
