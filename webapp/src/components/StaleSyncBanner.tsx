import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { staleQuietNote, staleSyncMessage } from '../lib/staleSync'
import { normalizeItem } from '../lib/tables'
import { useTable } from '../lib/useTable'

/** Warns when a bank hasn't synced recently or needs a new login. */
export function StaleSyncBanner() {
  const items = useTable('items')
  const connections = useMemo(() => (items.result?.rows ?? []).map(normalizeItem), [items.result])
  const message = staleSyncMessage(connections)
  const quiet = message ? null : staleQuietNote(connections)
  if (message) {
    return (
      <div className="banner card" role="status">
        <span>{message}</span>
        <Link className="btn btn-secondary btn-sm" to="/help">Connection help</Link>
      </div>
    )
  }
  if (!quiet) return null
  return (
    <p className="muted small" role="status">{quiet}</p>
  )
}
