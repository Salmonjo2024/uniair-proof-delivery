-- Tahap 4 (Task 6): pengirim pesan dan penjadwal terjadwal.
--
-- 1. pg_cron + pg_net: job 'uniair-penjadwal' tiap 5 menit memanggil Edge Function penjadwal dengan
--    header Authorization: Bearer <rahasia>. Rahasia dibaca saat job berjalan dari Supabase Vault
--    (vault.decrypted_secrets, nama 'penjadwal_secret'). Nilainya dimasukkan ke Vault lewat perintah
--    terpisah, tidak pernah ditulis di berkas migrasi; Edge Function memakai nilai yang sama dari
--    secret PENJADWAL_SECRET.
-- 2. Fungsi pengirim (service role saja), dipakai Edge Function penjadwal dan sopir (OTP):
--    pengirim_ambil      : mengklaim pesan status 'antre' dan next_attempt_at <= now() (baris
--                          next_attempt_at = 'infinity' dari putaran uji tidak pernah terambil).
--                          Klaim = upaya + 1 dan next_attempt_at = now() + 5 menit (sewa), dengan
--                          FOR UPDATE SKIP LOCKED sehingga dua pemanggilan bersamaan tidak mengirim
--                          pesan yang sama.
--    pengirim_tandai     : mencatat hasil kirim (terkirim + sent_at, atau gagal + error, atau antre
--                          lagi untuk dicoba ulang, paling banyak 5 upaya).
--    pengirim_cadangan_sms: pesan WhatsApp yang belum terkirim setelah wa_fallback_minutes (atau yang
--                          sudah pasti gagal) mendapat satu pesan SMS dengan idempotency_key
--                          '<kunci asal>:sms' dan kejadian yang sama. Tepat satu kali lewat kunci unik.
-- 3. Pengecualian resi uji dari putaran global: uji otomatis yang memakai _hanya mendaftarkan awalan
--    no_resi-nya (hanya awalan RS-CONTOH-UJI-) agar putaran cron sungguhan (tanpa _hanya) dan
--    pengirim tidak menyentuh resi uji itu selama uji berjalan. Tabel kosong = tanpa pengecualian.
-- 4. penjadwal_jadwal: status job cron dan keberadaan rahasia Vault (tanpa nilai), untuk uji.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------- pengecualian resi uji
create table public.penjadwal_kecuali_uji (
  awalan text primary key check (awalan ~ '^RS-CONTOH-UJI-[A-Za-z0-9-]{1,60}$'),
  created_at timestamptz not null default now()
);
alter table public.penjadwal_kecuali_uji enable row level security;
revoke all on public.penjadwal_kecuali_uji from anon, authenticated;
create trigger penjadwal_kecuali_uji_audit after insert or update or delete
  on public.penjadwal_kecuali_uji
  for each row execute function private.audit_row();

create function private.resi_dikecualikan(_shipment_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.shipments s
    join public.penjadwal_kecuali_uji k on left(s.no_resi, length(k.awalan)) = k.awalan
    where s.id = _shipment_id);
$$;

