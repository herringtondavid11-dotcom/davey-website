import { useEffect, useState } from 'react'
import { money } from '../lib/format'
import { loadStatementDetails, loanInterestPaid } from '../lib/statementDetails'

export function LoanStatementNotes({ accountId }: { accountId: string }) {
  const year = new Date().getFullYear()
  const [cents, setCents] = useState(0)
  useEffect(() => {
    let live = true
    loadStatementDetails().then((list) => { if (live) setCents(loanInterestPaid(list, accountId, year)) })
    return () => { live = false }
  }, [accountId, year])
  if (!cents) return null
  return <p className="muted small card-pad-x">Interest paid {year}: {money(cents / 100)}</p>
}
