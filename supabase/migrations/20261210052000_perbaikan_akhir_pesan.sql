-- Perbaikan akhir lapisan pesan (review akhir Tahap 3-5). Migrasi yang sudah diterapkan tidak diubah.
--
-- I2. Pesan tautan per (tautan, versi): kunci tautan_sopir:<link_id>:<versi>.
--     Penjadwal meminta pesan tautan untuk versi tautan AKTIF yang belum punya pesan, siapa pun yang
--     menerbitkannya (penjadwal atau staf, termasuk terbitkan ulang). Bila resi belum punya tautan
--     aktif dan sopir ini belum pernah punya tautan yang berakhir (dicabut/kedaluwarsa/selesai),
--     penjadwal menerbitkan tautan baru. Token tidak pernah dibuat di database: Edge Function
--     penjadwal menurunkannya dari link_id + versi dengan LINK_SECRET tanpa menaikkan versi.
--     penjadwal_antre_tautan kini menerima (_link_id, _versi, ...) dan menolak versi yang sudah
--     diganti (dikunci FOR UPDATE, jadi aman terhadap terbitkan ulang yang bersamaan).
--     pod_upload_links.pesan_versi = versi terakhir yang pesannya sudah diantre. Tautan yang sudah ada
--     sebelum migrasi ini dianggap sudah ditangani (nilai bawaan 1 hanya diisikan ke baris lama lewat
--     ADD COLUMN, tanpa UPDATE baris, sehingga tidak ada pesan susulan untuk tautan lama).
-- I3. messages_outbox saluran whatsapp/sms tidak pernah menyimpan rahasia: isi tautan_sopir memakai
--     placeholder {tautan} (dirender pengirim saat kirim dari link_id + link_versi), OTP memakai
--     {kode} (dikirim dari memori di jalur segera Edge Function sopir). Baris OTP saluran sungguhan
--     tidak pernah diambil antrean (ditandai gagal) dan tidak mendapat cadangan SMS dari antrean;
--     cadangan SMS OTP hanya di jalur segera. Baris simulasi (resi contoh) tetap berisi lengkap.
--     Policy messages_outbox_select: admin, saluran simulasi, dan resi contoh saja.
-- M4. Tugas vendor_belum_unggah ditutup saat foto sudah diunggah (status foto keluar dari
--     BELUM_DIUNGGAH/DITOLAK) dan saat resi tidak lagi dikerjakan sopir vendor itu (trigger + sapuan).
-- M5. ingat_unggah hanya diantre bila pesan tautan untuk versi tautan aktif saat ini sudah ada
--     (antre atau terkirim).
-- M6. Pengirim tidak mengambil pesan whatsapp/sms selama mode efektif bukan langsung (tetap antre).
--     Pesan tautan untuk versi yang sudah diganti atau tautan yang sudah berakhir ditandai gagal.

-- ---------------------------------------------------------------- kolom
alter table public.messages_outbox
  add column link_id uuid references public.pod_upload_links (id) on delete set null,
  add column link_versi integer check (link_versi is null or link_versi >= 1);
create index messages_outbox_link_idx on public.messages_outbox (link_id, link_versi)
  where link_id is not null;

alter table public.pod_upload_links add column pesan_versi integer default 1;
alter table public.pod_upload_links alter column pesan_versi drop default;

-- ---------------------------------------------------------------- pembersihan rahasia (defensif)
-- Saat migrasi ini dibuat tidak ada baris whatsapp/sms; pernyataan ini memastikan tidak ada token
-- atau kode OTP yang tersimpan di baris saluran sungguhan.
update public.messages_outbox
set isi = regexp_replace(isi, 'https?://[^[:space:]]*/p/[^[:space:]]+', '{tautan}', 'g')
where saluran <> 'simulasi' and isi ~ '/p/';
update public.messages_outbox
set isi = regexp_replace(isi, '[0-9]{6}', '{kode}', 'g'),
    status = case when status = 'antre' then 'gagal'::public.message_status else status end,
    error = case when status = 'antre' then 'Kode OTP hanya dikirim langsung saat diminta' else error end,
    next_attempt_at = case when status = 'antre' then null else next_attempt_at end
