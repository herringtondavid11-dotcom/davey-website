-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- auth.audit_log_entries is empty on this project. Session rows already store the user agent
-- and IP for each sign-in. This replaces the login_activity reader so Settings can show the device.
-- Only the service role may call it. The edge function checks the caller's session first.
-- No session rows are inserted, updated, or deleted.

create or replace function public.login_activity(p_user uuid, p_limit integer default 20)
returns table(created_at timestamptz, action text, ip_address text, user_agent text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.created_at, 'login'::text, host(s.ip), s.user_agent
  from auth.sessions s
  where s.user_id = p_user
  order by s.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

revoke all on function public.login_activity(uuid, integer) from public, anon, authenticated;
grant execute on function public.login_activity(uuid, integer) to service_role;
