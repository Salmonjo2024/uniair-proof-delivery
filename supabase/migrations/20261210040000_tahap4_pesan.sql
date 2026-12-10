-- Tahap 4: lapisan pesan, templat, pengaturan, hari libur, dan penjadwal pengingat/tugas/eskalasi.
-- Penjadwal (private.penjadwal_tick) deterministik terhadap parameter _now dan tepat satu kali per
-- kejadian lewat kunci unik messages_outbox.idempotency_key dan tasks.dedupe_key. Pengiriman pesan
-- sungguhan dan cron dikerjakan Edge Function (Task 6); fungsi di sini hanya mengantre pesan.
--
-- Mode pesan (setting mode_pesan):
--   simulasi : pesan hanya untuk resi is_sample = true, saluran 'simulasi'. Resi bukan contoh tidak
--              dibuatkan pesan sama sekali (tugas internal tetap dibuat).
--   langsung : pesan hanya untuk resi bukan contoh, saluran 'whatsapp' (SMS cadangan dibuat
--              pengirim). Resi contoh tidak pernah dikirimi pesan sungguhan. Hanya berlaku bila
--              setting penyedia_siap = true; bila tidak, pesan ditahan (mode efektif 'ditahan').
--
-- Format kunci (arr = arrival_at UTC 'YYYYMMDDTHHMMSSZ', lihat private.kunci_waktu):
--   pesan (messages_outbox.idempotency_key, sama dengan kolom kejadian):
--     tautan_sopir:<shipment_id>:<driver_id>          (diantre lewat penjadwal_antre_tautan)
--     unggah_ulang:<pod_reviews.id>
--     ingat_unggah:<shipment_id>:<arr>
--     vendor_belum_unggah:<shipment_id>:<arr>
--     ingat_asli:<shipment_id>:<arr>
--     vendor_ingat_asli:<shipment_id>:<arr>
--   Cadangan SMS oleh pengirim memakai idempotency_key '<kejadian>:sms' dengan kejadian yang sama.
--   tugas (tasks.dedupe_key), <penerima> = id pengguna atau 'peran:<app_role>':
--     cs_24j:<shipment_id>:<arr>:<penerima>
--     vendor_belum_unggah:<shipment_id>:<arr>:<user_id>
--     eskalasi_48j:<shipment_id>:<arr>:peran:supervisor_cs | peran:admin_trucking
--     asli_3hk:<shipment_id>:<arr>:<penerima> | peran:admin_trucking
-- arrival_at ada di kunci: arrival yang dikoreksi dihitung sebagai kejadian baru dari waktu yang
-- benar, sedangkan arrival yang sama tidak pernah memicu dua kali.

-- ---------------------------------------------------------------- kolom tambahan
alter table public.vendors
  add column hp_koordinator text
  check (hp_koordinator is null or hp_koordinator ~ '^\+628[0-9]{7,12}$');

-- kejadian: kunci kejadian dasar (pesan WhatsApp dan cadangan SMS untuk kejadian yang sama
-- berbagi nilai ini). upaya: jumlah percobaan kirim. next_attempt_at: kapan pengirim boleh mencoba.
alter table public.messages_outbox
  add column kejadian text,
  add column upaya integer not null default 0 check (upaya >= 0),
  add column next_attempt_at timestamptz default now();
create index messages_outbox_antre_idx on public.messages_outbox (next_attempt_at)
  where status = 'antre';
create index messages_outbox_kejadian_idx on public.messages_outbox (kejadian);
create index messages_outbox_shipment_idx on public.messages_outbox (shipment_id);
create index tasks_shipment_terbuka_idx on public.tasks (shipment_id) where status = 'terbuka';

-- ---------------------------------------------------------------- pengaturan baru
insert into public.settings (key, value) values
  ('mode_pesan', '"simulasi"'),
  ('penyedia_siap', 'false')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- templat pesan
