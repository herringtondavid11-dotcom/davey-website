// Pull /transactions/sync for one Item and write the household copy. Used by the Plaid webhook and the daily job.
// The cursor lives on the household bankConnection. An empty cursor is never saved. needs_sync clears only after
// the household write succeeds, so a failed write is retried.
import { decrypt } from "./crypto.ts";
import { plaid, PlaidError, toAppAccount, toAppTransaction, type PlaidAccount, type PlaidTransaction } from "./plaid.ts";
import { itemsTable, rest } from "./supabase.ts";
import { applySync, type HouseholdRecord, type SyncAccount, type SyncTx } from "./householdApply.ts";

interface ItemRow {
  user_id: string;
  item_id: string;
  access_token_ciphertext: string;
  status?: string | null;
}

async function householdFor(userId: string): Promise<string | null> {
  const rows = await (await rest(`household_members?select=household_id&user_id=eq.${encodeURIComponent(userId)}`)).json() as { household_id: string }[];
  return rows[0]?.household_id ?? null;
}

async function records(household: string, entity: string): Promise<HouseholdRecord[]> {
  const all: HouseholdRecord[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await (await rest(
      `household_records?select=household_id,entity,id,payload,updated_at,deleted&household_id=eq.${encodeURIComponent(household)}&entity=eq.${entity}&deleted=eq.false&order=id&offset=${from}&limit=1000`,
    )).json() as HouseholdRecord[];
    all.push(...page);
    if (page.length < 1000) return all;
  }
}

async function syncPages(accessToken: string, cursor: string | undefined) {
  const added: PlaidTransaction[] = [];
  const modified: PlaidTransaction[] = [];
  const removed: string[] = [];
  let accounts: PlaidAccount[] = [];
  let next = cursor;
  let hasMore = true;
  for (let page = 0; hasMore && page < 20; page++) {
    const result = await plaid<{
      added: PlaidTransaction[];
      modified: PlaidTransaction[];
      removed: { transaction_id: string }[];
      accounts: PlaidAccount[];
      next_cursor: string;
      has_more: boolean;
    }>("/transactions/sync", { access_token: accessToken, count: 500, ...(next ? { cursor: next } : {}) });
    added.push(...result.added);
    modified.push(...result.modified);
    removed.push(...result.removed.map((r) => r.transaction_id));
    accounts = result.accounts;
    next = result.next_cursor;
    hasMore = result.has_more;
  }
  return { added, modified, removed, accounts, nextCursor: next ?? null };
}

async function writeChanges(household: string, changes: ReturnType<typeof applySync>) {
  const updatedAt = new Date().toISOString();
  for (let i = 0; i < changes.length; i += 200) {
    const batch = changes.slice(i, i + 200).map((c) => ({
      household_id: household,
      entity: c.entity,
      id: c.id,
      payload: c.payload,
      updated_at: updatedAt,
      deleted: c.deleted === true,
    }));
    await rest("household_records?on_conflict=household_id,entity,id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(batch),
    });
  }
}

export async function syncHouseholdItem(itemId: string): Promise<{ ok: boolean; added: number; reason?: string }> {
  const rows = await (await rest(
    `${itemsTable()}?select=user_id,item_id,access_token_ciphertext,status&item_id=eq.${encodeURIComponent(itemId)}`,
  )).json() as ItemRow[];
  const item = rows[0];
  if (!item) return { ok: false, added: 0, reason: "item_not_found" };
  if (item.status && /login|expir|disconnect|revoked/.test(item.status)) {
    return { ok: false, added: 0, reason: item.status };
  }
  const household = await householdFor(item.user_id);
  if (!household) return { ok: false, added: 0, reason: "no_household" };

  const [banks, accounts, transactions, categories] = await Promise.all([
    records(household, "bankConnection"),
    records(household, "account"),
    records(household, "transaction"),
    records(household, "category"),
  ]);
  const bank = banks.find((b) => b.payload.itemID === itemId);
  if (!bank) return { ok: false, added: 0, reason: "no_connection" };

  let token: string;
  try {
    token = await decrypt(item.access_token_ciphertext);
  } catch {
    return { ok: false, added: 0, reason: "decrypt_failed" };
  }

  const cursor = typeof bank.payload.cursor === "string" && bank.payload.cursor ? bank.payload.cursor : undefined;
  let pages;
  try {
    pages = await syncPages(token, cursor);
  } catch (error) {
    if (error instanceof PlaidError && error.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") {
      pages = await syncPages(token, cursor);
    } else if (error instanceof PlaidError && error.code === "ITEM_LOGIN_REQUIRED") {
      await rest(`${itemsTable()}?item_id=eq.${encodeURIComponent(itemId)}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ status: "login_required", status_updated_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
      });
      return { ok: false, added: 0, reason: "login_required" };
    } else {
      throw error;
    }
  }

  const categoryIdByName = new Map<string, string>();
  for (const c of categories) if (typeof c.payload.name === "string") categoryIdByName.set(c.payload.name, c.id);

  const bankAccounts = accounts.filter((a) => String(a.payload.bankConnectionID ?? "").toLowerCase() === bank.id.toLowerCase()
    || pages.accounts.some((p) => p.account_id === a.payload.externalID));
  const accountIds = new Set(bankAccounts.map((a) => a.id.toLowerCase()));
  const bankTx = transactions.filter((t) => accountIds.has(String(t.payload.accountID ?? "").toLowerCase()));

  const changes = applySync({
    bank,
    accounts: bankAccounts,
    transactions: bankTx,
    added: pages.added.map(toAppTransaction) as SyncTx[],
    modified: pages.modified.map(toAppTransaction) as SyncTx[],
    removed: pages.removed,
    plaidAccounts: pages.accounts.map((a) => toAppAccount(a)) as SyncAccount[],
    nextCursor: pages.nextCursor,
    categoryIdByName,
  });
  await writeChanges(household, changes);
  await rest(`${itemsTable()}?item_id=eq.${encodeURIComponent(itemId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ needs_sync: false, updated_at: new Date().toISOString() }),
  });
  const added = changes.filter((c) => c.entity === "transaction" && !c.deleted && !bankTx.some((t) => t.id === c.id)).length;
  return { ok: true, added };
}

export async function syncFlaggedItems(): Promise<{ items: number; synced: number; failed: number }> {
  const items = await (await rest(`${itemsTable()}?select=item_id,status,needs_sync`)).json() as { item_id: string; status?: string; needs_sync?: boolean }[];
  let synced = 0, failed = 0;
  for (const item of items) {
    if (item.status && /login|expir|disconnect|revoked/.test(item.status)) continue;
    try {
      const result = await syncHouseholdItem(item.item_id);
      if (result.ok) synced++;
      else failed++;
    } catch (error) {
      failed++;
      const code = error instanceof PlaidError ? error.code : "unknown";
      console.error(`transactions sync failed ${item.item_id} ${code}`);
    }
  }
  return { items: items.length, synced, failed };
}
