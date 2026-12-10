-- Tahap 4 (perbaikan review Task 5):
-- 1. Tugas dari arrival lama ikut tertutup saat arrival_at dikoreksi (kunci tugas memuat arrival;
--    tugas yang bagian arrival-nya tidak sama dengan arrival sekarang ditutup oleh trigger dan
--    sapuan penjadwal).
-- 2. penjadwal_tick menerima penimpaan mode khusus uji (_mode, _langsung_sejak) yang hanya berlaku
--    bila _hanya tidak null, agar uji tidak pernah mengubah setting global mode_pesan/penyedia_siap.
--    Pesan dari putaran dengan penimpaan dibuat dengan next_attempt_at = 'infinity' sehingga
--    pengirim (yang hanya mengambil status 'antre' dan next_attempt_at <= now()) tidak pernah
--    mengirimnya.
-- 3. Tanpa ledakan pesan lama saat beralih ke langsung: setting pesan_langsung_sejak diisi
--    ubah_pengaturan saat mode_pesan beralih ke langsung (tidak bisa diubah lewat RPC). Pada mode
--    langsung, kejadian pesan hanya diantre bila waktu jatuh temponya >= pesan_langsung_sejak.
--    Mode langsung tanpa pesan_langsung_sejak dianggap 'ditahan'. Tugas internal tidak terpengaruh.
--    Waktu jatuh tempo: ingat_unggah = arrival + remind_upload_hours; vendor_belum_unggah =
--    arrival + cs_task_hours; ingat_asli/vendor_ingat_asli = akhir hari kerja ke-
--    original_remind_workdays; unggah_ulang = waktu penolakan. Permintaan kirim_tautan tidak
--    digerbang (tetap dibatasi masa berlaku tautan).

insert into public.settings (key, value) values ('pesan_langsung_sejak', 'null')
on conflict (key) do nothing;

