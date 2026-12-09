-- Tahap 1: fondasi data, peran, Row Level Security, impor resi, dan audit.
-- Prinsip: klien hanya SELECT lewat RLS; semua perubahan lewat fungsi SECURITY DEFINER
-- yang memeriksa peran di public.user_roles.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- enum
create type public.app_role as enum ('admin', 'supervisor_cs', 'cs', 'admin_trucking', 'vendor_koordinator');
create type public.photo_status as enum ('BELUM_DIUNGGAH', 'MENUNGGU_VERIFIKASI', 'DITERIMA', 'DITOLAK');
create type public.original_status as enum ('BELUM_DITERIMA', 'DITERIMA_KANTOR');
create type public.reject_reason as enum ('buram', 'halaman_kurang', 'tanpa_tanda_tangan', 'tanpa_cap', 'resi_salah', 'lainnya');
create type public.exception_status as enum ('diajukan', 'disetujui', 'ditolak');
create type public.link_status as enum ('aktif', 'dicabut', 'kedaluwarsa', 'selesai');
create type public.upload_source as enum ('kamera', 'galeri', 'atas_nama_sopir');
create type public.message_channel as enum ('simulasi', 'whatsapp', 'sms');
create type public.message_status as enum ('antre', 'terkirim', 'gagal');

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- tabel master
create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  nama text not null check (length(btrim(nama)) between 1 and 120),
  aktif boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index vendors_nama_key on public.vendors (lower(btrim(nama)));

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nama text not null default '',
  vendor_id uuid references public.vendors (id),
  created_at timestamptz not null default now()
);
create unique index profiles_email_key on public.profiles (lower(email));

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

