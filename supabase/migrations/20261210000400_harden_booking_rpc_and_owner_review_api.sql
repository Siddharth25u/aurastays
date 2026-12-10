-- Validate booking inputs and database-derived room fields even when callers
-- bypass the browser form. Preserve the existing atomic inventory reservation.
create or replace function public.create_pending_booking(
  p_hotel_slug text, p_room_id uuid, p_check_in date, p_check_out date,
  p_guests integer, p_rooms integer, p_first_name text, p_last_name text,
  p_email text, p_phone text, p_special_request text default null
)
returns table (booking_id uuid, booking_number text, booking_total numeric, payment_status text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_customer_id uuid;
  v_hotel_id uuid;
  v_room_price numeric;
  v_max_guests integer;
  v_room_status text;
  v_inventory_count integer;
  v_booked_units integer;
  v_nights integer;
  v_subtotal numeric;
  v_tax numeric;
  v_total numeric;
  v_booking_id uuid;
  v_booking_number text;
begin
  if v_user_id is null then raise exception 'Please sign in before creating a booking.'; end if;
  if nullif(trim(p_first_name),'') is null or nullif(trim(p_last_name),'') is null
     or nullif(trim(p_email),'') is null or nullif(trim(p_phone),'') is null then
    raise exception 'Guest name, email and phone are required.';
  end if;
  if p_check_in is null or p_check_out is null or p_check_in < current_date or p_check_out <= p_check_in then
    raise exception 'Please select valid future check-in and check-out dates.';
  end if;
  if p_guests is null or p_rooms is null or p_guests < 1 or p_rooms < 1 or p_rooms > 5 then
    raise exception 'Guest or room count is invalid.';
  end if;

  if p_phone !~ '^[0-9]{10}
  select h.id, r.price, r.max_guests, r.status, r.inventory_count
    into v_hotel_id, v_room_price, v_max_guests, v_room_status, v_inventory_count
  from public.hotels h
  join public.rooms r on r.hotel_id = h.id
  where h.slug = trim(p_hotel_slug) and r.id = p_room_id
  for update of r;

  if v_hotel_id is null then raise exception 'Selected hotel or room could not be found.'; end if;
  if v_room_price is null or v_room_price <= 0 then
    raise exception 'The selected room does not have a valid nightly price.';
  end if;
  if v_max_guests is null or v_max_guests < 1 then
    raise exception 'The selected room has an invalid guest capacity.';
  end if;
  if v_inventory_count is null or v_inventory_count < 1 then
    raise exception 'The selected room has no valid inventory configured.';
  end if;
  if lower(coalesce(v_room_status,'available')) <> 'available' then
    raise exception 'This room is currently unavailable.';
  end if;
  if p_guests > (v_max_guests * p_rooms) then
    raise exception 'Guest count exceeds the selected room capacity.';
  end if;

  -- A stay overlaps another when existing check-in < requested check-out
  -- and existing check-out > requested check-in.
  select coalesce(sum(b.rooms),0)::integer
    into v_booked_units
  from public.bookings b
  where b.room_id = p_room_id
    and lower(b.status) in ('pending','confirmed')
    and b.check_in < p_check_out
    and b.check_out > p_check_in;

  if v_booked_units + p_rooms > v_inventory_count then
    raise exception 'Not enough rooms available for these dates. Only % unit(s) remain.',
      greatest(v_inventory_count - v_booked_units, 0);
  end if;

  v_nights := p_check_out - p_check_in;
  v_subtotal := v_room_price * v_nights * p_rooms;
  v_tax := round(v_subtotal * 0.12);
  v_total := v_subtotal + v_tax;

  select c.id into v_customer_id
  from public.customers c
  where c.auth_user_id = v_user_id
  order by c.created_at asc limit 1;

  if v_customer_id is null then
    insert into public.customers(first_name,last_name,email,phone,auth_user_id)
    values(trim(p_first_name),trim(p_last_name),lower(trim(p_email)),trim(p_phone),v_user_id)
    returning id into v_customer_id;
  else
    update public.customers
      set first_name=trim(p_first_name), last_name=trim(p_last_name),
          email=lower(trim(p_email)), phone=trim(p_phone), updated_at=now()
    where id=v_customer_id;
  end if;

  v_booking_number := 'AURA-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into public.bookings(
    booking_number,customer_id,hotel_id,room_id,check_in,check_out,
    guests,rooms,nights,room_price,subtotal,tax,total,status,special_request
  )
  values(
    v_booking_number,v_customer_id,v_hotel_id,p_room_id,p_check_in,p_check_out,
    p_guests,p_rooms,v_nights,v_room_price,v_subtotal,v_tax,v_total,'pending',
    nullif(trim(coalesce(p_special_request,'')),'')
  )
  returning id into v_booking_id;

  insert into public.payments(booking_id,payment_method,payment_gateway,amount,currency,status)
  values(v_booking_id,'pay_at_hotel','manual',v_total,'INR','pending');

  return query select v_booking_id,v_booking_number,v_total,'pending'::text;