create function private.pesan_langsung_sejak() returns timestamptz
language sql stable security definer set search_path = '' as $$
  select (select value #>> '{}' from public.settings where key = 'pesan_langsung_sejak')::timestamptz;
$$;

-- Mode efektif: langsung hanya bila penyedia_siap = true dan pesan_langsung_sejak terisi.
create or replace function private.mode_pesan() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when m = 'langsung' and private.setting_bool('penyedia_siap', false)
         and private.pesan_langsung_sejak() is not null then 'langsung'
    when m = 'langsung' then 'ditahan'
    else 'simulasi'
  end
  from (select coalesce((select value #>> '{}' from public.settings where key = 'mode_pesan'),
                        'simulasi') as m) x;
$$;

-- ---------------------------------------------------------------- antre pesan (+ _tahan)
-- _tahan: pesan dibuat dengan next_attempt_at = 'infinity' (tidak pernah dikirim; dipakai putaran uji).
create function private.antre_pesan(_shipment_id uuid, _penerima text, _saluran public.message_channel,
                                    _templat text, _kunci text, _vars jsonb, _tahan boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if _saluran is null or _penerima is null then
    return false;
  end if;
  insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                      kejadian, next_attempt_at)
  values (_shipment_id, _penerima, _saluran, _templat,
          private.isi_templat(_templat, _vars, _saluran = 'simulasi'), _kunci, _kunci,
          case when _tahan then 'infinity'::timestamptz else now() end)
  on conflict (idempotency_key) do nothing;
  return found;
end;
$$;

-- ---------------------------------------------------------------- permintaan tautan (+ _mode)
-- Sama dengan versi 20261210040000, dengan mode pesan sebagai parameter.
create function private.permintaan_tautan(_now timestamptz, _hanya uuid[], _mode text)
returns table (shipment_id uuid, driver_id uuid, hp text, no_resi text, customer text,
               is_sample boolean, arrival_at timestamptz, saluran public.message_channel,
               idempotency_key text)
language sql stable security definer set search_path = '' as $$
  select s.id, d.id, d.hp, s.no_resi, s.customer, s.is_sample, s.arrival_at, x.saluran,
         'tautan_sopir:' || s.id || ':' || d.id
  from public.shipments s
  join public.drivers d on d.id = s.driver_id and d.aktif
  cross join lateral (select private.saluran_pesan(s.is_sample, _mode) as saluran) x
  where s.no_ti is not null
    and s.photo_status <> 'DITERIMA'
    and x.saluran is not null
    and (s.arrival_at is null
         or s.arrival_at + make_interval(days => private.setting_int('link_valid_days', 7)) > _now)
    and (_hanya is null or s.id = any (_hanya))
    and not exists (select 1 from public.messages_outbox m
                    where m.idempotency_key = 'tautan_sopir:' || s.id || ':' || d.id)
    and not exists (select 1 from public.pod_upload_links l
                    where l.shipment_id = s.id
                      and ((l.status = 'aktif' and (l.created_by is not null or l.driver_id <> d.id))
                           or (l.status <> 'aktif' and l.driver_id = d.id)));
$$;

-- Sama dengan versi 20261210040000, memakai permintaan_tautan dengan mode global.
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
                                           'baru', v_baru);
end;
$$;

-- ---------------------------------------------------------------- penutupan tugas
-- Tugas penjadwal yang bagian arrival di kuncinya (<jenis>:<shipment>:<arr>:...) tidak sama dengan
-- arrival_at sekarang berasal dari arrival yang sudah dikoreksi.
create function private.tugas_arrival_basi(_dedupe_key text, _arrival timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select _arrival is null or split_part(_dedupe_key, ':', 3) <> private.kunci_waktu(_arrival);
$$;

create or replace function private.tutup_tugas_resi() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.photo_status = 'DITERIMA' and old.photo_status <> 'DITERIMA' then
    update public.tasks set status = 'selesai', closed_at = now()
    where shipment_id = new.id and status = 'terbuka'
      and jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah');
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
  after update of photo_status, original_status, arrival_at on public.shipments
  for each row execute function private.tutup_tugas_resi();

-- ---------------------------------------------------------------- penjadwal
drop function public.penjadwal_tick(timestamptz, uuid[]);
drop function private.penjadwal_tick(timestamptz, uuid[]);

-- Sama dengan versi 20261210040000, ditambah:
--   _mode, _langsung_sejak: penimpaan khusus uji. Hanya diterima bila _hanya tidak null (selain itu
--     galat 22023). _mode 'simulasi' | 'langsung' | 'ditahan'. Untuk 'langsung', _langsung_sejak
--     menggantikan setting pesan_langsung_sejak (null pada keduanya = 'ditahan'). Pesan dari
--     putaran dengan penimpaan memakai next_attempt_at = 'infinity'.
--   gerbang pesan langsung (lihat kepala berkas) dan penutupan tugas arrival lama.
-- Bentuk hasil sama, ditambah "langsung_sejak" (null bila bukan langsung) dan "uji" (boolean).
create function private.penjadwal_tick(_now timestamptz default now(), _hanya uuid[] default null,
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
           s.original_status, d.hp, d.vendor_id as sopir_vendor, vd.hp_koordinator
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
       and r.arrival_at + make_interval(hours => v_remind) >= v_gerbang then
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

  -- Penutupan otomatis (cadangan trigger shipments_tutup_tugas): kondisi terpenuhi, atau tugas dari
  -- arrival yang sudah dikoreksi.
  update public.tasks t set status = 'selesai', closed_at = now()
  from public.shipments s
  where s.id = t.shipment_id
    and t.status = 'terbuka'
    and (_hanya is null or s.id = any (_hanya))
    and ((t.jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah') and s.photo_status = 'DITERIMA')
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

create function public.penjadwal_tick(_now timestamptz default now(), _hanya uuid[] default null,
                                      _mode text default null,
                                      _langsung_sejak timestamptz default null)
returns jsonb
language sql security definer set search_path = '' as $$
  select private.penjadwal_tick(_now, _hanya, _mode, _langsung_sejak);
$$;

-- ---------------------------------------------------------------- pengaturan
-- Sama dengan versi 20261210040000, ditambah: pesan_langsung_sejak tidak bisa diubah lewat RPC;
-- beralih ke langsung mengisinya dengan now(), beralih keluar dari langsung mengosongkannya.
create or replace function public.ubah_pengaturan(_key text, _value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_min integer;
  v_max integer;
  v_label text;
  v_text text := _value #>> '{}';
  v_lama text;
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah pengaturan' using errcode = '42501';
  end if;
  if _key in ('penyedia_siap', 'pesan_langsung_sejak') then
    raise exception 'Pengaturan ini diatur server, tidak bisa diubah langsung'
      using errcode = '42501';
  end if;

  select x.mn, x.mx, x.lbl into v_min, v_max, v_label
  from (values
    ('link_valid_days', 1, 30, 'Masa berlaku tautan (hari)'),
    ('wa_fallback_minutes', 1, 120, 'Batas tunggu WhatsApp sebelum SMS (menit)'),
    ('remind_upload_hours', 1, 720, 'Pengingat unggah (jam)'),
    ('cs_task_hours', 1, 720, 'Tugas CS (jam)'),
    ('escalate_hours', 1, 720, 'Eskalasi (jam)'),
    ('original_remind_workdays', 1, 30, 'Pengingat kertas asli (hari kerja)'),
    ('original_task_workdays', 1, 30, 'Tugas kertas asli (hari kerja)')
  ) x (k, mn, mx, lbl)
  where x.k = _key;

  if v_label is not null then
    if jsonb_typeof(_value) is distinct from 'number' or v_text !~ '^[0-9]{1,6}$' then
      raise exception '% harus bilangan bulat % sampai %', v_label, v_min, v_max using errcode = '22023';
    end if;
    if v_text::integer not between v_min and v_max then
      raise exception '% harus bilangan bulat % sampai %', v_label, v_min, v_max using errcode = '22023';
    end if;
  elsif _key = 'billing_requires_original' then
    if jsonb_typeof(_value) is distinct from 'boolean' then
      raise exception 'Nilai harus benar atau salah' using errcode = '22023';
    end if;
  elsif _key = 'mode_pesan' then
    if jsonb_typeof(_value) is distinct from 'string' or v_text not in ('simulasi', 'langsung') then
      raise exception 'Mode pesan harus simulasi atau langsung' using errcode = '22023';
    end if;
    if v_text = 'langsung' and not private.setting_bool('penyedia_siap', false) then
      raise exception 'Mode langsung belum bisa dipakai karena penyedia WhatsApp/SMS belum dikonfigurasi'
        using errcode = '22023';
    end if;
    select value #>> '{}' into v_lama from public.settings where key = 'mode_pesan' for update;
    if v_text = 'langsung' and v_lama is distinct from 'langsung' then
      update public.settings set value = to_jsonb(now()), updated_at = now(), updated_by = auth.uid()
      where key = 'pesan_langsung_sejak';
    elsif v_text <> 'langsung' and v_lama = 'langsung' then
      update public.settings set value = 'null'::jsonb, updated_at = now(), updated_by = auth.uid()
      where key = 'pesan_langsung_sejak';
    end if;
  else
    raise exception 'Pengaturan tidak dikenal' using errcode = '22023';
  end if;

  update public.settings set value = _value, updated_at = now(), updated_by = auth.uid()
  where key = _key;
  if not found then
    insert into public.settings (key, value, updated_by) values (_key, _value, auth.uid());
  end if;
end;
$$;

-- ---------------------------------------------------------------- versi lama dan hak eksekusi
drop function private.antre_pesan(uuid, text, public.message_channel, text, text, jsonb);
drop function private.permintaan_tautan(timestamptz, uuid[]);

revoke execute on function private.pesan_langsung_sejak(),
  private.antre_pesan(uuid, text, public.message_channel, text, text, jsonb, boolean),
  private.permintaan_tautan(timestamptz, uuid[], text),
  private.tugas_arrival_basi(text, timestamptz),
  private.penjadwal_tick(timestamptz, uuid[], text, timestamptz)
  from public, anon, authenticated;

revoke execute on function public.penjadwal_tick(timestamptz, uuid[], text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.penjadwal_tick(timestamptz, uuid[], text, timestamptz) to service_role;
