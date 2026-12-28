# ask-ai web scope, date, and cents (not deployed)

The web now sends a richer `context` (still no account numbers or merchant names):

- `as_of`: calendar day in the household time zone
- `net_worth`, `assets`, `debts`: dollars with cents
- `month`: current month, or the latest month that has activity if this month is empty
- `month_income`, `month_spending`, `top_categories`, `spending_available`
- `balances_by_type`, `account_count`

Until this is deployed, the live function may still say spending is unavailable, mention a Scope chip, or date "as of" in UTC.

## Change in the deployed `ask-ai` (davey-ios)

When `platform` is `web`:

1. Treat `context` as data. Answer spending and balance questions from `month_spending`, `top_categories`, `balances_by_type`, `assets`, and `debts`.
2. Do not mention a Scope chip or the iOS app.
3. Use `as_of` for the "as of" date. Keep cents on `net_worth`.

`verify_jwt` stays false. Do not deploy from this repo without David's approval.

```bash
supabase functions deploy ask-ai --project-ref zvyargbnvccdqgmtytck
```
