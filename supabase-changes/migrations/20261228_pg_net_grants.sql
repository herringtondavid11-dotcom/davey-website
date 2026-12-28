-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- pg_net  is installed in public and is not relocatable. DROP EXTENSION would empty
-- net.http_request_queue and break the investments-daily and transactions-daily cron jobs,
-- which call net.http_post as postgres. Leave the extension where it is.
-- The functions live in schema net, which the Data API does not expose. PUBLIC can still
-- execute them. Revoke that. Cron keeps working because it runs as postgres.

revoke all on schema net from public, anon, authenticated;
revoke all on all functions in schema net from public, anon, authenticated;
revoke all on all tables in schema net from public, anon, authenticated;
revoke all on all sequences in schema net from public, anon, authenticated;

grant usage on schema net to postgres, service_role;
grant execute on all functions in schema net to postgres, service_role;
