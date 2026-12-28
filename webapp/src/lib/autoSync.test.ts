import { describe, expect, it } from 'vitest'
import { itemsNeedingSync } from './autoSync'
import { rememberRefreshCheck, resetRefreshChecks } from './staleSync'

describe('itemsNeedingSync', () => {
  it('syncs flagged healthy banks and skips ones that need a sign-in', () => {
    resetRefreshChecks()
    expect(itemsNeedingSync([
      { item_id: 'varo', needs_sync: true, status: 'ok' },
      { item_id: 'shellpoint', needs_sync: true, status: 'login_required' },
      { item_id: 'chime', needs_sync: false, status: 'ok' },
    ])).toEqual(['varo'])
  })

  it('does not keep pulling a bank whose last refresh was stale with no error', () => {
    resetRefreshChecks()
    rememberRefreshCheck('varo', 'stale', '2026-12-28T03:00:00.000Z')
    expect(itemsNeedingSync([
      { item_id: 'varo', needs_sync: true, status: 'ok' },
    ], Date.parse('2026-12-28T04:00:00.000Z'))).toEqual([])
    resetRefreshChecks()
  })
})
