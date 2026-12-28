-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- Move the four household SECURITY DEFINER helpers out of the exposed public API schema.
-- Row-level security still calls them as the signed-in user. The iPhone app calls
-- push_household_records, which is updated here to use the private helper.
-- search_path is empty and every name is schema-qualified.

create schema if not exists private;

create or replace function private.is_household_member(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.household_members
    where household_id = p_household and user_id = (select auth.uid())
  );
$$;

create or replace function private.is_household_owner(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.households
    where id = p_household and owner_id = (select auth.uid())
  );
$$;

create or replace function private.can_write_household(p_household uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_household_owner(p_household) or exists (
    select 1
    from public.households h
    join public.household_members m on m.household_id = h.id
    where h.id = p_household
      and m.user_id = (select auth.uid())
      and (h.member_access_until is null or h.member_access_until > now())
  );
$$;

create or replace function private.shares_household_with(p_user text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user = (select auth.uid())::text or exists (
    select 1
    from public.household_members me
    join public.household_members them on them.household_id = me.household_id
    where me.user_id = (select auth.uid()) and them.user_id::text = p_user
  );
$$;

revoke all on function private.is_household_member(uuid) from public, anon;
revoke all on function private.is_household_owner(uuid) from public, anon;
revoke all on function private.can_write_household(uuid) from public, anon;
revoke all on function private.shares_household_with(text) from public, anon;

grant usage on schema private to authenticated, service_role;
grant execute on function private.is_household_member(uuid) to authenticated, service_role;
grant execute on function private.is_household_owner(uuid) to authenticated, service_role;
grant execute on function private.can_write_household(uuid) to authenticated, service_role;
grant execute on function private.shares_household_with(text) to authenticated, service_role;

-- Existing policies keep the same household rules. Only the helper schema changes.
drop policy if exists future_settings_select on public.future_settings;
drop policy if exists future_settings_insert on public.future_settings;
drop policy if exists future_settings_update on public.future_settings;
drop policy if exists future_settings_delete on public.future_settings;
create policy future_settings_select on public.future_settings for select to authenticated
  using ((select private.is_household_member(household_id)));
create policy future_settings_insert on public.future_settings for insert to authenticated
  with check ((select private.can_write_household(household_id)));
create policy future_settings_update on public.future_settings for update to authenticated
  using ((select private.can_write_household(household_id)))
  with check ((select private.can_write_household(household_id)));
create policy future_settings_delete on public.future_settings for delete to authenticated
  using ((select private.can_write_household(household_id)));

drop policy if exists household_invites_select on public.household_invites;
create policy household_invites_select on public.household_invites for select to authenticated
  using (private.is_household_owner(household_id));

drop policy if exists household_members_select on public.household_members;
create policy household_members_select on public.household_members for select to authenticated
  using (private.is_household_member(household_id));

drop policy if exists household_records_select on public.household_records;
drop policy if exists household_records_insert on public.household_records;
drop policy if exists household_records_update on public.household_records;
create policy household_records_select on public.household_records for select to authenticated
  using (private.is_household_member(household_id));
create policy household_records_insert on public.household_records for insert to authenticated
  with check (private.can_write_household(household_id) and changed_by = (select auth.uid()));
create policy household_records_update on public.household_records for update to authenticated
  using (private.can_write_household(household_id))
  with check (private.can_write_household(household_id) and changed_by = (select auth.uid()));

drop policy if exists households_select on public.households;
create policy households_select on public.households for select to authenticated
  using (private.is_household_member(id));

drop policy if exists income_scenarios_select on public.income_scenarios;
drop policy if exists income_scenarios_insert on public.income_scenarios;
drop policy if exists income_scenarios_update on public.income_scenarios;
drop policy if exists income_scenarios_delete on public.income_scenarios;
create policy income_scenarios_select on public.income_scenarios for select to authenticated
  using ((select private.is_household_member(household_id)));
create policy income_scenarios_insert on public.income_scenarios for insert to authenticated
  with check ((select private.can_write_household(household_id)));
create policy income_scenarios_update on public.income_scenarios for update to authenticated
  using ((select private.can_write_household(household_id)))
  with check ((select private.can_write_household(household_id)));
create policy income_scenarios_delete on public.income_scenarios for delete to authenticated
  using ((select private.can_write_household(household_id)));

drop policy if exists income_settings_select on public.income_settings;
drop policy if exists income_settings_insert on public.income_settings;
drop policy if exists income_settings_update on public.income_settings;
drop policy if exists income_settings_delete on public.income_settings;
create policy income_settings_select on public.income_settings for select to authenticated
  using ((select private.is_household_member(household_id)));
create policy income_settings_insert on public.income_settings for insert to authenticated
  with check ((select private.can_write_household(household_id)));
create policy income_settings_update on public.income_settings for update to authenticated
  using ((select private.can_write_household(household_id)))
  with check ((select private.can_write_household(household_id)));
create policy income_settings_delete on public.income_settings for delete to authenticated
  using ((select private.can_write_household(household_id)));

drop policy if exists income_sources_select on public.income_sources;
drop policy if exists income_sources_insert on public.income_sources;
drop policy if exists income_sources_update on public.income_sources;
drop policy if exists income_sources_delete on public.income_sources;
create policy income_sources_select on public.income_sources for select to authenticated
  using ((select private.is_household_member(household_id)));
create policy income_sources_insert on public.income_sources for insert to authenticated
  with check ((select private.can_write_household(household_id)));
create policy income_sources_update on public.income_sources for update to authenticated
  using ((select private.can_write_household(household_id)))
  with check ((select private.can_write_household(household_id)));
create policy income_sources_delete on public.income_sources for delete to authenticated
  using ((select private.can_write_household(household_id)));

drop policy if exists investment_holdings_read on public.investment_holdings;
drop policy if exists investment_transactions_read on public.investment_transactions;
drop policy if exists investment_snapshots_read on public.investment_snapshots;
create policy investment_holdings_read on public.investment_holdings for select to authenticated
  using (private.shares_household_with(user_id));
create policy investment_transactions_read on public.investment_transactions for select to authenticated
  using (private.shares_household_with(user_id));
create policy investment_snapshots_read on public.investment_snapshots for select to authenticated
  using (private.shares_household_with(user_id));

create or replace function public.push_household_records(p_household uuid, p_records jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
    applied integer;
begin
    if not private.can_write_household(p_household) then
        raise exception 'household_read_only' using errcode = '42501';
    end if;
    with incoming as (
        select (r->>'entity') as entity, (r->>'id')::uuid as id, coalesce(r->'payload', '{}'::jsonb) as payload,
               (r->>'updated_at')::timestamptz as updated_at, coalesce((r->>'deleted')::boolean, false) as deleted
        from jsonb_array_elements(p_records) r
    ), upserted as (
        insert into public.household_records as h (household_id, entity, id, payload, updated_at, deleted, changed_by)
        select p_household, entity, id, payload, updated_at, deleted, (select auth.uid()) from incoming
        on conflict (household_id, entity, id) do update
            set payload = excluded.payload, updated_at = excluded.updated_at, deleted = excluded.deleted,
                changed_by = excluded.changed_by, version = nextval('public.household_records_version_seq')
            where excluded.updated_at >= h.updated_at
        returning 1
    )
    select count(*) into applied from upserted;
    return applied;
end;
$$;

drop function if exists public.can_write_household(uuid);
drop function if exists public.is_household_member(uuid);
drop function if exists public.is_household_owner(uuid);
drop function if exists public.shares_household_with(text);
