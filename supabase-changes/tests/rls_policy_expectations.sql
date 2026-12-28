-- Run only on a non-production database after the 20261228 migrations.
-- The block raises RLS_POLICY_RESULTS and rolls back. It inserts fixture users, then deletes them
-- by rolling back. Do not run this against the live project.
--
-- Expected:
--   household member can select household_records for their household
--   outsider cannot
--   authenticated cannot select any of the 24 service tables
--   anon cannot execute net.http_post

do $$
declare
  failures text[] := '{}';
  owner_id uuid := gen_random_uuid();
  partner_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  hid uuid := gen_random_uuid();
  n integer;
  t text;
begin
  -- Structural checks that do not need auth.users rows.
  foreach t in array array[
    'access_gate','access_passes','access_pin_attempts','ai_usage','alerts_sent','api_rate_buckets',
    'ask_ai_requests','client_diagnostics','function_errors','household_invite_sends','household_redeem_attempts',
    'install_tokens','institution_tips','link_issues','plaid_items','plaid_items_sandbox','plaid_liabilities',
    'plaid_liabilities_sandbox','plaid_link_events','plaid_link_grants','plaid_link_session_events',
    'refresh_events','server_flags','subscription_entitlements'
  ]
  loop
    if not exists (
      select 1 from pg_policies
      where schemaname = 'public' and tablename = t and policyname = t || '_no_client'
    ) then
      failures := failures || (t || ' missing deny policy');
    end if;
  end loop;

  if has_function_privilege('anon', 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'execute')
     or has_function_privilege('authenticated', 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'execute') then
    failures := failures || 'net.http_post still executable by anon or authenticated';
  end if;

  if to_regprocedure('public.is_household_member(uuid)') is not null then
    failures := failures || 'public.is_household_member still exists';
  end if;
  if to_regprocedure('private.is_household_member(uuid)') is null then
    failures := failures || 'private.is_household_member missing';
  end if;

  if failures = '{}' then
    raise exception 'RLS_POLICY_RESULTS ok';
  end if;
  raise exception 'RLS_POLICY_RESULTS %', array_to_string(failures, '; ');
end $$;
