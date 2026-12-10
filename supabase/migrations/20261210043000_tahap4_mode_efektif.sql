-- Tahap 4: mode pesan efektif untuk semua pengguna yang masuk (termasuk vendor_koordinator), agar
-- pita "Mode simulasi" tampil di semua halaman staf. Tabel settings tetap hanya terbaca staf
-- internal; fungsi ini hanya mengembalikan satu kata: simulasi, langsung, atau ditahan.
create function public.mode_pesan_efektif() returns text
language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then null else private.mode_pesan() end;
$$;

revoke execute on function public.mode_pesan_efektif() from public, anon;
grant execute on function public.mode_pesan_efektif() to authenticated;
