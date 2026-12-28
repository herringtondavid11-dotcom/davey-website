# Server changes for Davey on the web

## Transaction calendar days (2026-12-28) — owner deploys functions

New bank writes store each transaction date at noon UTC of that calendar day. Existing rows are not rewritten. The web reads every stored midnight-ish stamp as its UTC date.

1. Deploy `plaid-webhook` from `functions/plaid-webhook` with `verify_jwt` left **false**. Include `functions/_shared/householdApply.ts`.
2. Deploy `transactions-daily` from `functions/transactions-daily` with `verify_jwt` left **false**. Include the same shared apply helper.

No migration. Do not apply anything from this note. `verify_jwt` is unchanged.

## Manual credit limits (2026-12-28) — owner applies

Credit cards can store a limit the bank did not report.

The live table uses `private.is_household_member` and `private.can_write_household`. The migration file in this repo matches that. Do not re-apply it. `verify_jwt` is unchanged.

## Security: 2-step verification, login activity, and database policies (2026-12-28)

The web app changes take effect when the site is deployed. None of the steps below were run against the live project. Apply them one at a time after review. Do not merge until you are ready: merges to main auto-deploy the site.

1. Apply `migrations/20261228_rls_service_tables.sql`. Adds deny policies on the 24 tables that already have RLS and no policies. Clients still cannot read them. Edge Functions keep using the service role.
2. Apply `migrations/20261228_household_helpers_private.sql`. Moves the four household helpers into `private`, updates the matching policies, and updates `push_household_records` so the iPhone app can still save household records.
3. Apply `migrations/20261228_pg_net_grants.sql`. Revokes public execute on `net.http_post`. Does not move or drop `pg_net`.
4. Apply `migrations/20261228_login_activity.sql`. Reads each user's own `auth.sessions` rows (device and IP). Does not change session rows.
5. Apply `migrations/20261228_household_members_lock_identity.sql`. A signed-in user can still change their own display name and AI-history flag. They cannot change `household_id`, `user_id`, or `role`. The iPhone app already updates only those two columns.
6. Deploy `login-activity` from `functions/login-activity` with `verify_jwt` left **false**. Include `functions/_shared/http.ts`. The function checks the caller's session itself.

Dashboard, not a migration:

- Authentication → Sign In / Providers → Email → turn on **Prevent use of leaked passwords**. This uses Have I Been Pwned. It is available on the Pro plan and above. Existing passwords keep working; a leaked password is rejected the next time someone sets or changes a password, and sign-in can report that the password is weak.
- TOTP MFA is already available on the project. Leave it optional. Do not turn on a project-wide MFA requirement.
- Passkeys stay off. Supabase passkey support is experimental and needs a relying-party ID, allowed origins, and iPhone associated domains. Add that later.

`supabase-changes/tests/rls_policy_expectations.sql` and `supabase-changes/tests/household_members_identity.sql` are for a non-production database after the migrations. Do not run them on the live project.

## Statement import files (2026-12-28) — owner applies

The Import page writes transactions and statement details through `push_household_records`. Original files need a private Storage bucket.

1. Apply `migrations/20261228_statement_files.sql`. It creates the private `statement-files` bucket and household-member policies. The bucket is not public.
2. Until that runs, import still saves rows; the page notes that file storage is not set up yet.

Do not apply this from the agent. `verify_jwt` is unchanged.

## Bank transactions sync (2026-12-27) — owner applies, one step at a time

The web app changes in this PR take effect when the site is deployed. The steps below are separate, and none of them were run against the live project.

