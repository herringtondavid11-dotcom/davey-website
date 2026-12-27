// Daily bank sync (pg_cron). Catches Items whose webhook was missed, and Items Plaid finished updating after a
// manual refresh. Same cursor rules as the webhook: match by Plaid transaction ID, never save an empty cursor.
// Called only by the scheduler, with the same X-Cron-Secret investments-daily already uses.
// verify_jwt stays off: the scheduler sends no user JWT.
import { HttpError, handle, json } from "../_shared/http.ts";
import { syncFlaggedItems } from "../_shared/householdSync.ts";

Deno.serve(handle(async (req) => {
  const secret = Deno.env.get("INVESTMENTS_CRON_SECRET") ?? "";
  if (secret.length < 32 || req.headers.get("X-Cron-Secret") !== secret) {
    throw new HttpError(401, "unauthorized", "Scheduler only.");
  }
  const summary = await syncFlaggedItems();
  console.log(`transactions-daily: items=${summary.items} synced=${summary.synced} failed=${summary.failed}`);
  return json(summary);
}));
