-- Tahap 5: Laporan POD.
--
-- public.laporan_pod(_dari, _sampai, _cs_id, _vendor_id) mengembalikan satu objek jsonb berisi
-- metrik dan baris per resi untuk resi yang tanggal arrival-nya (WIB) di antara _dari dan _sampai
-- (inklusif).
--
-- Cakupan data: SECURITY DEFINER karena koordinator vendor tidak bisa membaca pods/pod_reviews/
-- stamp_exceptions lewat RLS (kebijakan Tahap 1 mensyaratkan staf internal), padahal laporan
-- vendornya butuh waktu unggah dan terima. Setiap resi tetap disaring dengan
-- private.can_see_shipment(s.id), sumber yang sama dengan RLS shipments: admin, supervisor_cs, dan
-- admin_trucking melihat semua; cs hanya resinya; vendor_koordinator hanya resi vendornya.
-- _cs_id dan _vendor_id hanya mempersempit (AND), tidak pernah memperluas.
-- Nama dan id CS hanya dikirim ke staf internal (koordinator vendor tidak bisa membaca profil CS
-- lewat RLS); untuk vendor cs_tersembunyi = true dan antrean digabung dalam satu baris cs_id null.
--
-- Definisi metrik (semua "sekarang" = now() server):
-- * pod_24j: pembagi = resi yang hasilnya sudah pasti, yaitu POD-nya sudah diterima atau 24 jam
--   sejak arrival sudah lewat. Pembilang = resi yang review "terima" pertamanya
--   (pod_reviews.created_at) <= arrival_at + 24 jam. Resi yang masih di dalam 24 jam dan belum
--   diterima belum dihitung.
-- * jam_arrival_unggah: rata-rata (jam) dari arrival_at ke uploaded_at POD versi pertama (versi
--   terkecil), untuk resi yang punya POD. jumlah = banyaknya resi itu.
-- * jam_unggah_diterima: rata-rata (jam) dari uploaded_at POD versi yang diterima ke created_at
--   review "terima"-nya, untuk resi yang POD-nya diterima. jumlah = banyaknya resi itu.
-- * penolakan: jumlah review "tolak" per alasan (semua versi) pada resi dalam cakupan.
-- * pengecualian_cap: semua pengajuan pada POD resi dalam cakupan. diajukan = total pengajuan,
--   menunggu = status diajukan, disetujui, ditolak (termasuk yang ditutup otomatis saat POD ditolak).
-- * asli_3_hari_kerja: batas = private.original_deadline(arrival_at) (akhir hari kerja ke-3 WIB).
--   Pembagi = resi yang kertas aslinya sudah dicatat diterima atau batasnya sudah lewat.
--   Pembilang = pod_originals.diterima_at <= batas.
-- * antrean_per_cs: resi dalam cakupan per CS dengan status foto MENUNGGU_VERIFIKASI, DITOLAK
--   (menunggu unggah ulang), dan BELUM_DIUNGGAH. Hanya CS yang punya minimal satu resi terbuka.

