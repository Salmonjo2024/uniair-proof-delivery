-- Tahap 4 (perbaikan): validasi _tautan di penjadwal_antre_tautan memakai pengulangan {1,500},
-- padahal batas pengulangan regex Postgres 255 (galat 2201B). Panjang kini dicek terpisah (maks 500).
-- Selain itu sama dengan versi 20261210040000. Hak eksekusi tetap (create or replace).

create or replace function public.penjadwal_antre_tautan(_shipment_id uuid, _driver_id uuid, _tautan text)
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
  if _tautan is null or length(_tautan) > 500 or _tautan !~ '^https?://[^[:space:]{}]+$' then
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