where saluran <> 'simulasi' and templat = 'otp';

-- ---------------------------------------------------------------- RLS kotak keluar
drop policy messages_outbox_select on public.messages_outbox;
create policy messages_outbox_select on public.messages_outbox for select to authenticated
  using (
    private.has_role('admin')
    and saluran = 'simulasi'
    and exists (select 1 from public.shipments s
                where s.id = messages_outbox.shipment_id and s.is_sample)
  );

-- ---------------------------------------------------------------- helper
-- Pesan tautan untuk versi tautan aktif (sopir saat ini) sudah diantre atau terkirim.
create function private.tautan_sudah_dikirim(_shipment_id uuid, _driver_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.pod_upload_links l
    join public.messages_outbox m on m.link_id = l.id and m.link_versi = l.versi
    where l.shipment_id = _shipment_id
      and l.status = 'aktif'
      and l.driver_id = _driver_id
      and m.templat = 'tautan_sopir'
      and m.status <> 'gagal');
$$;

-- Tugas vendor_belum_unggah untuk _assigned_user tidak relevan lagi: pengguna itu bukan koordinator
-- vendor sopir resi saat ini (sopir diganti ke sopir Uniair atau sopir vendor lain).
create function private.tugas_vendor_basi(_assigned_user uuid, _driver_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1
    from public.profiles p
    join public.drivers d on d.id = _driver_id
    where p.id = _assigned_user
      and p.vendor_id is not null
      and p.vendor_id = d.vendor_id);
$$;

-- ---------------------------------------------------------------- permintaan tautan
drop function private.permintaan_tautan(timestamptz, uuid[], text);
-- Satu baris per resi yang perlu pesan tautan:
--   - punya tautan aktif untuk sopir saat ini yang versinya belum punya pesan (pesan_versi <> versi),
--     siapa pun penerbitnya; link_id/versi/idempotency_key terisi; atau
--   - belum punya tautan aktif dan sopir ini belum pernah punya tautan yang berakhir untuk resi ini
--     (tautan yang dicabut staf tidak diterbitkan ulang otomatis); link_id/versi/kunci null.
create function private.permintaan_tautan(_now timestamptz, _hanya uuid[], _mode text)
returns table (shipment_id uuid, driver_id uuid, hp text, no_resi text, customer text,
               is_sample boolean, arrival_at timestamptz, saluran public.message_channel,
               link_id uuid, versi integer, idempotency_key text)
language sql stable security definer set search_path = '' as $$
  select s.id, d.id, d.hp, s.no_resi, s.customer, s.is_sample, s.arrival_at, x.saluran,
         l.id, l.versi,
         case when l.id is not null then 'tautan_sopir:' || l.id || ':' || l.versi end
  from public.shipments s
  join public.drivers d on d.id = s.driver_id and d.aktif
  cross join lateral (select private.saluran_pesan(s.is_sample, _mode) as saluran) x
  left join public.pod_upload_links l on l.shipment_id = s.id and l.status = 'aktif'
  where s.no_ti is not null
    and s.photo_status <> 'DITERIMA'
    and x.saluran is not null
    and (s.arrival_at is null
         or s.arrival_at + make_interval(days => private.setting_int('link_valid_days', 7)) > _now)
    and (_hanya is null or s.id = any (_hanya))
    and case
          when l.id is null then
            not exists (select 1 from public.pod_upload_links e
                        where e.shipment_id = s.id and e.driver_id = d.id and e.status <> 'aktif')
          else
            l.driver_id = d.id
            and (l.expires_at is null or l.expires_at > _now)
            and l.pesan_versi is distinct from l.versi
            and not exists (select 1 from public.messages_outbox m
                            where m.idempotency_key = 'tautan_sopir:' || l.id || ':' || l.versi)
        end;
$$;

