import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { staleSyncMessage } from '../lib/staleSync'
import { normalizeItem } from '../lib/tables'
import { useTable } from '../lib/useTable'

/** Warns when a bank hasn't synced recently or needs a new login. */
export function StaleSyncBanner() {
  const items = useTable('items')
  const connections = useMemo(() => (items.result?.rows ?? []).map(normalizeItem), [items.result])
  const message = staleSyncMessage(connections)
  if (!message) return null
  return (
    <div className="banner card" role="status">
      <span>{message}</span>
      <Link className="btn btn-secondary btn-sm" to="/help">Connection help</Link>
    </div>
  )
}