1. Deploy `plaid-webhook` from `functions/plaid-webhook` with `verify_jwt` left **false**. It still verifies Plaid's signature, then runs `/transactions/sync` for that Item and writes the household records. Matching is by Plaid transaction ID, so a repeat webhook does not add a second copy. Keep the existing webhook URL.
2. Deploy `transactions-daily` from `functions/transactions-daily` with `verify_jwt` **false**. It checks the same `INVESTMENTS_CRON_SECRET` / `X-Cron-Secret` that `investments-daily` already uses. Do not create or rotate a secret.
3. Apply `migrations/20261227_apply_refresh_balances.sql` so Refresh all counts transactions whose account ID the iPhone stored in uppercase.
4. Apply `migrations/20261227_transactions_daily_cron.sql` to schedule the daily job at 09:20 UTC.

Until steps 1–2 and 4 are done, opening the web app still syncs Items whose `needs_sync` flag is set.

Shellpoint and Marcus still need a reconnect; this change does not do that.


> **Updated 2026-10-22:** the real backend is davey-ios `release-candidate`. Deployed already (Mac session):
> `platform: 'web'` in `plaid-link-token`, web CORS on `plaid-link-token` / `plaid-exchange` / `plaid-sync`, and
> `ask-ai` web mode. The web reads the app's data from `household_records` and `household_members` /
> `household_invites` / `profiles` directly (RLS), so no function is needed for reading. The only remaining change is
> **`davey-ios/web-cors.patch`**. The older files in `functions/` here predate seeing the real code: ignore them
> (keep `login-activity` only if you want cross-device login history in Settings).

## Apply the web CORS patch (≈5 min)

```bash
cd <davey-ios> && git checkout release-candidate && git pull
git apply <davey-website>/supabase-changes/davey-ios/web-cors.patch   # verified: applies cleanly to be86f94
supabase functions deploy household-invite household-remove-member household-leave link-support \
  plaid-item-remove plaid-link-session --project-ref zvyargbnvccdqgmtytck
```

It adds `{ cors: "app" }` (only https://daveypersonalfinance.com and www) to the six functions the web calls for:
inviting / removing / leaving a household partner, Report to Plaid, disconnecting a bank, and Link diagnostics.
Until then those buttons explain that the action needs a server update (Report to Plaid falls back to email).

## Original Phase 1–3 notes

Nothing here is deployed. Deploy from the iOS repo (`supabase/functions/…`) with
`supabase functions deploy <name> --project-ref zvyargbnvccdqgmtytck`. Every function the browser calls needs
`_shared/cors.ts` (OPTIONS preflight + `Access-Control-Allow-Origin: https://daveypersonalfinance.com`).

| Change | Files | Web feature | Without it |
|---|---|---|---|
| **Required** `plaid-link-token` accepts `platform:'web'` | `functions/plaid-link-token/*`, `_shared/cors.ts` | Connect a Bank | Can't connect banks on the web |
| **Required** CORS on `plaid-exchange`, `plaid-sync` | add `_shared/cors.ts` calls | Connect a Bank | Browser blocks the calls |
| Update mode (Reconnect) | wire `_shared/access-token.ts` `decryptAccessToken` | Accounts › Reconnect | Web says "Reconnect in the app" |
| `plaid-report-issue` + `migrations/20261022_plaid_issue_reports.sql` | `functions/plaid-report-issue` | Connection help › Report to Plaid | Pre-filled email instead |
| `login-activity` | `functions/login-activity` | Settings › Login activity | Shows this browser + last sign-in only |
| `household-invite` (contract below; write against your household tables) | — | Household › Create invite link | Web says "send the invite from the app" |
| CORS on `ask-ai` + accept `context` | see `functions/ask-ai/PATCH.md` | Ask AI panel | Panel explains AI is app-only for now |

## `household-invite` contract (implement in the iOS repo next to `household-invite-preview`)

- `POST` with the user's JWT, body `{ platform: 'web', first_name?: string, email?: string, role: 'member' | 'viewer' }`.
- Only a household owner may create invites (403 otherwise). Create the same invite row the app creates.
- Reply `{ token }` (the web builds `https://daveypersonalfinance.com/join?t=<token>`) or `{ url }`.
- Must include CORS (`_shared/cors.ts`).