-- Sama dengan versi 20261210041500 (tautan aktif sopir ini dipakai ulang tanpa menaikkan versi,
-- siapa pun penerbitnya), dengan idempotency_key dari tautan yang dikembalikan.
create or replace function public.penjadwal_terbitkan_tautan(_shipment_id uuid, _driver_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  l public.pod_upload_links;
  v_baru boolean := false;
begin
  perform 1 from public.shipments where id = _shipment_id for update;
  select * into k from private.permintaan_tautan(now(), array[_shipment_id], private.mode_pesan()) x
  where x.driver_id = _driver_id;
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'tidak_perlu');
  end if;
  select * into l from public.pod_upload_links pl
  where pl.shipment_id = _shipment_id and pl.status = 'aktif' for update;
  if l.id is null then
    insert into public.pod_upload_links (shipment_id, driver_id, saluran)
    values (_shipment_id, _driver_id, k.saluran)
    returning * into l;
    v_baru := true;
  end if;
  return to_jsonb(k) || jsonb_build_object('ok', true, 'link_id', l.id, 'versi', l.versi,
                                           'baru', v_baru,
                                           'idempotency_key', 'tautan_sopir:' || l.id || ':' || l.versi);
end;
$$;

-- ---------------------------------------------------------------- antre pesan tautan
drop function public.penjadwal_antre_tautan(uuid, uuid, text);
-- Mengantre pesan tautan_sopir untuk (_link_id, _versi). _tautan: URL lengkap https?://... (maks 500,
-- tanpa spasi dan { }), dibuat Edge Function dari link_id + versi. URL hanya disimpan di isi untuk
-- saluran simulasi (resi contoh); saluran whatsapp/sms menyimpan placeholder {tautan} yang dirender
-- pengirim saat kirim. Ditolak bila tautan tidak aktif, versinya sudah diganti, sopir resi bukan
-- sopir tautan, foto sudah DITERIMA, atau tautan sudah lewat masa berlaku.
-- _mode: penimpaan khusus uji ('simulasi' | 'langsung' | 'ditahan'), hanya untuk resi yang terdaftar
-- di penjadwal_kecuali_uji; pesannya memakai next_attempt_at = 'infinity' (tidak pernah dikirim).
create function public.penjadwal_antre_tautan(_link_id uuid, _versi integer, _tautan text,
                                              _mode text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.pod_upload_links;
  s record;
  v_uji boolean := _mode is not null;
  v_mode text;
  v_saluran public.message_channel;
  v_hari integer := private.setting_int('link_valid_days', 7);
  v_kunci text;
  v_vars jsonb;
  v_id uuid;
begin
  if _tautan is null or length(_tautan) > 500 or _tautan !~ '^https?://[^[:space:]{}]+$' then
    return jsonb_build_object('ok', false, 'kode', 'tautan_tidak_valid');
  end if;
  select * into l from public.pod_upload_links where id = _link_id for update;
  if not found or l.status <> 'aktif' or l.versi is distinct from _versi then
    return jsonb_build_object('ok', false, 'kode', 'tidak_berlaku');
  end if;
  if v_uji then
    if _mode not in ('simulasi', 'langsung', 'ditahan')
       or not private.resi_dikecualikan(l.shipment_id) then
      raise exception 'Penimpaan mode hanya untuk resi uji yang dikecualikan' using errcode = '22023';
    end if;
    v_mode := _mode;
  else
    v_mode := private.mode_pesan();
  end if;

  select sh.id, sh.no_resi, sh.customer, sh.is_sample, sh.arrival_at, sh.photo_status,
         sh.driver_id, d.hp
  into s
  from public.shipments sh join public.drivers d on d.id = sh.driver_id
  where sh.id = l.shipment_id;
  if not found or s.driver_id <> l.driver_id or s.photo_status = 'DITERIMA'
     or (l.expires_at is not null and l.expires_at <= now())
     or (s.arrival_at is not null and s.arrival_at + make_interval(days => v_hari) <= now()) then
    return jsonb_build_object('ok', false, 'kode', 'tidak_berlaku');
  end if;
  v_saluran := private.saluran_pesan(s.is_sample, v_mode);
  if v_saluran is null then
    return jsonb_build_object('ok', false, 'kode', 'pesan_tidak_diizinkan');
  end if;

  v_kunci := 'tautan_sopir:' || l.id || ':' || l.versi;
  v_vars := jsonb_build_object(
    'no_resi', s.no_resi, 'customer', s.customer,
    'batas', case when s.arrival_at is null
                  then format('%s hari setelah barang tiba', v_hari)
                  else private.format_wib(s.arrival_at + make_interval(days => v_hari)) end);
  if v_saluran = 'simulasi' then
    v_vars := v_vars || jsonb_build_object('tautan', _tautan);
  end if;

  insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                      kejadian, link_id, link_versi, next_attempt_at)
  values (s.id, s.hp, v_saluran, 'tautan_sopir',
          private.isi_templat('tautan_sopir', v_vars, v_saluran = 'simulasi'),
          v_kunci, v_kunci, l.id, l.versi,
          case when v_uji then 'infinity'::timestamptz else now() end)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.messages_outbox where idempotency_key = v_kunci;
    if l.pesan_versi is distinct from l.versi then
      update public.pod_upload_links set pesan_versi = l.versi where id = l.id;
    end if;
    return jsonb_build_object('ok', true, 'baru', false, 'outbox_id', v_id,
                              'idempotency_key', v_kunci);
  end if;
  update public.pod_upload_links set saluran = v_saluran, pesan_versi = l.versi where id = l.id;
  return jsonb_build_object('ok', true, 'baru', true, 'outbox_id', v_id, 'saluran', v_saluran,
                            'penerima', s.hp, 'idempotency_key', v_kunci,
                            'link_id', l.id, 'versi', l.versi);
