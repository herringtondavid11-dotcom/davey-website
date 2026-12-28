import { describe, expect, it } from 'vitest'
import { itemsNeedingSync } from './autoSync'

describe('itemsNeedingSync', () => {
  it('syncs flagged healthy banks and skips ones that need a sign-in', () => {
    expect(itemsNeedingSync([
      { item_id: 'varo', needs_sync: true, status: 'ok' },
      { item_id: 'shellpoint', needs_sync: true, status: 'login_required' },
      { item_id: 'chime', needs_sync: false, status: 'ok' },
    ])).toEqual(['varo'])
  })
})