-- placeholder: placeholder yang boleh dipakai templat ini; wajib: yang harus ada.
create table public.message_templates (
  kode text primary key check (kode ~ '^[a-z_]{1,40}$'),
  isi text not null check (length(btrim(isi)) between 1 and 1000),
  placeholder text[] not null default '{}',
  wajib text[] not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

insert into public.message_templates (kode, isi, placeholder, wajib) values
  ('tautan_sopir',
   'Uniair POD: foto dan unggah POD resi {no_resi} untuk {customer} lewat tautan ini: {tautan} (berlaku sampai {batas}).',
   array['no_resi', 'customer', 'tautan', 'batas'], array['tautan']),
  ('otp',
   'Kode Uniair POD untuk resi {no_resi}: {kode}. Berlaku 5 menit. Jangan bagikan kode ini.',
   array['no_resi', 'kode'], array['kode']),
  ('ingat_unggah',
   'Uniair POD: POD resi {no_resi} untuk {customer} belum diunggah. Mohon foto dan unggah lewat tautan yang sudah dikirim.',
   array['no_resi', 'customer'], '{}'),
  ('unggah_ulang',
   'Uniair POD: foto POD resi {no_resi} ditolak CS ({alasan}). Mohon foto ulang dan unggah lewat tautan yang sama.',
   array['no_resi', 'customer', 'alasan'], '{}'),
  ('ingat_asli',
   'Uniair POD: kertas asli POD resi {no_resi} untuk {customer} belum diterima kantor. Mohon serahkan paling lambat {batas}.',
   array['no_resi', 'customer', 'batas'], '{}'),
  ('vendor_belum_unggah',
   'Uniair POD: sopir Anda belum mengunggah POD resi {no_resi} untuk {customer}, atau fotonya ditolak. Mohon dibantu.',
   array['no_resi', 'customer'], '{}'),
  ('vendor_ingat_asli',
   'Uniair POD: kertas asli POD resi {no_resi} untuk {customer} dari sopir Anda belum diterima kantor. Batas {batas}.',
   array['no_resi', 'customer', 'batas'], '{}');

alter table public.message_templates enable row level security;
revoke all on public.message_templates from anon, authenticated;
grant select on public.message_templates to authenticated;
create policy message_templates_select on public.message_templates for select to authenticated
  using (private.is_internal_staff());

-- Audit: entitas_id kini juga mengenali kolom kode (message_templates). Selain itu sama dengan
-- versi Tahap 2.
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
    coalesce(v_row ->> 'id', v_row ->> 'key', v_row ->> 'tanggal', v_row ->> 'kode'),
    case tg_op
      when 'INSERT' then jsonb_build_object('baru', to_jsonb(new))
      when 'UPDATE' then jsonb_build_object('lama', to_jsonb(old), 'baru', to_jsonb(new))
      else jsonb_build_object('lama', to_jsonb(old))
    end
  );
  return null;
end;
$$;

create trigger message_templates_audit after insert or update or delete on public.message_templates
  for each row execute function private.audit_row();

-- ---------------------------------------------------------------- helper
create function private.setting_int(_key text, _default integer) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::integer from public.settings where key = _key), _default);
$$;