end;
$$;

-- ---------------------------------------------------------------- pengirim
drop function public.pengirim_ambil(integer);
-- Sama dengan versi 20261210042500, ditambah:
--   - OTP saluran whatsapp/sms tidak pernah diambil (kodenya tidak disimpan): ditandai gagal.
--   - Pesan tautan_sopir untuk tautan yang tidak aktif lagi atau versinya sudah diganti: gagal.
--   - Saluran whatsapp/sms hanya diambil bila mode efektif langsung; selain itu tetap antre.
--   - Mengembalikan link_id dan link_versi untuk merender {tautan}.
create function public.pengirim_ambil(_batas integer default 50)
returns table (id uuid, shipment_id uuid, penerima text, saluran public.message_channel,
               templat text, isi text, idempotency_key text, upaya integer, is_sample boolean,
               mode text, link_id uuid, link_versi integer)
language sql security definer set search_path = '' as $$
  update public.messages_outbox m
  set status = 'gagal', error = coalesce(m.error, 'Batas percobaan kirim habis'), next_attempt_at = null
  where m.status = 'antre' and m.next_attempt_at <= now() and m.upaya >= 5;

  update public.messages_outbox m
  set status = 'gagal', error = 'Kode OTP hanya dikirim langsung saat diminta', next_attempt_at = null
  where m.status = 'antre' and m.next_attempt_at <= now()
    and m.templat = 'otp' and m.saluran <> 'simulasi'
    and not private.resi_dikecualikan(m.shipment_id);

  update public.messages_outbox m
  set status = 'gagal', error = 'Tautan sudah diganti atau tidak berlaku', next_attempt_at = null
  where m.status = 'antre' and m.next_attempt_at <= now()
    and m.templat = 'tautan_sopir' and m.link_id is not null
    and not exists (select 1 from public.pod_upload_links l
                    where l.id = m.link_id and l.status = 'aktif' and l.versi = m.link_versi)
    and not private.resi_dikecualikan(m.shipment_id);

  with dipilih as (
    select m.id, coalesce(s.is_sample, false) as is_sample
    from public.messages_outbox m
    left join public.shipments s on s.id = m.shipment_id
    where m.status = 'antre'
      and m.next_attempt_at <= now()
      and not private.resi_dikecualikan(m.shipment_id)
      and (m.saluran = 'simulasi' or private.mode_pesan() = 'langsung')
      and not (m.saluran = 'whatsapp'
               and (m.created_at <= now() - make_interval(mins => private.setting_int('wa_fallback_minutes', 10))
                    or exists (select 1 from public.messages_outbox x
                               where x.idempotency_key = m.idempotency_key || ':sms')))
    order by m.next_attempt_at, m.created_at
    limit greatest(1, least(coalesce(_batas, 50), 200))
    for update of m skip locked
  )
  update public.messages_outbox m
  set upaya = m.upaya + 1, next_attempt_at = now() + interval '5 minutes'
  from dipilih d
  where m.id = d.id
  returning m.id, m.shipment_id, m.penerima, m.saluran, m.templat, m.isi, m.idempotency_key,
            m.upaya, d.is_sample, private.mode_pesan(), m.link_id, m.link_versi;
