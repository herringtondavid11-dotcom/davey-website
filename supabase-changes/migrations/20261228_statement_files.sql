-- Owner applies this after reviewing the PR. Do not run it from the agent.
-- Private bucket for original statement uploads. Household members only. Never public.
-- Statement details themselves live in household_records (entity statementDetail / importBatch),
-- which already uses household RLS and push_household_records.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'statement-files',
  'statement-files',
  false,
  15728640,
  array['text/csv', 'text/plain', 'application/pdf', 'application/x-ofx', 'application/vnd.intu.qfx', 'application/octet-stream']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Path: {household_id}/{batch_id}/{filename}

drop policy if exists "statement files household read" on storage.objects;
create policy "statement files household read"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'statement-files'
  and (storage.foldername(name))[1] in (
    select household_id::text from public.household_members where user_id = (select auth.uid())
  )
);

drop policy if exists "statement files household insert" on storage.objects;
create policy "statement files household insert"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'statement-files'
  and (storage.foldername(name))[1] in (
    select household_id::text from public.household_members where user_id = (select auth.uid())
  )
);

-- Needed if the client retries an upload of the same path. No delete policy: undo keeps the original file.
drop policy if exists "statement files household update" on storage.objects;
create policy "statement files household update"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'statement-files'
  and (storage.foldername(name))[1] in (
    select household_id::text from public.household_members where user_id = (select auth.uid())
  )
)
with check (
  bucket_id = 'statement-files'
  and (storage.foldername(name))[1] in (
    select household_id::text from public.household_members where user_id = (select auth.uid())
  )
);
