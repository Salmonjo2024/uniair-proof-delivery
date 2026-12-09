-- Tahap 3 (lanjutan): unggah POD atas nama sopir oleh staf, izin aksi Edge Function pod-staf,
-- dan perbaikan dari review Task 1 (hak service_role pada antrean_pod, pengecualian yang masih
-- diajukan ditutup saat POD ditolak, tautan_aktif memperhitungkan expires_at, urutan validasi
-- checklist terima_pod).

-- ---------------------------------------------------------------- inti kiriman POD
-- Dipakai bersama oleh sopir_kirim (sopir lewat tautan) dan staf_kirim_pod (atas nama sopir).
-- Mengunci baris resi, idempoten per _client_submission_id, lalu memvalidasi dan menyimpan.
--   _link_id      tautan sopir (null untuk unggah atas nama).
--   _uploaded_by  user staf (null untuk sopir).
--   _atas_nama    true: semua halaman wajib bersumber atas_nama_sopir, pods.sumber atas_nama_sopir,
--                 dan setiap halaman wajib sudah ada di storage (ukuran dibaca dari storage, bukan
--                 dari pemanggil). false: perilaku sopir Tahap 2 apa adanya.
create function private.kirim_pod_inti(
  _shipment_id uuid,
  _link_id uuid,
  _uploaded_by uuid,
  _atas_nama boolean,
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
  s public.shipments;
  p public.pods;
  v_n integer;
  v_versi integer;
  v_sumber public.upload_source;
  v_halaman jsonb := '[]'::jsonb;
  v_ukuran integer;
  h jsonb;
  i integer := 0;
begin
  -- Kunci resi: kiriman paralel diproses satu per satu.
  select * into s from public.shipments where id = _shipment_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'kiriman_tidak_valid');
  end if;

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
  v_n := case when jsonb_typeof(_halaman) = 'array' then jsonb_array_length(_halaman) else 0 end;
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
       or (not _atas_nama and (h ->> 'sumber') not in ('kamera', 'galeri'))
       or (_atas_nama and (h ->> 'sumber') is distinct from 'atas_nama_sopir') then
      return jsonb_build_object('ok', false, 'kode', 'halaman_tidak_valid');
    end if;
    if _atas_nama then
      select (o.metadata ->> 'size')::int into v_ukuran
      from storage.objects o
      where o.bucket_id = 'pod-photos' and o.name = h ->> 'path';
      if coalesce(v_ukuran, 0) <= 0 then
        return jsonb_build_object('ok', false, 'kode', 'halaman_tidak_valid');
      end if;
      h := jsonb_set(h, '{ukuran}', to_jsonb(v_ukuran));
    end if;
    v_halaman := v_halaman || jsonb_build_array(h);
  end loop;

  v_sumber := case
    when _atas_nama then 'atas_nama_sopir'
    when exists (select 1 from jsonb_array_elements(v_halaman) e where e ->> 'sumber' = 'galeri')
      then 'galeri'
    else 'kamera'
  end;
  select coalesce(max(versi), 0) + 1 into v_versi from public.pods where shipment_id = s.id;

  insert into public.pods (shipment_id, link_id, versi, client_submission_id, nama_penerima, catatan,
                           cap_tidak_tersedia, alasan_tanpa_cap, sumber, lokasi, uploaded_by)
  values (s.id, _link_id, v_versi, _client_submission_id, btrim(_nama_penerima),
          nullif(btrim(coalesce(_catatan, '')), ''), coalesce(_cap_tidak_tersedia, false),
          case when _cap_tidak_tersedia then btrim(_alasan_tanpa_cap) end, v_sumber, _lokasi,
          _uploaded_by)
  returning * into p;

  insert into public.pod_files (pod_id, halaman, storage_path, ukuran, mime, sumber, peringatan)
  select p.id, (e ->> 'halaman')::int, e ->> 'path', (e ->> 'ukuran')::int, 'image/jpeg',
         (e ->> 'sumber')::public.upload_source,
         coalesce(array(select jsonb_array_elements_text(coalesce(e -> 'peringatan', '[]'::jsonb))),
                  '{}')
  from jsonb_array_elements(v_halaman) e;

  update public.shipments set photo_status = 'MENUNGGU_VERIFIKASI' where id = s.id;

  return jsonb_build_object('ok', true, 'pod_id', p.id, 'versi', p.versi,
                            'uploaded_at', p.uploaded_at, 'ulang', false);
