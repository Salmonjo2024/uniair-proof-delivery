-- Tahap 4 (perbaikan review Task 6): satu kejadian tidak boleh sampai lewat WhatsApp dan SMS.
-- Pesan WhatsApp yang sudah dicadangkan SMS dipensiunkan (gagal, "Digantikan SMS") dalam pernyataan
-- yang sama dengan pembuatan SMS-nya, dan WhatsApp yang sudah melewati wa_fallback_minutes tidak
-- pernah dikirim lagi lewat WhatsApp.
--
-- Aturan (X = setting wa_fallback_minutes):
--   pengirim_cadangan_sms: kandidat = WhatsApp yang belum terkirim, bukan baris uji (infinity), resi
--     tidak dikecualikan, belum punya '<kunci>:sms', dan
--       - status 'gagal', atau
--       - status 'antre', sudah jatuh tempo (next_attempt_at <= now(), jadi tidak sedang diklaim
--         pengirim lain) dan dibuat lebih dari X menit lalu.
--     Kandidat dikunci (FOR UPDATE SKIP LOCKED); SMS dibuat dan baris WhatsApp yang masih antre
--     dipensiunkan dalam satu pernyataan.
--   pengirim_ambil: tidak mengklaim WhatsApp yang dibuat lebih dari X menit lalu (bagian cadangan
--     SMS) maupun WhatsApp yang sudah punya '<kunci>:sms'. Selain itu sama dengan versi 20261210042000.
--   pengirim_tandai: percobaan ulang WhatsApp dijadwalkan paling lambat created_at + X; WhatsApp
--     yang sudah melewati X tidak dicoba ulang (langsung gagal, lalu dicadangkan SMS). Selain itu sama
--     dengan versi 20261210042000.

-- Baris WhatsApp lama yang sudah punya SMS cadangan tetapi masih antre.
update public.messages_outbox w
set status = 'gagal', error = 'Digantikan SMS', next_attempt_at = null
where w.saluran = 'whatsapp'
  and w.status = 'antre'
  and w.next_attempt_at is distinct from 'infinity'::timestamptz
  and exists (select 1 from public.messages_outbox x where x.idempotency_key = w.idempotency_key || ':sms');

create or replace function public.pengirim_cadangan_sms() returns integer
language sql security definer set search_path = '' as $$
  with kandidat as (
    select m.id, m.shipment_id, m.penerima, m.templat, m.isi, m.idempotency_key, m.kejadian
    from public.messages_outbox m
    where m.saluran = 'whatsapp'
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
                                        kejadian, next_attempt_at)
    select k.shipment_id, k.penerima, 'sms', k.templat, k.isi, k.idempotency_key || ':sms',
           coalesce(k.kejadian, k.idempotency_key), now()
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

create or replace function public.pengirim_ambil(_batas integer default 50)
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
            m.upaya, d.is_sample, private.mode_pesan();
$$;

create or replace function public.pengirim_tandai(_id uuid, _ok boolean, _error text default null,
                                                  _ulang_detik integer default null)
returns void
language sql security definer set search_path = '' as $$
  with x as (
    select m.id,
           _ulang_detik is not null and m.upaya < 5
             and not (m.saluran = 'whatsapp' and m.created_at + make_interval(
                        mins => private.setting_int('wa_fallback_minutes', 10)) <= now()) as ulang,
           case
             when m.saluran = 'whatsapp' then least(
               now() + make_interval(secs => greatest(coalesce(_ulang_detik, 0), 60)),
               m.created_at + make_interval(mins => private.setting_int('wa_fallback_minutes', 10)))
             else now() + make_interval(secs => greatest(coalesce(_ulang_detik, 0), 60))
           end as nanti
    from public.messages_outbox m
    where m.id = _id
  )
  update public.messages_outbox m
  set status = case when _ok then 'terkirim' when x.ulang then 'antre' else 'gagal' end::public.message_status,
      sent_at = case when _ok then now() end,
      error = case when _ok then null else left(coalesce(_error, 'Gagal mengirim'), 500) end,
      next_attempt_at = case when not _ok and x.ulang then x.nanti end
  from x
  where m.id = x.id and m.status = 'antre';
$$;
