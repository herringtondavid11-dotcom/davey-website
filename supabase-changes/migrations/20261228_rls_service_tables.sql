-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- These 24 tables already have RLS on and no policies, so anon and authenticated currently see no rows.
-- The iPhone app and the web app reach them only through Edge Functions that use the service role.
-- Explicit deny policies keep that lock and satisfy the advisor. No table data is changed.
-- Client TRUNCATE is revoked because TRUNCATE ignores row-level security. Other grants stay as they are.

do $$
declare
  t text;
begin
  foreach t in array array[
    'access_gate',
    'access_passes',
    'access_pin_attempts',
    'ai_usage',
    'alerts_sent',
    'api_rate_buckets',
    'ask_ai_requests',
    'client_diagnostics',
    'function_errors',
    'household_invite_sends',
    'household_redeem_attempts',
    'install_tokens',
    'institution_tips',
    'link_issues',
    'plaid_items',
    'plaid_items_sandbox',
    'plaid_liabilities',
    'plaid_liabilities_sandbox',
    'plaid_link_events',
    'plaid_link_grants',
    'plaid_link_session_events',
    'refresh_events',
    'server_flags',
    'subscription_entitlements'
  ]
  loop
    execute format('revoke truncate, trigger, references on table public.%I from anon, authenticated, public', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_client', t);
    execute format(
      'create policy %I on public.%I as restrictive for all to anon, authenticated using (false) with check (false)',
      t || '_no_client',
      t
    );
  end loop;
end $$;
