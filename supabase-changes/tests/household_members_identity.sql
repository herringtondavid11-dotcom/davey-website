-- Run only on a non-production database after 20261228_household_members_lock_identity.sql.
-- Rolls back. Do not run this against the live project.
--
-- Expected:
--   a member can update their own display_name
--   the same member cannot change household_id, user_id, or role
--   another household's member cannot update that row

do $$
declare
  failures text[] := '{}';
begin
  if has_column_privilege('authenticated', 'public.household_members', 'household_id', 'update') then
    failures := failures || 'authenticated can still update household_id';
  end if;
  if has_column_privilege('authenticated', 'public.household_members', 'user_id', 'update') then
    failures := failures || 'authenticated can still update user_id';
  end if;
  if has_column_privilege('authenticated', 'public.household_members', 'role', 'update') then
    failures := failures || 'authenticated can still update role';
  end if;
  if not has_column_privilege('authenticated', 'public.household_members', 'display_name', 'update') then
    failures := failures || 'authenticated cannot update display_name';
  end if;
  if not has_column_privilege('authenticated', 'public.household_members', 'hide_ai_history', 'update') then
    failures := failures || 'authenticated cannot update hide_ai_history';
  end if;
  if has_table_privilege('authenticated', 'public.household_members', 'truncate') then
    failures := failures || 'authenticated can truncate household_members';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgname = 'household_members_lock_identity'
  ) then
    failures := failures || 'identity trigger missing';
  end if;

  if failures = '{}' then
    raise exception 'HOUSEHOLD_MEMBERS_IDENTITY ok';
  end if;
  raise exception 'HOUSEHOLD_MEMBERS_IDENTITY %', array_to_string(failures, '; ');
end $$;
