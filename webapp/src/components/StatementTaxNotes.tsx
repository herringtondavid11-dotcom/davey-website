import { useEffect, useState } from 'react'
import { money } from '../lib/format'
import { loadStatementDetails, taxFormTotals } from '../lib/statementDetails'

export function StatementTaxNotes({ year }: { year: number }) {
  const [totals, setTotals] = useState<{ mortgageInterest: number; interestEarned: number } | null>(null)
  useEffect(() => {
    let live = true
    loadStatementDetails().then((list) => { if (live) setTotals(taxFormTotals(list, year)) })
    return () => { live = false }
  }, [year])
  if (!totals || (!totals.mortgageInterest && !totals.interestEarned)) return null
  return (
    <section className="card card-pad" aria-labelledby="stmt-tax-title">
      <h2 id="stmt-tax-title">From statements</h2>
      <div className="stats">
        {totals.mortgageInterest > 0 && <div><span className="muted small">Mortgage interest</span><strong className="num">{money(totals.mortgageInterest / 100)}</strong></div>}
        {totals.interestEarned > 0 && <div><span className="muted small">Interest earned</span><strong className="num">{money(totals.interestEarned / 100)}</strong></div>}
      </div>
    </section>
  )
}