create function public.laporan_pod(_dari date, _sampai date, _cs_id uuid default null,
                                   _vendor_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_internal boolean := private.is_internal_staff();
  v_hasil jsonb;
begin
  if not (v_internal or private.my_vendor_id() is not null) then
    raise exception 'Anda tidak berhak melihat laporan POD' using errcode = '42501';
  end if;
  if _dari is null or _sampai is null then
    raise exception 'Isi tanggal awal dan akhir periode' using errcode = '22023';
  end if;
  if _dari > _sampai then
    raise exception 'Tanggal awal periode tidak boleh setelah tanggal akhir' using errcode = '22023';
  end if;
  if _sampai - _dari + 1 > 366 then
    raise exception 'Periode laporan maksimal 366 hari' using errcode = '22023';
  end if;

  with dasar as (
    select s.id, s.no_resi, s.customer, s.cs_id, s.vendor_id, s.arrival_at, s.photo_status,
           s.original_status, private.original_deadline(s.arrival_at) as batas_asli
    from public.shipments s
    where s.arrival_at >= (_dari::timestamp at time zone 'Asia/Jakarta')
      and s.arrival_at < ((_sampai + 1)::timestamp at time zone 'Asia/Jakarta')
      and (_cs_id is null or s.cs_id = _cs_id)
      and (_vendor_id is null or s.vendor_id = _vendor_id)
      and private.can_see_shipment(s.id)
  ),
  per_resi as (
    select d.*,
           pertama.uploaded_at as unggah_pertama_at,
           terima.created_at as diterima_at,
           terima.uploaded_at as unggah_diterima_at,
           o.diterima_at as asli_diterima_at,
           (select count(*) from public.pod_reviews r join public.pods p on p.id = r.pod_id
            where p.shipment_id = d.id and r.keputusan = 'tolak') as jumlah_tolak
    from dasar d
    left join lateral (
      select p.uploaded_at from public.pods p where p.shipment_id = d.id
      order by p.versi limit 1
    ) pertama on true
    left join lateral (
      select r.created_at, p.uploaded_at
      from public.pod_reviews r join public.pods p on p.id = r.pod_id
      where p.shipment_id = d.id and r.keputusan = 'terima'
      order by r.created_at limit 1
    ) terima on true
    left join public.pod_originals o on o.shipment_id = d.id
  ),
  nilai as (
    select pr.*,
           extract(epoch from (pr.unggah_pertama_at - pr.arrival_at)) / 3600 as jam_arrival_unggah,
           extract(epoch from (pr.diterima_at - pr.unggah_diterima_at)) / 3600 as jam_unggah_diterima,
           case
             when pr.diterima_at is not null and pr.diterima_at <= pr.arrival_at + interval '24 hours'
               then true
             when now() >= pr.arrival_at + interval '24 hours' then false
           end as diterima_24j,
           case
             when pr.asli_diterima_at is not null then pr.asli_diterima_at <= pr.batas_asli
             when now() > pr.batas_asli then false
           end as asli_tepat_waktu
    from per_resi pr
  ),
  tolak as (
    select r.alasan_tolak, count(*) as jumlah
    from public.pod_reviews r
    join public.pods p on p.id = r.pod_id
    join dasar d on d.id = p.shipment_id
    where r.keputusan = 'tolak'
    group by r.alasan_tolak
  ),
  pengecualian as (
    select e.status
    from public.stamp_exceptions e
    join public.pods p on p.id = e.pod_id
    join dasar d on d.id = p.shipment_id
  ),
  antrean as (
    select case when v_internal then n.cs_id end as cs_id,
           count(*) filter (where n.photo_status = 'MENUNGGU_VERIFIKASI') as menunggu_verifikasi,
           count(*) filter (where n.photo_status = 'DITOLAK') as ditolak,
           count(*) filter (where n.photo_status = 'BELUM_DIUNGGAH') as belum_diunggah
    from nilai n
    where n.photo_status <> 'DITERIMA'
    group by 1
  )
  select jsonb_build_object(
    'periode', jsonb_build_object('dari', _dari, 'sampai', _sampai),
    'filter', jsonb_build_object('cs_id', _cs_id, 'vendor_id', _vendor_id),
    'cs_tersembunyi', not v_internal,
    'jumlah_resi', (select count(*) from nilai),
    'pod_24j', (select jsonb_build_object(
                  'pembilang', count(*) filter (where diterima_24j),
                  'pembagi', count(*) filter (where diterima_24j is not null))
                from nilai),
    'jam_arrival_unggah', (select jsonb_build_object(
                             'rata_rata', round(avg(jam_arrival_unggah)::numeric, 2),
                             'jumlah', count(jam_arrival_unggah))
                           from nilai),
    'jam_unggah_diterima', (select jsonb_build_object(
                              'rata_rata', round(avg(jam_unggah_diterima)::numeric, 2),
                              'jumlah', count(jam_unggah_diterima))
                            from nilai),
    'penolakan', (select jsonb_build_object(
                    'jumlah', coalesce(sum(t.jumlah), 0),
                    'per_alasan', jsonb_object_agg(a.alasan::text, coalesce(t.jumlah, 0)))
                  from unnest(enum_range(null::public.reject_reason)) as a (alasan)
                  left join tolak t on t.alasan_tolak = a.alasan),
    'pengecualian_cap', (select jsonb_build_object(
                           'diajukan', count(*),
                           'menunggu', count(*) filter (where status = 'diajukan'),
                           'disetujui', count(*) filter (where status = 'disetujui'),
                           'ditolak', count(*) filter (where status = 'ditolak'))
                         from pengecualian),
    'asli_3_hari_kerja', (select jsonb_build_object(
                            'pembilang', count(*) filter (where asli_tepat_waktu),
                            'pembagi', count(*) filter (where asli_tepat_waktu is not null))
                          from nilai),
    'antrean_per_cs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'cs_id', a.cs_id,
               'cs_nama', coalesce(nullif(btrim(p.nama), ''), p.email),
               'menunggu_verifikasi', a.menunggu_verifikasi,
               'ditolak', a.ditolak,
               'belum_diunggah', a.belum_diunggah)
             order by a.menunggu_verifikasi + a.ditolak + a.belum_diunggah desc,
                      coalesce(nullif(btrim(p.nama), ''), p.email) nulls last)
      from antrean a
      left join public.profiles p on p.id = a.cs_id), '[]'::jsonb),
    'baris', coalesce((
      select jsonb_agg(jsonb_build_object(
               'shipment_id', n.id,
               'no_resi', n.no_resi,
               'customer', n.customer,
               'cs_nama', case when v_internal
                               then coalesce(nullif(btrim(cs.nama), ''), cs.email) end,
               'vendor_nama', vd.nama,
               'arrival_at', n.arrival_at,
               'photo_status', n.photo_status,
               'unggah_pertama_at', n.unggah_pertama_at,
               'pod_diterima_at', n.diterima_at,
               'jam_arrival_unggah', round(n.jam_arrival_unggah::numeric, 2),
               'jam_unggah_diterima', round(n.jam_unggah_diterima::numeric, 2),
               'diterima_24j', n.diterima_24j,
               'jumlah_tolak', n.jumlah_tolak,
               'original_status', n.original_status,
               'batas_asli', n.batas_asli,
               'asli_diterima_at', n.asli_diterima_at,
               'asli_tepat_waktu', n.asli_tepat_waktu)
             order by n.arrival_at, n.no_resi)
      from nilai n
      left join public.profiles cs on cs.id = n.cs_id
      left join public.vendors vd on vd.id = n.vendor_id), '[]'::jsonb)
  ) into v_hasil;

  return v_hasil;
end;
$$;

revoke execute on function public.laporan_pod(date, date, uuid, uuid) from public, anon;
grant execute on function public.laporan_pod(date, date, uuid, uuid) to authenticated;