end;
$$;

-- Sopir: sama dengan Tahap 2, inti kiriman dipindah ke private.kirim_pod_inti.
create or replace function public.sopir_kirim(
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
begin
  select * into vs from private.valid_session(_session_hash);
  if not found then
    return jsonb_build_object('ok', false, 'kode', 'sesi_habis');
  end if;
  perform set_config('app.actor_link_id', vs.link_id::text, true);
  return private.kirim_pod_inti(vs.shipment_id, vs.link_id, null, false, _client_submission_id,
                                _nama_penerima, _catatan, _cap_tidak_tersedia, _alasan_tanpa_cap,
                                _lokasi, _halaman);
end;
$$;

-- ---------------------------------------------------------------- izin aksi pod-staf
-- Dipanggil Edge Function pod-staf dengan JWT staf sebelum menulis ke storage.
--   'bukti'  : bukti pengganti cap; cs pemilik resi, supervisor_cs, atau admin.
--   'unggah' : foto atas nama sopir; cs pemilik resi, admin_trucking, atau admin. Resi harus masih
--              menerima kiriman, dan _kiriman tidak boleh milik POD yang sudah tercatat (foto versi
--              lama tidak boleh ditimpa).
-- Melempar 42501 bila tidak berhak (juga untuk resi yang tidak ada, agar keberadaan resi tidak
-- bocor), 22023 bila resi tidak menerima kiriman.
create function public.pod_staf_izin(_aksi text, _shipment_id uuid, _kiriman uuid default null)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shipments;
begin
  select * into s from public.shipments where id = _shipment_id;
  if _aksi = 'bukti' then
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

-- ---------------------------------------------------------------- kirim atas nama sopir
-- Oleh cs pemilik resi, admin_trucking, atau admin. Aturan sama dengan sopir_kirim (maks 10 halaman,
-- nama penerima wajib, alasan bila tanpa cap, idempoten per _client_submission_id, hanya bila foto
-- BELUM_DIUNGGAH atau DITOLAK). pods.sumber dan pod_files.sumber = atas_nama_sopir,
-- pods.uploaded_by = pemanggil. Setiap halaman wajib sudah diunggah lewat pod-staf?aksi=unggah.
-- _halaman: [{"halaman":1,"path":"<shipment>/<kiriman>/1.jpg","sumber":"atas_nama_sopir",
--             "peringatan":[]}, ...]. Mengembalikan jsonb {ok, kode?, pod_id?, versi?, uploaded_at?,
-- ulang?} seperti sopir_kirim.
create function public.staf_kirim_pod(
  _shipment_id uuid,
  _client_submission_id uuid,
  _nama_penerima text,
  _catatan text,
  _cap_tidak_tersedia boolean,
  _alasan_tanpa_cap text,
  _lokasi jsonb,
  _halaman jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.has_any_role(array['admin', 'admin_trucking']::public.app_role[])
          or (private.has_role('cs') and exists (select 1 from public.shipments s
                                                 where s.id = _shipment_id
                                                   and s.cs_id = auth.uid()))) then
    raise exception 'Anda tidak berhak mengunggah POD atas nama sopir untuk resi ini'
      using errcode = '42501';
  end if;
  return private.kirim_pod_inti(_shipment_id, null, auth.uid(), true, _client_submission_id,
                                _nama_penerima, _catatan, _cap_tidak_tersedia, _alasan_tanpa_cap,
                                _lokasi, _halaman);
end;
$$;

-- ---------------------------------------------------------------- terima POD
-- Sama dengan versi Task 1, kecuali validasi checklist: syarat "harus objek" diperiksa lebih dulu
-- di IF tersendiri sebelum jsonb_object_keys (tidak bergantung pada urutan evaluasi OR).
create or replace function public.terima_pod(_pod_id uuid, _checklist jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p public.pods;
  v_exc uuid;
  v_review uuid;
begin
  p := private.pod_untuk_verifikasi(_pod_id);

  if jsonb_typeof(_checklist) is distinct from 'object' then
    raise exception 'Checklist harus berisi resi_cocok, ttd_nama, cap, koli_catatan, dan halaman_terbaca bernilai benar/salah'
      using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(_checklist)) <> 5
     or exists (select 1
                from unnest(array['resi_cocok', 'ttd_nama', 'cap', 'koli_catatan',
                                  'halaman_terbaca']) k
                where jsonb_typeof(_checklist -> k) is distinct from 'boolean') then
    raise exception 'Checklist harus berisi resi_cocok, ttd_nama, cap, koli_catatan, dan halaman_terbaca bernilai benar/salah'
      using errcode = '22023';
  end if;

  if not ((_checklist ->> 'resi_cocok')::boolean and (_checklist ->> 'ttd_nama')::boolean
          and (_checklist ->> 'koli_catatan')::boolean
          and (_checklist ->> 'halaman_terbaca')::boolean) then
    raise exception 'Semua poin checklist wajib dicentang sebelum POD diterima' using errcode = '22023';
  end if;

  if not (_checklist ->> 'cap')::boolean or p.cap_tidak_tersedia then
    select e.id into v_exc from public.stamp_exceptions e
    where e.pod_id = p.id and e.status = 'disetujui'
    order by e.diputuskan_at desc limit 1;
    if v_exc is null then
      raise exception 'POD tanpa cap hanya bisa diterima dengan pengecualian cap yang sudah disetujui supervisor_cs'
        using errcode = '22023';
    end if;
  end if;

  insert into public.pod_reviews (pod_id, reviewer_id, keputusan, checklist, exception_id)
  values (p.id, auth.uid(), 'terima', _checklist, v_exc)
  returning id into v_review;
  update public.pods set status = 'DITERIMA' where id = p.id;
  update public.shipments set photo_status = 'DITERIMA' where id = p.shipment_id;
  -- Aturan bisnis 1: tautan berlaku sampai POD diterima. Sesi sopir ikut berakhir (trigger Tahap 2).
  update public.pod_upload_links set status = 'selesai'
  where shipment_id = p.shipment_id and status = 'aktif';
  return v_review;
end;
$$;

-- ---------------------------------------------------------------- tolak POD
-- Sama dengan versi Task 1, ditambah: pengajuan pengecualian cap yang masih diajukan untuk POD ini
-- ditutup otomatis (ditolak). diputuskan_oleh dibiarkan null (keputusan sistem, bukan supervisor),
-- sehingga batasan diputuskan_oleh <> diajukan_oleh tetap terpenuhi walau penolak adalah pengaju.
-- Pelaku tetap tercatat di audit_logs (actor_id = penolak).
create or replace function public.tolak_pod(_pod_id uuid, _alasan public.reject_reason, _catatan text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  p public.pods;
  v_catatan text := nullif(btrim(coalesce(_catatan, '')), '');
  v_review uuid;
begin
  p := private.pod_untuk_verifikasi(_pod_id);
  if _alasan is null then
    raise exception 'Pilih alasan penolakan' using errcode = '22023';
  end if;
  if _alasan = 'lainnya' and v_catatan is null then
    raise exception 'Alasan "lainnya" wajib disertai catatan' using errcode = '22023';
  end if;
  if length(v_catatan) > 1000 then
    raise exception 'Catatan maksimal 1000 karakter' using errcode = '22023';
  end if;

  insert into public.pod_reviews (pod_id, reviewer_id, keputusan, alasan_tolak, catatan)
  values (p.id, auth.uid(), 'tolak', _alasan, v_catatan)
  returning id into v_review;
  update public.pods set status = 'DITOLAK' where id = p.id;
  update public.shipments set photo_status = 'DITOLAK' where id = p.shipment_id;
  update public.stamp_exceptions set
    status = 'ditolak',
    diputuskan_oleh = null,
    diputuskan_at = now(),
    catatan_keputusan = 'Ditutup otomatis: POD ditolak'
  where pod_id = p.id and status = 'diajukan';
  return v_review;
end;
$$;

-- ---------------------------------------------------------------- antrean
-- Sama dengan versi Task 1, kecuali tautan_aktif kini juga mensyaratkan tautan belum kedaluwarsa
-- (expires_at null atau di masa depan).
create or replace view public.antrean_pod with (security_invoker = true) as
select
  s.id,
  s.no_resi,
  s.no_job,
  s.no_ti,
  s.customer,
  s.alamat,
  s.jumlah_koli,
  s.cs_id,
  cs.nama as cs_nama,
  s.vendor_id,
  vd.nama as vendor_nama,
  s.driver_id,
  d.nama as sopir_nama,
  (d.vendor_id is not null) as sopir_vendor,
  s.arrival_at,
  s.photo_status,
  s.original_status,
  round((extract(epoch from (now() - s.arrival_at)) / 3600)::numeric, 1) as jam_sejak_arrival,
  (s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at <= now() - interval '24 hours')
    is true as belum_unggah_lewat_24j,
  x.original_deadline,
  (s.original_status = 'BELUM_DITERIMA' and now() > x.original_deadline)
    is true as asli_lewat_batas,
  (s.photo_status = 'DITERIMA'
   and (not private.billing_requires_original() or s.original_status = 'DITERIMA_KANTOR'))
    as siap_tagih,
  exists (select 1 from public.pod_upload_links l
          where l.shipment_id = s.id and l.status = 'aktif'
            and (l.expires_at is null or l.expires_at > now())) as tautan_aktif,
  p.id as pod_id,
  p.versi as pod_versi,
  p.uploaded_at as pod_uploaded_at,
  p.cap_tidak_tersedia as pod_cap_tidak_tersedia,
  e.id as pengecualian_id,
  e.status as pengecualian_status,
  r.created_at as pod_diterima_at,
  case when s.photo_status <> 'DITERIMA' then false
       else (r.created_at at time zone 'Asia/Jakarta')::date
            = (now() at time zone 'Asia/Jakarta')::date
  end as diterima_hari_ini,
  case
    when s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at <= now() - interval '24 hours' then 500
    when s.photo_status = 'MENUNGGU_VERIFIKASI' then 400
    when s.original_status = 'BELUM_DITERIMA' and now() > x.original_deadline then 300
    when s.photo_status = 'DITOLAK' then 200
    when s.photo_status = 'BELUM_DIUNGGAH' and s.arrival_at is not null then 100
    when s.photo_status = 'DITERIMA' and s.original_status = 'BELUM_DITERIMA' then 50
    else 0
  end as skor_urgensi
from public.shipments s
left join public.profiles cs on cs.id = s.cs_id
left join public.vendors vd on vd.id = s.vendor_id
left join public.drivers d on d.id = s.driver_id
cross join lateral (select private.original_deadline(s.arrival_at) as original_deadline) x
left join lateral (
  select pp.id, pp.versi, pp.uploaded_at, pp.cap_tidak_tersedia
  from public.pods pp where pp.shipment_id = s.id
  order by pp.versi desc limit 1
) p on true
left join lateral (
  select se.id, se.status from public.stamp_exceptions se
  where se.pod_id = p.id
  order by se.created_at desc limit 1
) e on true
left join lateral (
  select pr.created_at from public.pod_reviews pr
  where pr.pod_id = p.id and pr.keputusan = 'terima'
  order by pr.created_at desc limit 1
) r on true;

-- ---------------------------------------------------------------- hak akses
-- service_role (Edge Function, penjadwal Tahap 4) perlu membaca antrean_pod: view memanggil dua
-- fungsi private, jadi butuh USAGE pada schema private dan EXECUTE pada keduanya. anon dan
-- authenticated tidak berubah.
grant usage on schema private to service_role;
grant execute on function private.billing_requires_original(), private.original_deadline(timestamptz)
  to service_role;
grant select on public.antrean_pod to service_role;

revoke execute on function private.kirim_pod_inti(uuid, uuid, uuid, boolean, uuid, text, text,
  boolean, text, jsonb, jsonb)
  from public, anon, authenticated, service_role;

revoke execute on function public.pod_staf_izin(text, uuid, uuid),
  public.staf_kirim_pod(uuid, uuid, text, text, boolean, text, jsonb, jsonb)
  from public, anon;
grant execute on function public.pod_staf_izin(text, uuid, uuid),
  public.staf_kirim_pod(uuid, uuid, text, text, boolean, text, jsonb, jsonb)
  to authenticated;