end;
$$;
 then
    raise exception 'Please enter a valid 10-digit mobile number.';
  end if;
  if length(coalesce(p_special_request, '')) > 1000 then
    raise exception 'Special requests must be 1,000 characters or fewer.';
  end if;

  -- Lock the room row so simultaneous bookings for the same room serialize.
  select h.id, r.price, r.max_guests, r.status, r.inventory_count
    into v_hotel_id, v_room_price, v_max_guests, v_room_status, v_inventory_count
  from public.hotels h
  join public.rooms r on r.hotel_id = h.id
  where h.slug = trim(p_hotel_slug) and r.id = p_room_id
  for update of r;

  if v_hotel_id is null then raise exception 'Selected hotel or room could not be found.'; end if;
  if lower(coalesce(v_room_status,'available')) <> 'available' then
    raise exception 'This room is currently unavailable.';
  end if;
  if p_guests > (v_max_guests * p_rooms) then
    raise exception 'Guest count exceeds the selected room capacity.';
  end if;

  -- A stay overlaps another when existing check-in < requested check-out
  -- and existing check-out > requested check-in.
  select coalesce(sum(b.rooms),0)::integer
    into v_booked_units
  from public.bookings b
  where b.room_id = p_room_id
    and lower(b.status) in ('pending','confirmed')
    and b.check_in < p_check_out
    and b.check_out > p_check_in;

  if v_booked_units + p_rooms > v_inventory_count then
    raise exception 'Not enough rooms available for these dates. Only % unit(s) remain.',
      greatest(v_inventory_count - v_booked_units, 0);
  end if;

  v_nights := p_check_out - p_check_in;
  v_subtotal := v_room_price * v_nights * p_rooms;
  v_tax := round(v_subtotal * 0.12);
  v_total := v_subtotal + v_tax;

  select c.id into v_customer_id
  from public.customers c
  where c.auth_user_id = v_user_id
  order by c.created_at asc limit 1;

  if v_customer_id is null then
    insert into public.customers(first_name,last_name,email,phone,auth_user_id)
    values(trim(p_first_name),trim(p_last_name),lower(trim(p_email)),trim(p_phone),v_user_id)
    returning id into v_customer_id;
  else
    update public.customers
      set first_name=trim(p_first_name), last_name=trim(p_last_name),
          email=lower(trim(p_email)), phone=trim(p_phone), updated_at=now()
    where id=v_customer_id;
  end if;

  v_booking_number := 'AURA-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into public.bookings(
    booking_number,customer_id,hotel_id,room_id,check_in,check_out,
    guests,rooms,nights,room_price,subtotal,tax,total,status,special_request
  )
  values(
    v_booking_number,v_customer_id,v_hotel_id,p_room_id,p_check_in,p_check_out,
    p_guests,p_rooms,v_nights,v_room_price,v_subtotal,v_tax,v_total,'pending',
    nullif(trim(coalesce(p_special_request,'')),'')
  )
  returning id into v_booking_id;

  insert into public.payments(booking_id,payment_method,payment_gateway,amount,currency,status)
  values(v_booking_id,'pay_at_hotel','manual',v_total,'INR','pending');

  return query select v_booking_id,v_booking_number,v_total,'pending'::text;
end;
$$;


revoke all on function public.create_pending_booking(text,uuid,date,date,integer,integer,text,text,text,text,text) from public, anon;
grant execute on function public.create_pending_booking(text,uuid,date,date,integer,integer,text,text,text,text,text) to authenticated;

-- Explicitly reject NULL roles in the SECURITY DEFINER owner-review API.
create or replace function public.get_owner_reviews()
returns table (
  id uuid,
  hotel_id uuid,
  rating integer,
  comment text,
  created_at timestamptz,
  owner_reply text,
  owner_replied_at timestamptz,
  guest_name text,
  hotel_name text,
  booking_status text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  current_user_id uuid := auth.uid();
  current_role text;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select ur.role into current_role
  from public.user_roles ur
  where ur.user_id = current_user_id;

  if current_role is null or current_role not in ('owner', 'admin') then
    raise exception 'Owner or admin access required';
  end if;

  return query
  select
    r.id,
    r.hotel_id,
    r.rating,
    r.comment,
    r.created_at,
    r.owner_reply,
    r.owner_replied_at,
    case
      when nullif(trim(c.first_name), '') is null then 'Verified guest'
      when nullif(trim(c.last_name), '') is null then trim(c.first_name)
      else trim(c.first_name) || ' ' || upper(left(trim(c.last_name), 1)) || '.'
    end as guest_name,
    h.name as hotel_name,
    b.status as booking_status
  from public.reviews r
  join public.hotels h on h.id = r.hotel_id
  left join public.customers c on c.id = r.customer_id
  left join public.bookings b on b.id = r.booking_id
  where r.status = 'published'
    and (current_role = 'admin' or h.owner_id = current_user_id)
  order by r.created_at desc;
end;
$function$;

revoke all on function public.get_owner_reviews() from public, anon;
grant execute on function public.get_owner_reviews() to authenticated;

