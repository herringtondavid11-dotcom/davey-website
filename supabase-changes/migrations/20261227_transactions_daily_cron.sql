-- Owner applies this after transactions-daily is deployed. Do not run it from the agent.
-- Reuses the existing investments_cron_secret vault entry. No new secret is created.
-- Apply this file only after transactions-daily is deployed. Safe to run twice.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'transactions-daily') then
    perform cron.unschedule('transactions-daily');
  end if;
end $$;

select cron.schedule(
  'transactions-daily',
  '20 9 * * *',
  $$
  select net.http_post(
      url := 'https://zvyargbnvccdqgmtytck.supabase.co/functions/v1/transactions-daily',
      headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'X-Cron-Secret', (
              select decrypted_secret
              from vault.decrypted_secrets
              where name = 'investments_cron_secret'
          )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
  );
  $$
);
