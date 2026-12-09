-- Tahap 3: pod_staf_izin mendapat aksi 'lihat' untuk pod-staf?aksi=foto dengan {shipment_id}
-- (riwayat versi), agar hak lihat resi tanpa POD diperiksa di database, bukan di Edge Function.
--   'lihat'  : staf internal yang boleh melihat resi (sama dengan RLS pods).
--   'bukti'  : bukti pengganti cap; cs pemilik resi, supervisor_cs, atau admin.
--   'unggah' : foto atas nama sopir; cs pemilik resi, admin_trucking, atau admin. Resi harus masih
--              menerima kiriman, dan _kiriman tidak boleh milik POD yang sudah tercatat (foto versi
--              lama tidak boleh ditimpa).
-- Melempar 42501 bila tidak berhak (juga untuk resi yang tidak ada, agar keberadaan resi tidak
-- bocor), 22023 bila resi tidak menerima kiriman.
create or replace function public.pod_staf_izin(_aksi text, _shipment_id uuid, _kiriman uuid default null)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shipments;
begin
  select * into s from public.shipments where id = _shipment_id;
  if _aksi = 'lihat' then
    if s.id is null or not (private.is_internal_staff() and private.can_see_shipment(s.id)) then
      raise exception 'Anda tidak berhak melihat foto POD resi ini' using errcode = '42501';
    end if;
  elsif _aksi = 'bukti' then
    if s.id is null
       or not (private.has_any_role(array['admin', 'supervisor_cs']::public.app_role[])
               or (private.has_role('cs') and s.cs_id = auth.uid())) then
      raise exception 'Anda tidak berhak mengunggah bukti untuk resi ini' using errcode = '42501';
    end if;
  elsif _aksi = 'unggah' then
    if s.id is null
       or not (private.has_any_role(array['admin', 'admin_trucking']::public.app_role[])
               or (private.has_role('cs') and s.cs_id = auth.uid())) then
      raise exception 'Anda tidak berhak mengunggah POD atas nama sopir untuk resi ini'
        using errcode = '42501';
    end if;
    if s.photo_status not in ('BELUM_DIUNGGAH', 'DITOLAK') then
      raise exception 'POD untuk resi ini sudah terkirim dan sedang diperiksa CS'
        using errcode = '22023';
    end if;
    if _kiriman is null or exists (select 1 from public.pods p
                                    where p.client_submission_id = _kiriman) then
      raise exception 'Kiriman tidak valid' using errcode = '22023';
    end if;
  else
    raise exception 'Aksi tidak dikenal' using errcode = '22023';
  end if;
end;
$$;