create function private.setting_bool(_key text, _default boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (value #>> '{}')::boolean from public.settings where key = _key), _default);
$$;

-- Mode pesan efektif: 'simulasi', 'langsung', atau 'ditahan' (langsung tetapi penyedia belum siap).
create function private.mode_pesan() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when m = 'langsung' and private.setting_bool('penyedia_siap', false) then 'langsung'
    when m = 'langsung' then 'ditahan'
    else 'simulasi'
  end
  from (select coalesce((select value #>> '{}' from public.settings where key = 'mode_pesan'),
                        'simulasi') as m) x;
$$;

-- Saluran utama pesan untuk resi, atau null bila resi ini tidak boleh dikirimi pesan pada mode itu.
create function private.saluran_pesan(_is_sample boolean, _mode text) returns public.message_channel
language sql immutable set search_path = '' as $$
  select case
    when _mode = 'simulasi' and _is_sample then 'simulasi'
    when _mode = 'langsung' and not _is_sample then 'whatsapp'
  end::public.message_channel;
$$;

create function private.kunci_waktu(_t timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(_t at time zone 'UTC', 'YYYYMMDD"T"HH24MISS"Z"');
$$;

create function private.format_wib(_t timestamptz) returns text
language sql immutable set search_path = '' as $$
  select to_char(_t at time zone 'Asia/Jakarta', 'DD/MM/YYYY HH24:MI') || ' WIB';
$$;

-- Akhir hari kerja ke-_n setelah tanggal arrival (WIB), 23:59:59. "Lewat N hari kerja" berarti
-- waktu sekarang > nilai ini, sama dengan private.original_deadline.
create function private.batas_hari_kerja(_arrival timestamptz, _n integer) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select (private.add_workdays((_arrival at time zone 'Asia/Jakarta')::date, _n) + time '23:59:59')
         at time zone 'Asia/Jakarta';
$$;

create function private.label_alasan(_alasan public.reject_reason, _catatan text) returns text
language sql immutable set search_path = '' as $$
  select case _alasan
           when 'buram' then 'foto buram'
           when 'halaman_kurang' then 'halaman kurang'
           when 'tanpa_tanda_tangan' then 'tanpa tanda tangan'
           when 'tanpa_cap' then 'tanpa cap'
           when 'resi_salah' then 'resi salah'
           else 'lainnya'
         end
         || coalesce(': ' || left(nullif(btrim(_catatan), ''), 200), '');
$$;

-- Mengisi templat. Nilai placeholder tidak boleh memuat { } agar tidak bisa menyisipkan placeholder
-- lain. _simulasi menambah awalan [SIMULASI].
create function private.isi_templat(_kode text, _vars jsonb, _simulasi boolean) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v text;
  k text;
  val text;
begin
  select isi into v from public.message_templates where kode = _kode;
  if v is null then
    raise exception 'Templat pesan % tidak ditemukan', _kode using errcode = 'P0002';
  end if;
  for k, val in select key, value from jsonb_each_text(coalesce(_vars, '{}'::jsonb)) loop
    v := replace(v, '{' || k || '}', translate(coalesce(val, ''), '{}', '()'));
  end loop;
  return case when _simulasi then '[SIMULASI] ' || v else v end;
end;
$$;

-- Mengantre satu pesan. true bila baris baru dibuat, false bila kejadian ini sudah pernah diantre
-- atau tidak ada saluran/penerima.
create function private.antre_pesan(_shipment_id uuid, _penerima text, _saluran public.message_channel,
                                    _templat text, _kunci text, _vars jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if _saluran is null or _penerima is null then
    return false;
  end if;
  insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                      kejadian)
  values (_shipment_id, _penerima, _saluran, _templat,
          private.isi_templat(_templat, _vars, _saluran = 'simulasi'), _kunci, _kunci)
  on conflict (idempotency_key) do nothing;
  return found;
end;
$$;

-- Membuat satu tugas. Kunci: <_jenis>:<_kunci_dasar>:<user_id atau peran:role>.
create function private.buat_tugas(_shipment_id uuid, _jenis text, _kunci_dasar text, _user uuid,
                                   _role public.app_role)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tasks (shipment_id, jenis, assigned_user, assigned_role, dedupe_key)
  values (_shipment_id, _jenis, _user, case when _user is null then _role end,
          _jenis || ':' || _kunci_dasar || ':' || coalesce(_user::text, 'peran:' || _role::text))
  on conflict (dedupe_key) do nothing;
  return found;
end;
$$;

-- Resi yang perlu dikirimi tautan otomatis: punya no_ti dan sopir aktif, foto belum DITERIMA, mode
-- pesan mengizinkan, tautan masih bisa berlaku, dan belum pernah ditangani untuk sopir ini. "Sudah
-- ditangani" = tautan_sopir sudah diantre untuk (resi, sopir), atau ada tautan buatan staf yang
-- aktif, atau tautan untuk sopir ini sudah berakhir (dicabut staf, kedaluwarsa, selesai). Tautan
-- aktif buatan penjadwal (created_by null) tanpa pesan tetap diminta lagi (pemulihan bila pengirim
-- gagal di tengah jalan); versinya dipakai ulang.
create function private.permintaan_tautan(_now timestamptz, _hanya uuid[])
returns table (shipment_id uuid, driver_id uuid, hp text, no_resi text, customer text,
               is_sample boolean, arrival_at timestamptz, saluran public.message_channel,
               idempotency_key text)
language sql stable security definer set search_path = '' as $$
  select s.id, d.id, d.hp, s.no_resi, s.customer, s.is_sample, s.arrival_at, x.saluran,
         'tautan_sopir:' || s.id || ':' || d.id
  from public.shipments s
  join public.drivers d on d.id = s.driver_id and d.aktif
  cross join lateral (select private.saluran_pesan(s.is_sample, private.mode_pesan()) as saluran) x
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

-- ---------------------------------------------------------------- penutupan tugas otomatis
create function private.tutup_tugas_resi() returns trigger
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
  return null;
end;
$$;

create trigger shipments_tutup_tugas
  after update of photo_status, original_status on public.shipments
  for each row execute function private.tutup_tugas_resi();

-- ---------------------------------------------------------------- penjadwal
-- Satu putaran penjadwal pada waktu _now. _hanya membatasi resi yang diproses (dipakai uji; null =
-- semua resi). Mengembalikan:
-- { "waktu": _now, "mode_pesan": "simulasi"|"langsung"|"ditahan",
--   "pesan": {"unggah_ulang","ingat_unggah","vendor_belum_unggah","ingat_asli","vendor_ingat_asli"},
--   "tugas": {"cs_24j","vendor_belum_unggah","eskalasi_48j","asli_3hk"},
--   "tugas_ditutup": n,
--   "kirim_tautan": [{shipment_id, driver_id, hp, no_resi, customer, is_sample, arrival_at,
--                     saluran, idempotency_key}] }
-- Angka = baris baru pada putaran ini. kirim_tautan tidak diantre di sini (butuh token HMAC):
-- pengirim memanggil penjadwal_terbitkan_tautan lalu penjadwal_antre_tautan.
create function private.penjadwal_tick(_now timestamptz default now(), _hanya uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_mode text := private.mode_pesan();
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
  v_tautan jsonb;
begin
  -- Putaran bersamaan diproses satu per satu.
  perform pg_advisory_xact_lock(hashtext('uniair.penjadwal_tick'));

  -- Penolakan baru: pesan unggah_ulang ke sopir saat ini, sekali per review. Hanya untuk POD versi
  -- terbaru yang masih DITOLAK dan selama tautan masih bisa berlaku.
  for r in
    select pr.id as review_id, s.id, s.no_resi, s.customer, s.is_sample, d.hp,
           pr.alasan_tolak, pr.catatan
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
    if private.antre_pesan(r.id, r.hp, private.saluran_pesan(r.is_sample, v_mode), 'unggah_ulang',
                           'unggah_ulang:' || r.review_id,
                           jsonb_build_object('no_resi', r.no_resi, 'customer', r.customer,
                                              'alasan', private.label_alasan(r.alasan_tolak, r.catatan))) then
      n_ulang := n_ulang + 1;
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
    -- Resi tanpa CS: tugas CS jatuh ke peran supervisor_cs.
    v_cs_role := case when r.cs_id is null then 'supervisor_cs'::public.app_role end;

    -- remind_upload_hours sejak arrival, foto belum diunggah, tautan masih bisa berlaku.
    if r.photo_status = 'BELUM_DIUNGGAH'
       and _now >= r.arrival_at + make_interval(hours => v_remind)
       and r.arrival_at + make_interval(days => v_link_hari) > _now then
      if private.antre_pesan(r.id, r.hp, v_saluran, 'ingat_unggah', 'ingat_unggah:' || v_kunci, v_vars) then
        n_ingat := n_ingat + 1;
      end if;
    end if;

    -- cs_task_hours sejak arrival, belum DITERIMA: tugas CS; sopir vendor yang belum unggah atau
    -- ditolak: pesan ke koordinator vendor dan tugas untuk setiap pengguna vendor_koordinator.
    if r.photo_status <> 'DITERIMA' and _now >= r.arrival_at + make_interval(hours => v_cs_jam) then
      if private.buat_tugas(r.id, 'cs_24j', v_kunci, r.cs_id, v_cs_role) then
        t_cs := t_cs + 1;
      end if;
      if r.sopir_vendor is not null and r.photo_status in ('BELUM_DIUNGGAH', 'DITOLAK') then
        if private.antre_pesan(r.id, r.hp_koordinator, v_saluran, 'vendor_belum_unggah',
                               'vendor_belum_unggah:' || v_kunci, v_vars) then
          n_vendor_unggah := n_vendor_unggah + 1;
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

    -- escalate_hours sejak arrival, belum DITERIMA: eskalasi ke peran supervisor_cs dan admin_trucking.
    if r.photo_status <> 'DITERIMA' and _now >= r.arrival_at + make_interval(hours => v_esk_jam) then
      if private.buat_tugas(r.id, 'eskalasi_48j', v_kunci, null, 'supervisor_cs') then
        t_esk := t_esk + 1;
      end if;
      if private.buat_tugas(r.id, 'eskalasi_48j', v_kunci, null, 'admin_trucking') then
        t_esk := t_esk + 1;
      end if;
    end if;

    -- Lewat original_remind_workdays hari kerja tanpa kertas asli: ingatkan sopir dan koordinator.
    if r.original_status = 'BELUM_DITERIMA'
       and _now > private.batas_hari_kerja(r.arrival_at, v_ingat_hk) then
      if private.antre_pesan(r.id, r.hp, v_saluran, 'ingat_asli', 'ingat_asli:' || v_kunci, v_vars) then
        n_ingat_asli := n_ingat_asli + 1;
      end if;
      if r.sopir_vendor is not null then
        if private.antre_pesan(r.id, r.hp_koordinator, v_saluran, 'vendor_ingat_asli',
                               'vendor_ingat_asli:' || v_kunci, v_vars) then
          n_vendor_asli := n_vendor_asli + 1;
        end if;
      end if;
    end if;

    -- Lewat original_task_workdays hari kerja: tugas untuk CS dan admin_trucking.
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

  -- Penutupan otomatis (cadangan trigger shipments_tutup_tugas).
  update public.tasks t set status = 'selesai', closed_at = now()
  from public.shipments s
  where s.id = t.shipment_id
    and t.status = 'terbuka'
    and (_hanya is null or s.id = any (_hanya))
    and ((t.jenis in ('cs_24j', 'eskalasi_48j', 'vendor_belum_unggah') and s.photo_status = 'DITERIMA')
         or (t.jenis = 'asli_3hk' and s.original_status = 'DITERIMA_KANTOR'));
  get diagnostics n_tutup = row_count;

  select coalesce(jsonb_agg(to_jsonb(k) order by k.no_resi), '[]'::jsonb) into v_tautan
  from private.permintaan_tautan(_now, _hanya) k;

  return jsonb_build_object(
    'waktu', _now,
    'mode_pesan', v_mode,
    'pesan', jsonb_build_object('unggah_ulang', n_ulang, 'ingat_unggah', n_ingat,
                                'vendor_belum_unggah', n_vendor_unggah, 'ingat_asli', n_ingat_asli,
                                'vendor_ingat_asli', n_vendor_asli),
    'tugas', jsonb_build_object('cs_24j', t_cs, 'vendor_belum_unggah', t_vendor,
                                'eskalasi_48j', t_esk, 'asli_3hk', t_asli),
    'tugas_ditutup', n_tutup,
    'kirim_tautan', v_tautan);
end;
$$;

create function public.penjadwal_tick(_now timestamptz default now(), _hanya uuid[] default null)
returns jsonb
language sql security definer set search_path = '' as $$
  select private.penjadwal_tick(_now, _hanya);
$$;

-- ---------------------------------------------------------------- tautan oleh penjadwal
-- Padanan terbitkan_tautan_sopir tanpa JWT staf (service role saja): menerbitkan tautan untuk
-- permintaan kirim_tautan, atau memakai ulang tautan aktif buatan penjadwal (versi tidak naik).
-- Teraudit lewat trigger pod_upload_links_audit dengan actor_id null. Mengembalikan
-- {ok:true, link_id, versi, baru, shipment_id, driver_id, hp, no_resi, customer, is_sample,
--  arrival_at, saluran, idempotency_key} atau {ok:false, kode:'tidak_perlu'}.
create function public.penjadwal_terbitkan_tautan(_shipment_id uuid, _driver_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k record;
  l public.pod_upload_links;
  v_baru boolean := false;
begin
  perform 1 from public.shipments where id = _shipment_id for update;
  select * into k from private.permintaan_tautan(now(), array[_shipment_id]) x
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

-- Mengantre pesan tautan_sopir (kunci tautan_sopir:<shipment_id>:<driver_id>) dengan isi dari
-- templat; _tautan = URL lengkap /p/<token>. Idempoten: panggilan ulang mengembalikan baris yang
-- sama dengan baru = false. Mengembalikan {ok:true, baru, outbox_id, saluran, penerima,
-- idempotency_key} atau {ok:false, kode: tautan_tidak_valid | tidak_berlaku | pesan_tidak_diizinkan}.
create function public.penjadwal_antre_tautan(_shipment_id uuid, _driver_id uuid, _tautan text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_link uuid;
  v_saluran public.message_channel;
  v_kunci text := 'tautan_sopir:' || _shipment_id || ':' || _driver_id;
  v_hari integer := private.setting_int('link_valid_days', 7);
  v_id uuid;
begin
  if _tautan is null or _tautan !~ '^https?://[^[:space:]{}]{1,500}$' then
    return jsonb_build_object('ok', false, 'kode', 'tautan_tidak_valid');
  end if;
  select sh.id, sh.no_resi, sh.customer, sh.is_sample, sh.arrival_at, sh.photo_status,
         sh.driver_id, d.hp
  into s
  from public.shipments sh join public.drivers d on d.id = sh.driver_id
  where sh.id = _shipment_id
  for update of sh;
  if not found or s.driver_id <> _driver_id or s.photo_status = 'DITERIMA' then
    return jsonb_build_object('ok', false, 'kode', 'tidak_berlaku');
  end if;
  v_saluran := private.saluran_pesan(s.is_sample, private.mode_pesan());
  if v_saluran is null then
    return jsonb_build_object('ok', false, 'kode', 'pesan_tidak_diizinkan');
  end if;
  select id into v_link from public.pod_upload_links
  where shipment_id = _shipment_id and driver_id = _driver_id and status = 'aktif';
  if v_link is null then
    return jsonb_build_object('ok', false, 'kode', 'tidak_berlaku');
  end if;

  insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                      kejadian)
  values (_shipment_id, s.hp, v_saluran, 'tautan_sopir',
          private.isi_templat('tautan_sopir', jsonb_build_object(
            'no_resi', s.no_resi, 'customer', s.customer, 'tautan', _tautan,
            'batas', case when s.arrival_at is null
                          then format('%s hari setelah barang tiba', v_hari)
                          else private.format_wib(s.arrival_at + make_interval(days => v_hari)) end),
            v_saluran = 'simulasi'),
          v_kunci, v_kunci)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.messages_outbox where idempotency_key = v_kunci;
    return jsonb_build_object('ok', true, 'baru', false, 'outbox_id', v_id,
                              'idempotency_key', v_kunci);
  end if;
  update public.pod_upload_links set saluran = v_saluran where id = v_link;
  return jsonb_build_object('ok', true, 'baru', true, 'outbox_id', v_id, 'saluran', v_saluran,
                            'penerima', s.hp, 'idempotency_key', v_kunci);
end;
$$;

-- Untuk pengirim (Task 6): isi templat apa pun (mis. otp) dan saluran utama resi menurut mode
-- pesan saat ini (null = resi ini tidak boleh dikirimi pesan).
create function public.isi_templat_pesan(_kode text, _vars jsonb, _simulasi boolean default false)
returns text
language sql stable security definer set search_path = '' as $$
  select private.isi_templat(_kode, _vars, _simulasi);
$$;

create function public.saluran_pesan(_is_sample boolean) returns public.message_channel
language sql stable security definer set search_path = '' as $$
  select private.saluran_pesan(_is_sample, private.mode_pesan());
$$;

-- ---------------------------------------------------------------- RPC staf
-- Templat pesan: supervisor_cs atau admin. Isi 1-1000 karakter, hanya placeholder yang terdaftar
-- untuk templat itu, dan semua placeholder wajib ada.
create function public.ubah_templat_pesan(_kode text, _isi text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.message_templates;
  v_isi text := btrim(coalesce(_isi, ''));
  v_ph text;
begin
  if not private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[]) then
    raise exception 'Hanya supervisor_cs atau admin yang boleh mengubah templat pesan'
      using errcode = '42501';
  end if;
  select * into t from public.message_templates where kode = _kode for update;
  if not found then
    raise exception 'Templat pesan tidak ditemukan' using errcode = 'P0002';
  end if;
  if length(v_isi) not between 1 and 1000 then
    raise exception 'Isi templat wajib diisi (maksimal 1000 karakter)' using errcode = '22023';
  end if;
  for v_ph in select m[1] from regexp_matches(v_isi, '\{([^{}]*)\}', 'g') m loop
    if not v_ph = any (t.placeholder) then
      raise exception 'Placeholder {%} tidak dikenal untuk templat ini. Yang boleh: %', v_ph,
        (select string_agg('{' || p || '}', ', ') from unnest(t.placeholder) p)
        using errcode = '22023';
    end if;
  end loop;
  foreach v_ph in array t.wajib loop
    if position('{' || v_ph || '}' in v_isi) = 0 then
      raise exception 'Templat ini wajib memuat {%}', v_ph using errcode = '22023';
    end if;
  end loop;
  update public.message_templates set isi = v_isi, updated_at = now(), updated_by = auth.uid()
  where kode = _kode;
end;
$$;

-- Pengaturan: admin. penyedia_siap hanya bisa diubah service role (langsung ke tabel).
-- Rentang: link_valid_days 1-30, wa_fallback_minutes 1-120, remind_upload_hours/cs_task_hours/
-- escalate_hours 1-720, original_remind_workdays/original_task_workdays 1-30,
-- billing_requires_original boolean, mode_pesan "simulasi" | "langsung" (langsung hanya bila
-- penyedia_siap = true).
create function public.ubah_pengaturan(_key text, _value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_min integer;
  v_max integer;
  v_label text;
  v_text text := _value #>> '{}';
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah pengaturan' using errcode = '42501';
  end if;
  if _key = 'penyedia_siap' then
    raise exception 'Pengaturan ini diatur server setelah penyedia pesan dikonfigurasi'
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

-- Hari libur: admin. Teraudit lewat trigger holidays_audit.
create function public.tambah_hari_libur(_tanggal date, _keterangan text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ket text := btrim(coalesce(_keterangan, ''));
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah hari libur' using errcode = '42501';
  end if;
  if _tanggal is null then
    raise exception 'Isi tanggal hari libur' using errcode = '22023';
  end if;
  if length(v_ket) > 200 then
    raise exception 'Keterangan maksimal 200 karakter' using errcode = '22023';
  end if;
  insert into public.holidays (tanggal, keterangan) values (_tanggal, v_ket);
exception when unique_violation then
  raise exception 'Tanggal itu sudah ada di daftar hari libur' using errcode = '23505';
end;
$$;

create function public.hapus_hari_libur(_tanggal date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah hari libur' using errcode = '42501';
  end if;
  delete from public.holidays where tanggal = _tanggal;
  if not found then
    raise exception 'Tanggal itu tidak ada di daftar hari libur' using errcode = 'P0002';
  end if;
end;
$$;

-- Nomor HP koordinator vendor: admin. Kosong = hapus. Format sama dengan drivers.hp.
-- Mengembalikan nomor yang tersimpan (sudah dinormalkan) atau null.
create function public.atur_hp_koordinator_vendor(_vendor_id uuid, _hp text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_hp text := case when btrim(coalesce(_hp, '')) = '' then null else private.normalize_hp(_hp) end;
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah kontak vendor' using errcode = '42501';
  end if;
  if v_hp is not null and v_hp !~ '^\+628[0-9]{7,12}$' then
    raise exception 'Nomor HP koordinator bukan nomor HP Indonesia yang valid' using errcode = '22023';
  end if;
  update public.vendors set hp_koordinator = v_hp where id = _vendor_id;
  if not found then
    raise exception 'Vendor tidak ditemukan' using errcode = 'P0002';
  end if;
  return v_hp;
end;
$$;

-- ---------------------------------------------------------------- hak eksekusi
revoke execute on function private.setting_int(text, integer), private.setting_bool(text, boolean),
  private.mode_pesan(), private.saluran_pesan(boolean, text), private.kunci_waktu(timestamptz),
  private.format_wib(timestamptz), private.batas_hari_kerja(timestamptz, integer),
  private.label_alasan(public.reject_reason, text), private.isi_templat(text, jsonb, boolean),
  private.antre_pesan(uuid, text, public.message_channel, text, text, jsonb),
  private.buat_tugas(uuid, text, text, uuid, public.app_role),
  private.permintaan_tautan(timestamptz, uuid[]), private.tutup_tugas_resi(),
  private.penjadwal_tick(timestamptz, uuid[])
  from public, anon, authenticated;

-- Hanya server (Edge Function penjadwal/pengirim dengan service role).
revoke execute on function public.penjadwal_tick(timestamptz, uuid[]),
  public.penjadwal_terbitkan_tautan(uuid, uuid), public.penjadwal_antre_tautan(uuid, uuid, text),
  public.isi_templat_pesan(text, jsonb, boolean), public.saluran_pesan(boolean)
  from public, anon, authenticated;
grant execute on function public.penjadwal_tick(timestamptz, uuid[]),
  public.penjadwal_terbitkan_tautan(uuid, uuid), public.penjadwal_antre_tautan(uuid, uuid, text),
  public.isi_templat_pesan(text, jsonb, boolean), public.saluran_pesan(boolean)
  to service_role;

-- Untuk staf (peran diperiksa di dalam fungsi).
revoke execute on function public.ubah_templat_pesan(text, text), public.ubah_pengaturan(text, jsonb),
  public.tambah_hari_libur(date, text), public.hapus_hari_libur(date),
  public.atur_hp_koordinator_vendor(uuid, text)
  from public, anon;
grant execute on function public.ubah_templat_pesan(text, text), public.ubah_pengaturan(text, jsonb),
  public.tambah_hari_libur(date, text), public.hapus_hari_libur(date),
  public.atur_hp_koordinator_vendor(uuid, text)
  to authenticated;
