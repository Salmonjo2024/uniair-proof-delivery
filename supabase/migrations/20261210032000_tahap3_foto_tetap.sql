-- Tahap 3 (perbaikan review Task 2): aturan bisnis 8 ditegakkan di lapisan storage.
-- Foto POD yang sudah tercatat di pod_files dan bukti pengecualian cap di stamp_exceptions tidak
-- boleh ditimpa, dipindah, atau dihapus lewat Storage API, oleh siapa pun (termasuk service role
-- Edge Function sopir dan pod-staf yang memakai upsert). Unggah ulang halaman yang belum tercatat
-- tetap boleh (upsert sebelum kirim). Objek baru boleh dihapus setelah barisnya hilang (misalnya
-- resi uji dihapus, pods/pod_files ikut terhapus lewat cascade).

create function private.lindungi_foto_pod() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and new.bucket_id = old.bucket_id
     and new.name = old.name
     and new.version is not distinct from old.version
     and new.metadata is not distinct from old.metadata then
    -- Perubahan kolom lain (updated_at, last_accessed_at, dll.) tidak mengubah isi foto.
    return new;
  end if;
  if exists (select 1 from public.pod_files f where f.storage_path = old.name)
     or exists (select 1 from public.stamp_exceptions e where e.bukti_path = old.name) then
    raise exception 'Foto POD yang sudah tercatat tidak boleh ditimpa atau dihapus'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke execute on function private.lindungi_foto_pod() from public, anon, authenticated, service_role;

create trigger pod_photos_lindungi_tercatat
  before update or delete on storage.objects
  for each row when (old.bucket_id = 'pod-photos')
  execute function private.lindungi_foto_pod();

create index if not exists stamp_exceptions_bukti_idx on public.stamp_exceptions (bukti_path);

-- pod_staf_izin: resi yang sudah tidak menerima kiriman dan kiriman yang sudah tercatat kini
-- memakai SQLSTATE PT409 (PostgREST: HTTP 409), dipetakan Edge Function pod-staf ke kode
-- sudah_terkirim, sama dengan kontrak klien sopir. Selain itu sama dengan versi 20261210031100.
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
    if _kiriman is null then
      raise exception 'Kiriman tidak valid' using errcode = '22023';
    end if;
    if s.photo_status not in ('BELUM_DIUNGGAH', 'DITOLAK')
       or exists (select 1 from public.pods p where p.client_submission_id = _kiriman) then
      raise exception 'POD untuk resi ini sudah terkirim dan sedang diperiksa CS'
        using errcode = 'PT409';
    end if;
  else
    raise exception 'Aksi tidak dikenal' using errcode = '22023';
  end if;
end;
$$;
