# Server changes for Davey on the web

## Manual credit limits (2026-12-28) — owner applies

Credit cards can store a limit the bank did not report.

1. Apply `migrations/20261228_account_credit_limits.sql`. It creates `account_credit_limits` with household RLS.
2. Until that runs, a limit entered on Credit cards stays in this browser.

Do not apply this from the agent. `verify_jwt` is unchanged.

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
