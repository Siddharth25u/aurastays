-- Public, aggregate-only availability search. The function exposes no booking,
-- customer, or payment records; it returns only a hotel and its lowest available
-- room price for the requested stay.
create or replace function public.search_available_hotels(
  p_check_in date,
  p_check_out date,
  p_guests integer default 1,
  p_rooms integer default 1
)
returns table (
  hotel_id uuid,
  starting_price numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    h.id as hotel_id,
    min(r.price)::numeric as starting_price
  from public.hotels h
  join public.rooms r on r.hotel_id = h.id
  where p_check_in is not null
    and p_check_out is not null
    and p_check_in >= current_date
    and p_check_out > p_check_in
    and p_guests between 1 and 50
    and p_rooms between 1 and 5
    and r.price is not null
    and r.price > 0
    and lower(coalesce(r.status, 'available')) = 'available'
    and coalesce(r.max_guests, 0) * p_rooms >= p_guests
    and coalesce(r.inventory_count, 1) - coalesce((
      select sum(b.rooms)::integer
      from public.bookings b
      where b.room_id = r.id
        and lower(b.status) in ('pending', 'confirmed')
        and b.check_in < p_check_out
        and b.check_out > p_check_in
    ), 0) >= p_rooms
  group by h.id;
$$;

revoke all on function public.search_available_hotels(date, date, integer, integer) from public;
grant execute on function public.search_available_hotels(date, date, integer, integer) to anon, authenticated;
