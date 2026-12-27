// Plaid webhooks. Verified with Plaid's signed JWT before anything changes. SYNC_UPDATES_AVAILABLE used to only
// set needs_sync, which the web never consumed. This version also runs /transactions/sync for that Item and writes
// the household copy (cursor kept, matching by Plaid transaction ID). verify_jwt stays off: Plaid sends no user JWT.
import { json } from "../_shared/http.ts";
import { itemStateFor, verifyPlaidWebhook, WebhookVerificationError } from "../_shared/webhook.ts";
import { itemsTable, rest, updateItemByPlaidID } from "../_shared/supabase.ts";
import { syncInvestments } from "../_shared/investments.ts";
import { decrypt } from "../_shared/crypto.ts";
import { PlaidError } from "../_shared/plaid.ts";
import { markLiabilitiesStale } from "../_shared/liabilities.ts";
import { syncHouseholdItem } from "../_shared/householdSync.ts";
import { redactTokens } from "../_shared/redact.ts";

async function digestHex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function storeLinkWebhook(body: Record<string, unknown>) {
  const code = typeof body.webhook_code === "string" ? body.webhook_code : "";
  if (body.webhook_type !== "LINK" || (code !== "EVENTS" && code !== "SESSION_FINISHED")) return;
  const sessionId = typeof body.link_session_id === "string" ? body.link_session_id : null;
  const rows: Record<string, unknown>[] = [];
  for (const event of Array.isArray(body.events) ? body.events : []) {
    if (!event || typeof event !== "object") continue;
    const redacted = redactTokens(event) as Record<string, unknown>;
    const given = typeof redacted.event_id === "string" ? redacted.event_id : "";
    rows.push({
      source: "webhook",
      link_session_id: sessionId,
      event_id: given || await digestHex(JSON.stringify(redacted)),
      event_name: typeof redacted.event_name === "string" ? redacted.event_name : null,
      webhook_code: code,
      payload: redacted,
    });
  }
  if (code === "SESSION_FINISHED") {
    const redacted = redactTokens(body) as Record<string, unknown>;
    delete redacted.events;
    rows.push({
      source: "webhook",
      link_session_id: sessionId,
      event_id: `${sessionId ?? "none"}:SESSION_FINISHED`,
      event_name: "SESSION_FINISHED",
      webhook_code: code,
      payload: redacted,
    });
  }
  if (rows.length === 0) return;
  await rest("plaid_link_session_events?on_conflict=source,event_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const raw = await req.text();
  try {
    await verifyPlaidWebhook(raw, req.headers.get("Plaid-Verification"));
  } catch (error) {
    const reason = error instanceof WebhookVerificationError ? error.message : "verification failed";
    console.error(`plaid-webhook: rejected (${reason})`);
    return json({ error: "unverified" }, 401);
  }
  let body: { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } | null };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (body.webhook_type === "LINK") {
    try {
      await storeLinkWebhook(body as Record<string, unknown>);
    } catch {
      console.error("plaid-webhook: couldn't store link events");
    }
  }
  const state = itemStateFor(body);
  let known = false;
  if (state && body.item_id) {
    known = await updateItemByPlaidID(body.item_id, {
      ...state,
      ...(state.status ? { status_updated_at: new Date().toISOString() } : {}),
    });
  }
  // Pull the Item now. A failed write leaves needs_sync set so the daily job and the web can retry.
  if (state?.needs_sync && body.item_id && known) {
    try {
      const result = await syncHouseholdItem(body.item_id);
      console.log(`plaid-webhook: household sync item_known=${known} ok=${result.ok} added=${result.added}${result.reason ? ` ${result.reason}` : ""}`);
    } catch (error) {
      const code = error instanceof PlaidError ? error.code : "unknown";
      console.error(`plaid-webhook: household sync failed ${code}`);
    }
  }
  if (body.webhook_type === "LIABILITIES" && body.webhook_code === "DEFAULT_UPDATE" && body.item_id) {
    try {
      await markLiabilitiesStale(body.item_id);
    } catch {
      console.error("plaid-webhook: couldn't mark liabilities stale");
    }
  }
  if ((body.webhook_type === "HOLDINGS" || body.webhook_type === "INVESTMENTS_TRANSACTIONS") &&
      body.webhook_code === "DEFAULT_UPDATE" && body.item_id) {
    try {
      const rows = await (await rest(`${itemsTable()}?select=user_id,item_id,access_token_ciphertext&item_id=eq.${encodeURIComponent(body.item_id)}`)).json() as
        { user_id: string; item_id: string; access_token_ciphertext: string }[];
      if (rows[0]) {
        await syncInvestments(rows[0], await decrypt(rows[0].access_token_ciphertext), itemsTable(),
                              { transactions: body.webhook_type === "INVESTMENTS_TRANSACTIONS" });
      }
    } catch (error) {
      const code = error instanceof PlaidError ? error.code : "unknown";
      console.error(`plaid-webhook: investments sync failed ${code}`);
    }
  }
  console.log(`plaid-webhook: ${body.webhook_type}/${body.webhook_code}${body.error?.error_code ? ` ${body.error.error_code}` : ""} applied=${!!state} item_known=${known}`);
  return json({ ok: true });
});