-- Putaran global (tanpa _hanya dan tanpa penimpaan uji) melewati resi uji yang terdaftar di
-- penjadwal_kecuali_uji. Selain itu sama dengan versi 20261210041500.
create or replace function public.penjadwal_tick(_now timestamptz default now(),
                                                 _hanya uuid[] default null,
                                                 _mode text default null,
                                                 _langsung_sejak timestamptz default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if _hanya is null and _mode is null and _langsung_sejak is null
     and exists (select 1 from public.penjadwal_kecuali_uji) then
    _hanya := array(
      select s.id from public.shipments s
      where not exists (select 1 from public.penjadwal_kecuali_uji k
                        where left(s.no_resi, length(k.awalan)) = k.awalan));
  end if;
  return private.penjadwal_tick(_now, _hanya, _mode, _langsung_sejak);
end;
$$;

-- ---------------------------------------------------------------- pengirim
create index messages_outbox_wa_belum_idx on public.messages_outbox (created_at)
  where saluran = 'whatsapp' and status <> 'terkirim';

-- Mengklaim paling banyak _batas pesan yang siap dikirim. mode = mode pesan efektif saat ini
-- (adapter memakainya untuk memutuskan boleh mengirim atau tidak). is_sample false bila resi sudah
-- tidak ada (adapter simulasi menolaknya).
create function public.pengirim_ambil(_batas integer default 50)
returns table (id uuid, shipment_id uuid, penerima text, saluran public.message_channel,
               templat text, isi text, idempotency_key text, upaya integer, is_sample boolean,
               mode text)
language sql security definer set search_path = '' as $$
  update public.messages_outbox m
  set status = 'gagal', error = coalesce(m.error, 'Batas percobaan kirim habis'), next_attempt_at = null
  where m.status = 'antre' and m.next_attempt_at <= now() and m.upaya >= 5;

  with dipilih as (
    select m.id, coalesce(s.is_sample, false) as is_sample
    from public.messages_outbox m
    left join public.shipments s on s.id = m.shipment_id
    where m.status = 'antre'
      and m.next_attempt_at <= now()
      and not private.resi_dikecualikan(m.shipment_id)
    order by m.next_attempt_at, m.created_at
    limit greatest(1, least(coalesce(_batas, 50), 200))
    for update of m skip locked
  )
  update public.messages_outbox m
  set upaya = m.upaya + 1, next_attempt_at = now() + interval '5 minutes'
  from dipilih d
  where m.id = d.id
  returning m.id, m.shipment_id, m.penerima, m.saluran, m.templat, m.isi, m.idempotency_key,
            m.upaya, d.is_sample, private.mode_pesan();
$$;

-- Mencatat hasil kirim satu pesan yang sedang diklaim (status masih 'antre').
-- _ok: terkirim, sent_at = now(). Gagal dengan _ulang_detik (dan upaya < 5): tetap antre dan dicoba
-- lagi setelah _ulang_detik (minimal 60). Selain itu: gagal dengan error (maksimal 500 karakter).
create function public.pengirim_tandai(_id uuid, _ok boolean, _error text default null,
                                       _ulang_detik integer default null)
returns void
language sql security definer set search_path = '' as $$
  update public.messages_outbox
  set status = case
                 when _ok then 'terkirim'
                 when _ulang_detik is not null and upaya < 5 then 'antre'
                 else 'gagal'
               end::public.message_status,
      sent_at = case when _ok then now() end,
      error = case when _ok then null else left(coalesce(_error, 'Gagal mengirim'), 500) end,
      next_attempt_at = case
                          when not _ok and _ulang_detik is not null and upaya < 5
                            then now() + make_interval(secs => greatest(_ulang_detik, 60))
                        end
  where id = _id and status = 'antre';
$$;

-- Cadangan SMS. WhatsApp "belum terkirim dalam wa_fallback_minutes" = status bukan 'terkirim' dan
-- dibuat lebih dari wa_fallback_minutes lalu; pesan WhatsApp yang sudah 'gagal' tidak akan terkirim
-- lagi sehingga langsung dicadangkan. Baris uji (next_attempt_at = 'infinity') dan resi uji yang
-- dikecualikan dilewati. Mengembalikan jumlah pesan SMS baru.
create function public.pengirim_cadangan_sms() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  insert into public.messages_outbox (shipment_id, penerima, saluran, templat, isi, idempotency_key,
                                      kejadian, next_attempt_at)
  select m.shipment_id, m.penerima, 'sms', m.templat, m.isi, m.idempotency_key || ':sms',
         coalesce(m.kejadian, m.idempotency_key), now()
  from public.messages_outbox m
  where m.saluran = 'whatsapp'
    and m.status <> 'terkirim'
    and m.next_attempt_at is distinct from 'infinity'::timestamptz
    and (m.status = 'gagal'
         or m.created_at <= now() - make_interval(mins => private.setting_int('wa_fallback_minutes', 10)))
    and not private.resi_dikecualikan(m.shipment_id)
    and not exists (select 1 from public.messages_outbox x
                    where x.idempotency_key = m.idempotency_key || ':sms')
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Status job cron penjadwal dan keberadaan rahasia Vault (tanpa nilainya).
create function public.penjadwal_jadwal()
returns table (jobname text, schedule text, active boolean, command text, rahasia_ada boolean)
language sql stable security definer set search_path = '' as $$
  select j.jobname::text, j.schedule, j.active, j.command,
         exists (select 1 from vault.secrets v where v.name = 'penjadwal_secret')
  from cron.job j
  where j.jobname = 'uniair-penjadwal';
$$;

-- ---------------------------------------------------------------- hak eksekusi
revoke execute on function private.resi_dikecualikan(uuid) from public, anon, authenticated;

revoke execute on function public.pengirim_ambil(integer),
  public.pengirim_tandai(uuid, boolean, text, integer), public.pengirim_cadangan_sms(),
  public.penjadwal_jadwal()
  from public, anon, authenticated;
grant execute on function public.pengirim_ambil(integer),
  public.pengirim_tandai(uuid, boolean, text, integer), public.pengirim_cadangan_sms(),
  public.penjadwal_jadwal()
  to service_role;

-- ---------------------------------------------------------------- jadwal
-- Rahasia 'penjadwal_secret' harus sudah ada di Vault (lihat kepala berkas). Bila belum ada, header
-- Authorization kosong dan penjadwal menolak dengan 401.
select cron.schedule(
  'uniair-penjadwal',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://gnqzneoetfwjdekwobgk.supabase.co/functions/v1/penjadwal',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'penjadwal_secret'), '')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $cron$
);
