-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- Refresh balances must count transactions whose accountID was stored in uppercase by the iPhone app.
-- Stored rows are not rewritten.

create or replace function public.apply_refresh_balances(p_household uuid, p_user uuid, p_updates jsonb)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
    applied integer := 0;
    upd jsonb;
    acc record;
    tx_sum bigint;
    bank_balance bigint;
    current_cents bigint;
    is_liability boolean;
    new_payload jsonb;
    n integer;
begin
    if not exists (
        select 1 from household_members where household_id = p_household and user_id = p_user
    ) then
        raise exception 'not_member' using errcode = 'P0001';
    end if;

    for upd in select value from jsonb_array_elements(coalesce(p_updates, '[]'::jsonb))
    loop
        if upd->>'kind' = 'account'
           and coalesce(upd->>'external_id', '') <> ''
           and upd->>'current_balance_cents' ~ '^-?[0-9]+$'
        then
            current_cents := (upd->>'current_balance_cents')::bigint;
            is_liability := coalesce((upd->>'is_liability')::boolean, false);
            bank_balance := case when is_liability then -current_cents else current_cents end;
            for acc in
                select id, payload from household_records
                where household_id = p_household and entity = 'account' and deleted is not true
                  and payload->>'externalID' = upd->>'external_id'
                  and coalesce(payload->>'isArchived', 'false') <> 'true'
            loop
                select coalesce(sum(
                    case when payload->>'amount' ~ '^-?[0-9]+(\.[0-9]+)?$'
                         then trunc((payload->>'amount')::numeric)::bigint
                         else 0 end
                ), 0)::bigint into tx_sum
                from household_records
                where household_id = p_household and entity = 'transaction' and deleted is not true
                  and lower(payload->>'accountID') = lower(acc.id::text);
                new_payload := acc.payload || jsonb_build_object('startingBalance', bank_balance - tx_sum);
                if upd->>'available_balance_cents' ~ '^-?[0-9]+$' then
                    new_payload := new_payload || jsonb_build_object('availableBalance', (upd->>'available_balance_cents')::bigint);
                end if;
                update household_records
                   set payload = new_payload,
                       updated_at = now(),
                       changed_by = p_user,
                       version = nextval('household_records_version_seq')
                 where household_id = p_household and entity = 'account' and id = acc.id;
                applied := applied + 1;
            end loop;
        elsif upd->>'kind' = 'connection' and coalesce(upd->>'item_id', '') <> '' then
            update household_records
               set payload = payload
                    || case when coalesce(upd->>'last_synced_at', '') <> ''
                            then jsonb_build_object('lastSyncedAt', upd->>'last_synced_at')
                            else '{}'::jsonb end
                    || case when coalesce(upd->>'status', '') <> ''
                            then jsonb_build_object('status', upd->>'status')
                            else '{}'::jsonb end,
                   updated_at = now(),
                   changed_by = p_user,
                   version = nextval('household_records_version_seq')
             where household_id = p_household and entity = 'bankConnection' and deleted is not true
               and payload->>'itemID' = upd->>'item_id';
            get diagnostics n = row_count;
            applied := applied + n;
        end if;
    end loop;
    return applied;
end;
$function$;