$$;

-- Sama dengan versi 20261210042500, ditambah: OTP tidak dicadangkan dari antrean (cadangan SMS OTP
-- hanya di jalur segera Edge Function sopir, yang masih memegang kodenya), dan link_id/link_versi
-- ikut disalin ke baris SMS.
create or replace function public.pengirim_cadangan_sms() returns integer
language sql security definer set search_path = '' as $$
  with kandidat as (
    select m.id, m.shipment_id, m.penerima, m.templat, m.isi, m.idempotency_key, m.kejadian,
           m.link_id, m.link_versi
    from public.messages_outbox m
    where m.saluran = 'whatsapp'
      and m.templat <> 'otp'
      and m.status <> 'terkirim'
      and m.next_attempt_at is distinct from 'infinity'::timestamptz
      and (m.status = 'gagal'
           or (m.status = 'antre'
               and m.next_attempt_at <= now()
               and m.created_at <= now() - make_interval(mins => private.setting_int('wa_fallback_minutes', 10))))
      and not private.resi_dikecualikan(m.shipment_id)
      and not exists (select 1 from public.messages_outbox x
                      where x.idempotency_key = m.idempotency_key || ':sms')
    for update of m skip locked
  ),
  baru as (
    insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                        kejadian, next_attempt_at, link_id, link_versi)
    select k.shipment_id, k.penerima, 'sms', k.templat, k.isi, k.idempotency_key || ':sms',
           coalesce(k.kejadian, k.idempotency_key), now(), k.link_id, k.link_versi
    from kandidat k
    on conflict (idempotency_key) do nothing
    returning 1
  ),
  pensiun as (
    update public.messages_outbox w
    set status = 'gagal', error = 'Digantikan SMS', next_attempt_at = null
    from kandidat k
    where w.id = k.id and w.status = 'antre'
    returning 1
  )
  -- Pernyataan pengubah data di WITH selalu dijalankan, juga pensiun yang tidak dibaca di sini.
  select count(*)::integer from baru;
$$;

-- ---------------------------------------------------------------- penutupan tugas
-- Sama dengan versi 20261210041500, ditambah tugas vendor_belum_unggah ditutup saat foto sudah
-- diunggah (status keluar dari BELUM_DIUNGGAH/DITOLAK) dan saat sopir/vendor resi berganti sehingga
-- koordinator vendor itu tidak lagi bertanggung jawab.
create or replace function private.tutup_tugas_resi() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.photo_status = 'DITERIMA' and old.photo_status <> 'DITERIMA' then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka'
      and jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah');
  end if;
  if new.photo_status is distinct from old.photo_status
     and new.photo_status not in ('BELUM_DIUNGGAH', 'DITOLAK') then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka' and jenis = 'vendor_belum_unggah';
  end if;
  if new.driver_id is distinct from old.driver_id or new.vendor_id is distinct from old.vendor_id then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka' and jenis = 'vendor_belum_unggah'
      and private.tugas_vendor_basi(assigned_user, new.driver_id);
  end if;
  if new.original_status = 'DITERIMA_KANTOR' and old.original_status <> 'DITERIMA_KANTOR' then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka' and jenis = 'asli_3hk';
  end if;
  if new.arrival_at is distinct from old.arrival_at then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka'
      and jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah', 'asli_3hk')
      and private.tugas_arrival_basi(dedupe_key, new.arrival_at);
  end if;
  return null;
