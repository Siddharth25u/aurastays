-- Persistent owner staff directory. Staff entries are an owner-managed roster;
-- they do not create authentication accounts or grant application access.
create table if not exists public.owner_staff (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  role text not null check (length(trim(role)) > 0),
  email text not null,
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists owner_staff_owner_email_unique
  on public.owner_staff (owner_id, lower(email));

alter table public.owner_staff enable row level security;

drop policy if exists "Owners can read their staff" on public.owner_staff;
create policy "Owners can read their staff"
on public.owner_staff for select to authenticated
using (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('owner', 'admin')
  )
);

drop policy if exists "Owners can add their staff" on public.owner_staff;
create policy "Owners can add their staff"
on public.owner_staff for insert to authenticated
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('owner', 'admin')
  )
);

drop policy if exists "Owners can update their staff" on public.owner_staff;
create policy "Owners can update their staff"
on public.owner_staff for update to authenticated
using (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('owner', 'admin')
  )
)
with check (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('owner', 'admin')
  )
);

drop policy if exists "Owners can delete their staff" on public.owner_staff;
create policy "Owners can delete their staff"
on public.owner_staff for delete to authenticated
using (
  owner_id = (select auth.uid())
  and exists (
    select 1 from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role in ('owner', 'admin')
  )
);

grant select, insert, update, delete on table public.owner_staff to authenticated;
