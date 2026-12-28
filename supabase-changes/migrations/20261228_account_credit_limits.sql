-- Manual credit limits for cards whose bank did not report a limit.
-- Additive only: one new table, household RLS, and grants. Does not change
-- existing tables or rows. Apply this file on its own.
--
-- The web app works without this table: it keeps limits in localStorage
-- until the table exists, then shares them with the household.
--
-- Both partners can read (private.is_household_member). Writes use private.can_write_household.
-- The helpers live in the private schema after 20261228_household_helpers_private.sql.

create table public.account_credit_limits (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  account_id text not null,
  credit_limit numeric(14, 2) not null check (credit_limit > 0 and credit_limit <= 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid() references auth.users (id) on delete set null,
  unique (household_id, account_id)
);

comment on table public.account_credit_limits is
  'User-entered credit limits for cards with no bank-reported limit. Read by every household member; writes follow private.can_write_household.';

alter table public.account_credit_limits enable row level security;

create policy account_credit_limits_select on public.account_credit_limits
  for select to authenticated
  using ((select private.is_household_member(household_id)));

create policy account_credit_limits_insert on public.account_credit_limits
  for insert to authenticated
  with check ((select private.can_write_household(household_id)));

create policy account_credit_limits_update on public.account_credit_limits
  for update to authenticated
  using ((select private.can_write_household(household_id)))
  with check ((select private.can_write_household(household_id)));

create policy account_credit_limits_delete on public.account_credit_limits
  for delete to authenticated
  using ((select private.can_write_household(household_id)));

revoke all on table public.account_credit_limits from public, anon;
grant select, insert, update, delete on table public.account_credit_limits to authenticated, service_role;