end;
$$;

drop trigger shipments_tutup_tugas on public.shipments;
create trigger shipments_tutup_tugas
  after update of photo_status, original_status, arrival_at, driver_id, vendor_id on public.shipments
  for each row execute function private.tutup_tugas_resi();

-- ---------------------------------------------------------------- penjadwal
-- Sama dengan versi 20261210041500, ditambah: ingat_unggah hanya bila pesan tautan versi aktif sudah
-- ada (M5), dan sapuan menutup tugas vendor_belum_unggah yang tidak relevan lagi (M4).
create or replace function private.penjadwal_tick(_now timestamptz default now(), _hanya uuid[] default null,
                                       _mode text default null,
                                       _langsung_sejak timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uji boolean := _mode is not null or _langsung_sejak is not null;
  v_mode text;
  v_sejak timestamptz;
  v_gerbang timestamptz;
  v_remind integer := private.setting_int('remind_upload_hours', 2);
  v_cs_jam integer := private.setting_int('cs_task_hours', 24);
  v_esk_jam integer := private.setting_int('escalate_hours', 48);
  v_ingat_hk integer := private.setting_int('original_remind_workdays', 2);
  v_tugas_hk integer := private.setting_int('original_task_workdays', 3);
  v_link_hari integer := private.setting_int('link_valid_days', 7);
  r record;
  u record;
  v_kunci text;
  v_saluran public.message_channel;
  v_vars jsonb;
  v_cs_role public.app_role;
  v_batas_ingat timestamptz;
  n_ulang integer := 0;
  n_ingat integer := 0;
  n_vendor_unggah integer := 0;
  n_ingat_asli integer := 0;
  n_vendor_asli integer := 0;
  t_cs integer := 0;
  t_vendor integer := 0;
  t_esk integer := 0;
  t_asli integer := 0;
  n_tutup integer := 0;
  n_tutup_basi integer := 0;
  v_tautan jsonb;
begin
  if v_uji then
    if _hanya is null then
      raise exception 'Penimpaan mode hanya untuk uji dengan daftar resi (_hanya)' using errcode = '22023';
    end if;
    if coalesce(_mode, '') not in ('simulasi', 'langsung', 'ditahan') then
      raise exception 'Mode uji harus simulasi, langsung, atau ditahan' using errcode = '22023';
    end if;
    v_mode := _mode;
    v_sejak := coalesce(_langsung_sejak, private.pesan_langsung_sejak());
    if v_mode = 'langsung' and v_sejak is null then
      v_mode := 'ditahan';
    end if;
  else
    v_mode := private.mode_pesan();
    v_sejak := private.pesan_langsung_sejak();
  end if;
  -- Pada mode langsung, kejadian pesan yang jatuh tempo sebelum mode langsung aktif tidak diantre.
  v_gerbang := case when v_mode = 'langsung' then v_sejak else '-infinity'::timestamptz end;

  -- Putaran bersamaan diproses satu per satu.
  perform pg_advisory_xact_lock(hashtext('uniair.penjadwal_tick'));

  -- Penolakan baru: pesan unggah_ulang ke sopir saat ini, sekali per review.
  for r in
    select pr.id as review_id, pr.created_at as ditolak_at, s.id, s.no_resi, s.customer,
           s.is_sample, d.hp, pr.alasan_tolak, pr.catatan
    from public.pod_reviews pr
    join public.pods p on p.id = pr.pod_id
    join public.shipments s on s.id = p.shipment_id
    join public.drivers d on d.id = s.driver_id
    where pr.keputusan = 'tolak'
      and p.status = 'DITOLAK'
      and s.photo_status = 'DITOLAK'
      and p.versi = (select max(x.versi) from public.pods x where x.shipment_id = s.id)
      and (s.arrival_at is null or s.arrival_at + make_interval(days => v_link_hari) > _now)
      and (_hanya is null or s.id = any (_hanya))
  loop
    if r.ditolak_at >= v_gerbang then
      if private.antre_pesan(r.id, r.hp, private.saluran_pesan(r.is_sample, v_mode), 'unggah_ulang',
                             'unggah_ulang:' || r.review_id,
                             jsonb_build_object('no_resi', r.no_resi, 'customer', r.customer,
                                                'alasan', private.label_alasan(r.alasan_tolak, r.catatan)),
                             v_uji) then
        n_ulang := n_ulang + 1;
      end if;
    end if;
  end loop;

  -- Pengingat dan tugas berbasis waktu: hanya resi dengan arrival_at.
  for r in
    select s.id, s.no_resi, s.customer, s.is_sample, s.cs_id, s.arrival_at, s.photo_status,
           s.original_status, s.driver_id, d.hp, d.vendor_id as sopir_vendor, vd.hp_koordinator
    from public.shipments s
    left join public.drivers d on d.id = s.driver_id
    left join public.vendors vd on vd.id = d.vendor_id
    where s.arrival_at is not null
      and s.arrival_at <= _now
      and (s.photo_status <> 'DITERIMA' or s.original_status <> 'DITERIMA_KANTOR')
      and (_hanya is null or s.id = any (_hanya))
  loop
    v_kunci := r.id || ':' || private.kunci_waktu(r.arrival_at);
    v_saluran := private.saluran_pesan(r.is_sample, v_mode);
    v_vars := jsonb_build_object('no_resi', r.no_resi, 'customer', r.customer,
                                 'batas', private.format_wib(private.batas_hari_kerja(r.arrival_at, v_tugas_hk)));
    v_cs_role := case when r.cs_id is null then 'supervisor_cs'::public.app_role end;

    if r.photo_status = 'BELUM_DIUNGGAH'
       and _now >= r.arrival_at + make_interval(hours => v_remind)
       and r.arrival_at + make_interval(days => v_link_hari) > _now
       and r.arrival_at + make_interval(hours => v_remind) >= v_gerbang
       and private.tautan_sudah_dikirim(r.id, r.driver_id) then
      if private.antre_pesan(r.id, r.hp, v_saluran, 'ingat_unggah', 'ingat_unggah:' || v_kunci,
                             v_vars, v_uji) then
        n_ingat := n_ingat + 1;
      end if;
    end if;

    if r.photo_status <> 'DITERIMA' and _now >= r.arrival_at + make_interval(hours => v_cs_jam) then
      if private.buat_tugas(r.id, 'cs_24j', v_kunci, r.cs_id, v_cs_role) then
        t_cs := t_cs + 1;
      end if;
      if r.sopir_vendor is not null and r.photo_status in ('BELUM_DIUNGGAH', 'DITOLAK') then
        if r.arrival_at + make_interval(hours => v_cs_jam) >= v_gerbang then
          if private.antre_pesan(r.id, r.hp_koordinator, v_saluran, 'vendor_belum_unggah',
                                 'vendor_belum_unggah:' || v_kunci, v_vars, v_uji) then
            n_vendor_unggah := n_vendor_unggah + 1;
          end if;
        end if;
        for u in
          select p.id from public.profiles p
          join public.user_roles ur on ur.user_id = p.id and ur.role = 'vendor_koordinator'
          where p.vendor_id = r.sopir_vendor
        loop
          if private.buat_tugas(r.id, 'vendor_belum_unggah', v_kunci, u.id, null) then
            t_vendor := t_vendor + 1;
          end if;
        end loop;
      end if;
    end if;

    if r.photo_status <> 'DITERIMA' and _now >= r.arrival_at + make_interval(hours => v_esk_jam) then
      if private.buat_tugas(r.id, 'eskalasi_48j', v_kunci, null, 'supervisor_cs') then
        t_esk := t_esk + 1;
      end if;
      if private.buat_tugas(r.id, 'eskalasi_48j', v_kunci, null, 'admin_trucking') then
        t_esk := t_esk + 1;
      end if;
    end if;

    v_batas_ingat := private.batas_hari_kerja(r.arrival_at, v_ingat_hk);
    if r.original_status = 'BELUM_DITERIMA' and _now > v_batas_ingat and v_batas_ingat >= v_gerbang then
      if private.antre_pesan(r.id, r.hp, v_saluran, 'ingat_asli', 'ingat_asli:' || v_kunci, v_vars,
                             v_uji) then
        n_ingat_asli := n_ingat_asli + 1;
      end if;
      if r.sopir_vendor is not null then
        if private.antre_pesan(r.id, r.hp_koordinator, v_saluran, 'vendor_ingat_asli',
                               'vendor_ingat_asli:' || v_kunci, v_vars, v_uji) then
          n_vendor_asli := n_vendor_asli + 1;
        end if;
      end if;
    end if;

    if r.original_status = 'BELUM_DITERIMA'
       and _now > private.batas_hari_kerja(r.arrival_at, v_tugas_hk) then
      if private.buat_tugas(r.id, 'asli_3hk', v_kunci, r.cs_id, v_cs_role) then
        t_asli := t_asli + 1;
      end if;
      if private.buat_tugas(r.id, 'asli_3hk', v_kunci, null, 'admin_trucking') then
        t_asli := t_asli + 1;
      end if;
    end if;
  end loop;

  -- Penutupan otomatis (cadangan trigger shipments_tutup_tugas): kondisi terpenuhi, tugas dari
  -- arrival yang sudah dikoreksi, atau tugas vendor yang sudah tidak relevan (foto sudah diunggah,
  -- atau resi sudah tidak dikerjakan sopir vendor itu).
  update public.tasks t set status = 'selesai', closed_at = now()
  from public.shipments s
  where s.id = t.shipment_id
    and t.status = 'terbuka'
    and (_hanya is null or s.id = any (_hanya))
    and ((t.jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah') and s.photo_status = 'DITERIMA')
         or (t.jenis = 'vendor_belum_unggah'
             and (s.photo_status not in ('BELUM_DIUNGGAH', 'DITOLAK')
                  or private.tugas_vendor_basi(t.assigned_user, s.driver_id)))
         or (t.jenis = 'asli_3hk' and s.original_status = 'DITERIMA_KANTOR')
         or (t.jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah', 'asli_3hk')
             and private.tugas_arrival_basi(t.dedupe_key, s.arrival_at)));
  get diagnostics n_tutup = row_count;

  select coalesce(jsonb_agg(to_jsonb(k) order by k.no_resi), '[]'::jsonb) into v_tautan
  from private.permintaan_tautan(_now, _hanya, v_mode) k;

  return jsonb_build_object(
    'waktu', _now,
    'mode_pesan', v_mode,
    'langsung_sejak', case when v_mode = 'langsung' then v_sejak end,
    'uji', v_uji,
    'pesan', jsonb_build_object('unggah_ulang', n_ulang, 'ingat_unggah', n_ingat,
                                'vendor_belum_unggah', n_vendor_unggah, 'ingat_asli', n_ingat_asli,
                                'vendor_ingat_asli', n_vendor_asli),
    'tugas', jsonb_build_object('cs_24j', t_cs, 'vendor_belum_unggah', t_vendor,
                                'eskalasi_48j', t_esk, 'asli_3hk', t_asli),
    'tugas_ditutup', n_tutup,
    'kirim_tautan', v_tautan);
end;
$$;
-- ---------------------------------------------------------------- hak eksekusi
revoke execute on function private.tautan_sudah_dikirim(uuid, uuid),
  private.tugas_vendor_basi(uuid, uuid),
  private.permintaan_tautan(timestamptz, uuid[], text)
  from public, anon, authenticated;

revoke execute on function public.penjadwal_antre_tautan(uuid, integer, text, text),
  public.pengirim_ambil(integer)
  from public, anon, authenticated;
grant execute on function public.penjadwal_antre_tautan(uuid, integer, text, text),
  public.pengirim_ambil(integer)
  to service_role;
