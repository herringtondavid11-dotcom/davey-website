-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- household_members_update_self lets a signed-in user update their own row, and the live
-- grants currently allow UPDATE on every column, including household_id, user_id, and role.
-- Changing household_id would attach that user to another household, and every household
-- policy reads membership from this table. The iPhone app and the web app only update
-- display_name and hide_ai_history. Edge Functions use the service role and are unchanged.
-- No membership rows are inserted, updated, or deleted by this migration.

revoke insert, update, delete, truncate, references, trigger
  on table public.household_members from anon, authenticated, public;

grant select on table public.household_members to authenticated;
grant update (display_name, hide_ai_history) on table public.household_members to authenticated;

drop policy if exists household_members_update_self on public.household_members;
create policy household_members_update_self on public.household_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.household_members_lock_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Signed-in clients cannot move a membership to another household or change who it belongs to.
  -- The service role and the database owner can still repair rows.
  if current_user in ('authenticated', 'anon') then
    if new.household_id is distinct from old.household_id
       or new.user_id is distinct from old.user_id
       or new.role is distinct from old.role
       or new.joined_at is distinct from old.joined_at then
      raise exception 'household membership identity cannot be changed'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists household_members_lock_identity on public.household_members;
create trigger household_members_lock_identity
  before update on public.household_members
  for each row execute function public.household_members_lock_identity();

revoke all on function public.household_members_lock_identity() from public, anon, authenticated;