create table public.drivers (
  id uuid primary key default gen_random_uuid(),
  nama text not null check (length(btrim(nama)) between 1 and 120),
  hp text not null unique check (hp ~ '^\+628[0-9]{7,12}$'),
  vendor_id uuid references public.vendors (id),
  aktif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drivers_vendor_idx on public.drivers (vendor_id);
create trigger drivers_touch before update on public.drivers
  for each row execute function private.touch_updated_at();

create table public.shipments (
  id uuid primary key default gen_random_uuid(),
  no_resi text not null unique check (no_resi ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$'),
  no_ti text check (no_ti is null or length(no_ti) <= 64),
  no_job text check (no_job is null or length(no_job) <= 64),
  customer text not null check (length(btrim(customer)) between 1 and 200),
  alamat text not null check (length(btrim(alamat)) between 1 and 500),
  jumlah_koli integer not null check (jumlah_koli between 1 and 100000),
  driver_id uuid references public.drivers (id),
  vendor_id uuid references public.vendors (id),
  cs_id uuid references public.profiles (id),
  arrival_at timestamptz,
  photo_status public.photo_status not null default 'BELUM_DIUNGGAH',
  original_status public.original_status not null default 'BELUM_DITERIMA',
  is_sample boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index shipments_cs_idx on public.shipments (cs_id);
create index shipments_vendor_idx on public.shipments (vendor_id);
create index shipments_driver_idx on public.shipments (driver_id);
create trigger shipments_touch before update on public.shipments
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------- tabel POD (dipakai Tahap 2-4)
create table public.pod_upload_links (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  driver_id uuid not null references public.drivers (id),
  versi integer not null default 1 check (versi >= 1),
  status public.link_status not null default 'aktif',
  saluran public.message_channel,
  expires_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id)
);
create unique index pod_upload_links_one_active on public.pod_upload_links (shipment_id) where status = 'aktif';

create table public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.pod_upload_links (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index otp_challenges_link_idx on public.otp_challenges (link_id, created_at);

create table public.driver_sessions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.pod_upload_links (id) on delete cascade,
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.pods (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null references public.shipments (id) on delete cascade,
  link_id uuid references public.pod_upload_links (id),
  versi integer not null check (versi >= 1),
  client_submission_id uuid not null unique,
  nama_penerima text not null check (length(btrim(nama_penerima)) between 1 and 120),
  catatan text check (catatan is null or length(catatan) <= 1000),
  cap_tidak_tersedia boolean not null default false,
  alasan_tanpa_cap text check (alasan_tanpa_cap is null or length(alasan_tanpa_cap) <= 500),
  sumber public.upload_source not null,
  lokasi jsonb,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid references auth.users (id),
  status public.photo_status not null default 'MENUNGGU_VERIFIKASI',
  unique (shipment_id, versi)
);

create table public.pod_files (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references public.pods (id) on delete cascade,
  halaman integer not null check (halaman between 1 and 10),
  storage_path text not null unique,
  ukuran integer not null check (ukuran > 0),
  mime text not null,
  sumber public.upload_source not null,
  created_at timestamptz not null default now(),
  unique (pod_id, halaman)
);

create table public.pod_reviews (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references public.pods (id) on delete cascade,
  reviewer_id uuid not null references auth.users (id),
  keputusan text not null check (keputusan in ('terima', 'tolak')),
  checklist jsonb not null default '{}'::jsonb,
  alasan_tolak public.reject_reason,
  catatan text check (catatan is null or length(catatan) <= 1000),
  exception_id uuid,
  created_at timestamptz not null default now()
);

create table public.stamp_exceptions (
  id uuid primary key default gen_random_uuid(),
  pod_id uuid not null references public.pods (id) on delete cascade,
  diajukan_oleh uuid not null references auth.users (id),
  alasan text not null check (length(btrim(alasan)) between 1 and 1000),
  bukti_path text,
  status public.exception_status not null default 'diajukan',
  diputuskan_oleh uuid references auth.users (id),
  diputuskan_at timestamptz,
  catatan_keputusan text,
  created_at timestamptz not null default now(),
  check (diputuskan_oleh is null or diputuskan_oleh <> diajukan_oleh)
);
alter table public.pod_reviews
  add constraint pod_reviews_exception_fk foreign key (exception_id) references public.stamp_exceptions (id);

create table public.pod_originals (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid not null unique references public.shipments (id) on delete cascade,
  diterima_at timestamptz not null,
  penerima text not null check (length(btrim(penerima)) between 1 and 120),
  cocok_dengan_foto boolean not null,
  dicatat_oleh uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.messages_outbox (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid references public.shipments (id) on delete set null,
  penerima text not null,
  saluran public.message_channel not null,
  templat text not null,
  isi text not null,
  status public.message_status not null default 'antre',
  idempotency_key text not null unique,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  shipment_id uuid references public.shipments (id) on delete cascade,
  jenis text not null,
  assigned_role public.app_role,
  assigned_user uuid references auth.users (id),
  status text not null default 'terbuka' check (status in ('terbuka', 'selesai')),
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.holidays (
  tanggal date primary key,
  keterangan text not null default ''
);

create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
insert into public.settings (key, value) values
  ('link_valid_days', '7'),
  ('wa_fallback_minutes', '10'),
  ('remind_upload_hours', '2'),
  ('cs_task_hours', '24'),
  ('escalate_hours', '48'),
  ('original_remind_workdays', '2'),
  ('original_task_workdays', '3'),
  ('billing_requires_original', 'true');

create table public.rate_limits (
  kunci text not null,
  jendela timestamptz not null,
  jumlah integer not null default 0,
  primary key (kunci, jendela)
);

-- ---------------------------------------------------------------- audit (hanya bisa ditambah)
create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_link_id uuid,
  aksi text not null,
  entitas text not null,
  entitas_id text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_entitas_idx on public.audit_logs (entitas, entitas_id);

create function private.block_audit_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_logs hanya bisa ditambah' using errcode = '42501';
end;
$$;
create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function private.block_audit_change();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.block_audit_change();

create function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
begin
  insert into public.audit_logs (actor_id, aksi, entitas, entitas_id, data)
  values (
    auth.uid(),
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

do $$
declare t text;
begin
  foreach t in array array['vendors', 'user_roles', 'drivers', 'shipments', 'pod_upload_links', 'pods',
                           'pod_files', 'pod_reviews', 'stamp_exceptions', 'pod_originals', 'holidays', 'settings']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function private.audit_row()', t || '_audit', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- profil otomatis dari auth.users
create function private.handle_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, nama)
  values (new.id, coalesce(new.email, ''),
          coalesce(new.raw_user_meta_data ->> 'nama', new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_auth_user();
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row execute function private.handle_auth_user();

-- ---------------------------------------------------------------- fungsi peran
create function private.has_role(_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = _role);
$$;

create function private.has_any_role(_roles public.app_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = any (_roles));
$$;

create function private.is_internal_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.has_any_role(array['admin', 'supervisor_cs', 'cs', 'admin_trucking']::public.app_role[]);
$$;

create function private.my_vendor_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.vendor_id from public.profiles p
  where p.id = auth.uid() and private.has_role('vendor_koordinator');
$$;

create function private.can_see_shipment(_shipment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.shipments s
    where s.id = _shipment_id
      and (
        private.has_any_role(array['admin', 'supervisor_cs', 'admin_trucking']::public.app_role[])
        or (s.cs_id = auth.uid() and private.has_role('cs'))
        or (s.vendor_id is not null and s.vendor_id = private.my_vendor_id())
      )
  );
$$;

-- ---------------------------------------------------------------- hak akses tabel
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

alter table public.vendors enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.drivers enable row level security;
alter table public.shipments enable row level security;
alter table public.pod_upload_links enable row level security;
alter table public.otp_challenges enable row level security;
alter table public.driver_sessions enable row level security;
alter table public.pods enable row level security;
alter table public.pod_files enable row level security;
alter table public.pod_reviews enable row level security;
alter table public.stamp_exceptions enable row level security;
alter table public.pod_originals enable row level security;
alter table public.messages_outbox enable row level security;
alter table public.tasks enable row level security;
alter table public.holidays enable row level security;
alter table public.settings enable row level security;
alter table public.rate_limits enable row level security;
alter table public.audit_logs enable row level security;

grant select on public.vendors, public.profiles, public.user_roles, public.drivers, public.shipments,
  public.pod_upload_links, public.pods, public.pod_files, public.pod_reviews, public.stamp_exceptions,
  public.pod_originals, public.messages_outbox, public.tasks, public.holidays, public.settings,
  public.audit_logs
  to authenticated;

create policy vendors_select on public.vendors for select to authenticated
  using (private.is_internal_staff() or id = private.my_vendor_id());

create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.is_internal_staff());

create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or private.has_role('admin'));

create policy drivers_select on public.drivers for select to authenticated
  using (
    private.has_any_role(array['admin', 'supervisor_cs', 'admin_trucking']::public.app_role[])
    or (vendor_id is not null and vendor_id = private.my_vendor_id())
    or (private.has_role('cs') and exists (
          select 1 from public.shipments s where s.driver_id = drivers.id and s.cs_id = (select auth.uid())))
  );

create policy shipments_select on public.shipments for select to authenticated
  using (
    private.has_any_role(array['admin', 'supervisor_cs', 'admin_trucking']::public.app_role[])
    or (cs_id = (select auth.uid()) and private.has_role('cs'))
    or (vendor_id is not null and vendor_id = private.my_vendor_id())
  );

create policy pod_upload_links_select on public.pod_upload_links for select to authenticated
  using (private.can_see_shipment(shipment_id));

create policy pods_select on public.pods for select to authenticated
  using (private.is_internal_staff() and private.can_see_shipment(shipment_id));

create policy pod_files_select on public.pod_files for select to authenticated
  using (exists (select 1 from public.pods p where p.id = pod_files.pod_id
                 and private.is_internal_staff() and private.can_see_shipment(p.shipment_id)));

create policy pod_reviews_select on public.pod_reviews for select to authenticated
  using (exists (select 1 from public.pods p where p.id = pod_reviews.pod_id
                 and private.is_internal_staff() and private.can_see_shipment(p.shipment_id)));

create policy stamp_exceptions_select on public.stamp_exceptions for select to authenticated
  using (exists (select 1 from public.pods p where p.id = stamp_exceptions.pod_id
                 and private.is_internal_staff() and private.can_see_shipment(p.shipment_id)));

create policy pod_originals_select on public.pod_originals for select to authenticated
  using (private.can_see_shipment(shipment_id));

create policy messages_outbox_select on public.messages_outbox for select to authenticated
  using (private.has_role('admin'));

create policy tasks_select on public.tasks for select to authenticated
  using (
    private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[])
    or assigned_user = (select auth.uid())
    or (assigned_user is null and assigned_role is not null and private.has_role(assigned_role))
  );

create policy holidays_select on public.holidays for select to authenticated
  using (private.is_internal_staff());

create policy settings_select on public.settings for select to authenticated
  using (private.is_internal_staff());

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[]));

-- otp_challenges, driver_sessions, rate_limits: tanpa policy dan tanpa grant (hanya service role).

-- ---------------------------------------------------------------- validasi baris resi
create function private.normalize_hp(_hp text) returns text
language sql immutable set search_path = '' as $$
  select case
    when d = '' then null
    when d like '62%' then '+' || d
    when d like '0%' then '+62' || substr(d, 2)
    when d like '8%' then '+62' || d
    else '+' || d
  end
  from (select regexp_replace(coalesce(_hp, ''), '[^0-9]', '', 'g') as d) x;
$$;

-- Waktu tanpa zona dibaca sebagai Asia/Jakarta. Format: YYYY-MM-DD HH:MI[:SS],
-- ISO dengan zona, atau DD/MM/YYYY HH:MI[:SS].
create function private.parse_arrival(_value text) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  v text := btrim(coalesce(_value, ''));
begin
  if v = '' then
    return null;
  end if;
  if v ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)$' then
    return v::timestamptz;
  end if;
  if v ~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$' then
    return replace(v, 'T', ' ')::timestamp at time zone 'Asia/Jakarta';
  end if;
  if v ~ '^\d{2}/\d{2}/\d{4} \d{2}:\d{2}(:\d{2})?$' then
    return regexp_replace(v, '^(\d{2})/(\d{2})/(\d{4}) ', '\3-\2-\1 ')::timestamp at time zone 'Asia/Jakarta';
  end if;
  raise exception 'format';
end;
$$;

create function private.apply_shipment_row(_r jsonb, _baris integer, _dry_run boolean, _allow_update boolean)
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

    -- Aturan bisnis 1: ganti sopir mencabut tautan lama.
    if v_driver_id is not null and v_existing.driver_id is distinct from v_driver_id then
      update public.pod_upload_links
      set status = 'dicabut', revoked_at = now(), revoked_by = auth.uid()
      where shipment_id = v_existing.id and status = 'aktif';
    end if;
  end if;

  return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', v_aksi);
exception when others then
  return jsonb_build_object('baris', _baris, 'no_resi', v_resi, 'aksi', 'gagal',
                            'alasan', 'Baris tidak dapat disimpan: ' || sqlerrm);
end;
$$;

-- ---------------------------------------------------------------- RPC untuk klien
create function public.import_shipments(_rows jsonb, _dry_run boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_item jsonb;
  v_idx integer := 0;
  v_baris integer;
  v_resi text;
  v_seen text[] := '{}';
  v_res jsonb;
  v_results jsonb := '[]'::jsonb;
  v_baru integer := 0;
  v_perbarui integer := 0;
  v_gagal integer := 0;
begin
  if not private.has_any_role(array['admin', 'admin_trucking']::public.app_role[]) then
    raise exception 'Hanya admin atau admin_trucking yang boleh mengimpor resi' using errcode = '42501';
  end if;
  if jsonb_typeof(_rows) is distinct from 'array' then
    raise exception 'Data impor harus berupa daftar baris' using errcode = '22023';
  end if;
  if jsonb_array_length(_rows) = 0 then
    raise exception 'File tidak berisi baris data' using errcode = '22023';
  end if;
  if jsonb_array_length(_rows) > 2000 then
    raise exception 'Maksimal 2000 baris per impor' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(_rows) loop
    v_idx := v_idx + 1;
    v_baris := coalesce(nullif(v_item ->> '_baris', '')::integer, v_idx);
    v_resi := btrim(coalesce(v_item ->> 'no_resi', ''));
    if v_resi <> '' and v_resi = any (v_seen) then
      v_res := jsonb_build_object('baris', v_baris, 'no_resi', v_resi, 'aksi', 'gagal',
                                  'alasan', 'No resi muncul lebih dari sekali di file');
    else
      if v_resi <> '' then
        v_seen := v_seen || v_resi;
      end if;
      v_res := private.apply_shipment_row(v_item, v_baris, _dry_run, true);
    end if;
    case v_res ->> 'aksi'
      when 'baru' then v_baru := v_baru + 1;
      when 'perbarui' then v_perbarui := v_perbarui + 1;
      else v_gagal := v_gagal + 1;
    end case;
    v_results := v_results || jsonb_build_array(v_res);
  end loop;

  if not _dry_run then
    insert into public.audit_logs (actor_id, aksi, entitas, data)
    values (auth.uid(), 'impor_resi', 'shipments',
            jsonb_build_object('baru', v_baru, 'perbarui', v_perbarui, 'gagal', v_gagal,
                               'total', jsonb_array_length(_rows)));
  end if;

  return jsonb_build_object('dry_run', _dry_run, 'baru', v_baru, 'perbarui', v_perbarui,
                            'gagal', v_gagal, 'baris', v_results);
end;
$$;

create function public.create_shipment(_row jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_res jsonb;
  v_id uuid;
begin
  if not private.has_any_role(array['admin', 'admin_trucking']::public.app_role[]) then
    raise exception 'Hanya admin atau admin_trucking yang boleh menambah resi' using errcode = '42501';
  end if;
  v_res := private.apply_shipment_row(_row, 1, false, false);
  if v_res ->> 'aksi' = 'gagal' then
    raise exception '%', v_res ->> 'alasan' using errcode = '22023';
  end if;
  select id into v_id from public.shipments where no_resi = v_res ->> 'no_resi';
  return v_id;
end;
$$;

create function public.mark_arrived(_shipment_id uuid, _arrival_at timestamptz default null)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_at timestamptz := coalesce(_arrival_at, now());
begin
  if not private.has_any_role(array['admin', 'admin_trucking']::public.app_role[]) then
    raise exception 'Hanya admin atau admin_trucking yang boleh menandai tiba' using errcode = '42501';
  end if;
  if v_at > now() + interval '5 minutes' then
    raise exception 'Waktu tiba tidak boleh di masa depan' using errcode = '22023';
  end if;
  update public.shipments set arrival_at = v_at
  where id = _shipment_id and arrival_at is null;
  if not found then
    if exists (select 1 from public.shipments where id = _shipment_id) then
      raise exception 'Resi sudah ditandai tiba' using errcode = '22023';
    end if;
    raise exception 'Resi tidak ditemukan' using errcode = 'P0002';
  end if;
  return v_at;
end;
$$;

create function public.create_vendor(_nama text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh menambah vendor' using errcode = '42501';
  end if;
  insert into public.vendors (nama) values (btrim(_nama)) returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'Vendor dengan nama itu sudah ada' using errcode = '23505';
end;
$$;

create function public.set_user_role(_user_id uuid, _role public.app_role, _grant boolean)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengubah peran' using errcode = '42501';
  end if;
  if not _grant and _role = 'admin' and _user_id = auth.uid() then
    raise exception 'Admin tidak boleh mencabut peran admin miliknya sendiri' using errcode = '42501';
  end if;
  if _grant then
    insert into public.user_roles (user_id, role) values (_user_id, _role)
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles where user_id = _user_id and role = _role;
  end if;
end;
$$;

create function public.set_user_vendor(_user_id uuid, _vendor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('admin') then
    raise exception 'Hanya admin yang boleh mengatur vendor pengguna' using errcode = '42501';
  end if;
  update public.profiles set vendor_id = _vendor_id where id = _user_id;
  if not found then
    raise exception 'Pengguna tidak ditemukan' using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------- hak eksekusi fungsi
revoke execute on all functions in schema private from public, anon;
grant execute on function private.has_role(public.app_role), private.has_any_role(public.app_role[]),
  private.is_internal_staff(), private.my_vendor_id(), private.can_see_shipment(uuid)
  to authenticated;

revoke execute on function public.import_shipments(jsonb, boolean), public.create_shipment(jsonb),
  public.mark_arrived(uuid, timestamptz), public.create_vendor(text),
  public.set_user_role(uuid, public.app_role, boolean), public.set_user_vendor(uuid, uuid)
  from public, anon;
grant execute on function public.import_shipments(jsonb, boolean), public.create_shipment(jsonb),
  public.mark_arrived(uuid, timestamptz), public.create_vendor(text),
  public.set_user_role(uuid, public.app_role, boolean), public.set_user_vendor(uuid, uuid)
  to authenticated;
