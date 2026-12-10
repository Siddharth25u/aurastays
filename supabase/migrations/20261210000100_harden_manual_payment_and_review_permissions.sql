-- Harden manual payment authorization and owner review replies.
-- A NULL role must never pass a PL/pgSQL IF guard.
create or replace function public.confirm_manual_payment(p_booking_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_hotel_id uuid;
  v_booking_status text;
  v_payment_status text;
  v_role text;
begin
  if v_user_id is null then
    raise exception 'Sign in required.';
  end if;

  select ur.role
    into v_role
  from public.user_roles ur
  where ur.user_id = v_user_id;

  if v_role is null or v_role not in ('owner', 'admin') then
    raise exception 'Owner or admin access required.';
  end if;

  select b.hotel_id, b.status, p.status
    into v_hotel_id, v_booking_status, v_payment_status
  from public.bookings b
  join public.payments p on p.booking_id = b.id
  where b.id = p_booking_id
  for update of b, p;

  if not found then
    raise exception 'Booking not found.';
  end if;

  if v_role <> 'admin' and not exists (
    select 1
    from public.hotels h
    where h.id = v_hotel_id
      and h.owner_id = v_user_id
  ) then
    raise exception 'You do not manage this property.';
  end if;

  if lower(coalesce(v_booking_status, '')) <> 'pending'
     or lower(coalesce(v_payment_status, '')) <> 'pending' then
    raise exception 'Only pending bookings and payments can be verified.';
  end if;

  update public.payments
  set status = 'paid', paid_at = now()
  where booking_id = p_booking_id and status = 'pending';

  if not found then
    raise exception 'Payment status changed before verification. Refresh and try again.';
  end if;

  update public.bookings
  set status = 'confirmed', updated_at = now()
  where id = p_booking_id and status = 'pending';

  if not found then
    raise exception 'Booking status changed before verification. Refresh and try again.';
  end if;

  return true;
end;
$$;

revoke all on function public.confirm_manual_payment(uuid) from public, anon;
grant execute on function public.confirm_manual_payment(uuid) to authenticated;

-- RLS controls which review rows an owner can update; column privileges
-- ensure they can only update the owner-reply fields, not guest ratings/comments.
revoke update on table public.reviews from authenticated;
grant update (owner_reply, owner_replied_at) on table public.reviews to authenticated;
