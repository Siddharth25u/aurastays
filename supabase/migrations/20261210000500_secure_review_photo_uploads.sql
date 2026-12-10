-- Keep the existing public review-photo URL behaviour while enforcing a
-- small allow-list of raster image formats and a 5 MB object limit.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'review-photos',
  'review-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- The upload path is {hotel UUID}/{booking UUID}/{filename}. Require the
-- booking to belong to the authenticated customer and to have checked out.
drop policy if exists "Verified guests can upload review photos" on storage.objects;
create policy "Verified guests can upload review photos"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'review-photos'
  and array_length(storage.foldername(name), 1) = 2
  and exists (
    select 1
    from public.bookings b
    join public.customers c on c.id = b.customer_id
    where b.id::text = (storage.foldername(name))[2]
      and b.hotel_id::text = (storage.foldername(name))[1]
      and c.auth_user_id = (select auth.uid())
      and lower(b.status) in ('confirmed', 'completed')
      and b.check_out <= current_date
  )
);

-- Restrictive guard prevents any older permissive INSERT policy on the storage
-- bucket from bypassing the verified-booking check above.
drop policy if exists "Restrict review photo uploads to verified bookings" on storage.objects;
create policy "Restrict review photo uploads to verified bookings"
on storage.objects
as restrictive
for insert
to authenticated
with check (
  bucket_id <> 'review-photos'
  or (
    array_length(storage.foldername(name), 1) = 2
    and exists (
      select 1
      from public.bookings b
      join public.customers c on c.id = b.customer_id
      where b.id::text = (storage.foldername(name))[2]
        and b.hotel_id::text = (storage.foldername(name))[1]
        and c.auth_user_id = (select auth.uid())
        and lower(b.status) in ('confirmed', 'completed')
        and b.check_out <= current_date
    )
  )
);
