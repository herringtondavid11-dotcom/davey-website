// Bank transactions used to arrive only when someone clicked Accounts › Refresh all. Plaid's webhook sets
// needs_sync, and the old iPhone app was the only client that acted on it. On the web, opening the app now
// syncs every flagged Item (cursor-based, so a second pass adds nothing). Refresh all still works the same.
import { itemStatuses } from './plaid'
import { refreshBank } from './refreshBank'
import { reloadDaveyData, type DaveyData } from './serverData'

const LOGIN = /login|expir|disconnect|revoked/

let ran: Promise<boolean> | null = null

/** Item IDs the server says have updates waiting, skipping banks that need a sign-in. */
export function itemsNeedingSync(items: { item_id: string; needs_sync?: boolean; status?: string }[]): string[] {
  return items
    .filter((item) => item.needs_sync && !LOGIN.test((item.status ?? 'ok').toLowerCase()))
    .map((item) => item.item_id)
}

/** Once per page load: pull flagged banks and share the result. True when a sync ran. */
export function syncFlaggedOnce(load: () => Promise<DaveyData>): Promise<boolean> {
  ran ??= (async () => {
    const flagged = itemsNeedingSync(await itemStatuses())
    if (!flagged.length) return false
    const data = await load()
    let changed = false
    for (const itemId of flagged) {
      const result = await refreshBank(itemId, data).catch(() => null)
      if (result) changed = true
    }
    if (changed) await reloadDaveyData()
    return changed
  })().catch(() => {
    ran = null
    return false
  })
  return ran
}

/** Tests only. */
export function resetAutoSync() {
  ran = null
}
