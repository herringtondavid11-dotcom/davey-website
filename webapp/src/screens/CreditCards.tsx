import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Meter } from '../components/BarChart'
import { NumberField, Stat } from '../components/Controls'
import { Spinner } from '../components/Spinner'
import { useData } from '../lib/DataProvider'
import { fetchAllTransactions } from '../lib/data'
import { BAND_LABEL, avalanche } from '../lib/debt'
import { displayName, maskLabel, money, shortDate } from '../lib/format'
import { loadCreditLimits, saveCreditLimit } from '../lib/creditLimitsApi'
import { cardUtilization, creditCards, overallTrend, overallUtilization, utilizationTrend } from '../lib/creditUtil'
import type { Transaction } from '../lib/schema'

const months = (n: number) => (n === Infinity ? 'never' : n >= 12 ? `${Math.floor(n / 12)} yr ${n % 12} mo` : `${n} mo`)

export function CreditCards() {
  const { accounts } = useData()
  const cards = useMemo(() => creditCards(accounts ?? []), [accounts])
  const loansOwed = useMemo(() => (accounts ?? []).filter((a) => a.type === 'loan' && !a.hidden).reduce((s, a) => s + Math.abs(a.balance), 0), [accounts])
  const [manual, setManual] = useState<Record<string, number>>({})
  const [limitMeta, setLimitMeta] = useState({ householdId: '', storage: 'local' as 'table' | 'local' })
  const [limitError, setLimitError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, number>>({})
  const [history, setHistory] = useState<Transaction[] | null>(null)
  const [edits, setEdits] = useState<Record<string, { apr?: number; minimum?: number; due?: string }>>({})
  const rows = useMemo(() => cards.map((c) => cardUtilization(c, manual[c.id])), [cards, manual])
  const overall = overallUtilization(rows)
  const aprOf = (c: (typeof cards)[number]) => edits[c.id]?.apr ?? c.apr
  const minOf = (c: (typeof cards)[number]) => edits[c.id]?.minimum ?? c.minimumPayment
  const dueOf = (c: (typeof cards)[number]) => edits[c.id]?.due ?? c.nextPaymentDue
  const minimums = cards.reduce((s, c) => s + (minOf(c) ?? Math.max(25, c.balance * 0.02)), 0)
  const [budget, setBudget] = useState(0)
  const monthly = budget || Math.ceil(minimums * 2)
  const plan = useMemo(
    () => avalanche(cards.map((c) => ({ id: c.id, balance: c.balance, apr: aprOf(c) ?? 22, minimum: minOf(c) ?? Math.max(25, c.balance * 0.02) })), monthly),
    [cards, monthly, edits],
  )
  const limits = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of rows) if (row.limit) map.set(row.id, row.limit)
    return map
  }, [rows])
  const trend = useMemo(() => (history ? overallTrend(cards, history, limits) : []), [cards, history, limits])

  useEffect(() => {
    let live = true
    loadCreditLimits().then((loaded) => {
      if (!live) return
      setManual(loaded.limits)
      setLimitMeta({ householdId: loaded.householdId, storage: loaded.storage })
    }).catch(() => undefined)
    fetchAllTransactions().then((t) => live && setHistory(t), () => live && setHistory([]))
    return () => { live = false }
  }, [])

  async function saveLimit(accountId: string) {
    const value = drafts[accountId] ?? 0
    const saved = await saveCreditLimit(limitMeta.householdId, accountId, value, limitMeta.storage)
    setLimitMeta((m) => ({ ...m, storage: saved.storage }))
    setLimitError(saved.error)
    if (!saved.error) setManual((current) => ({ ...current, [accountId]: value }))
  }

  if (!accounts) return <Spinner label="Loading cards" />
  return (
    <div className="page">
      <div className="page-head"><div><h1>Credit cards</h1><p>Cards {money(overall.balance)} · loans <Link to="/loans">{money(loansOwed)}</Link> · all debts {money(overall.balance + loansOwed)}.</p></div></div>
      {limitError && <p className="error" role="alert">{limitError}</p>}
      {cards.length === 0 ? (
        <section className="card"><div className="empty"><p>No credit cards connected.</p><Link className="btn btn-primary" to="/connect">Connect an account</Link></div></section>
      ) : (
        <>
          <section className="card card-pad util-hero">
            <div className="stats">
              <Stat label="Total balance" value={money(overall.balance)} tone="negative" />
              <Stat label="Total limit" value={overall.limit ? money(overall.limit) : '—'} />
              <Stat
                label="Overall utilization"
                value={overall.pct !== undefined ? `${overall.pct.toFixed(0)}%` : '—'}
                sub={overall.band ? BAND_LABEL[overall.band] : overall.missingLimits ? 'Add a limit' : 'Limits not reported'}
              />
              <Stat label="Pay to 30%" value={overall.limit ? money(overall.payTo30) : '—'} />
              <Stat label="Pay to 10%" value={overall.limit ? money(overall.payTo10) : '—'} />
            </div>
            {overall.pct !== undefined && overall.band && (
              <Meter value={overall.pct / 100} band={overall.band} label={`Overall utilization ${overall.pct.toFixed(0)}%`} />
            )}
            {overall.missingLimits > 0 && <p className="muted small">{overall.missingLimits} card{overall.missingLimits === 1 ? '' : 's'} missing a limit.</p>}
            {trend.length >= 2 && (
              <p className="muted small" data-testid="util-trend">
                Utilization {trend[0].pct.toFixed(0)}% → {trend[trend.length - 1].pct.toFixed(0)}%
              </p>
            )}
          </section>

          <section className="card" aria-labelledby="cards-title">
            <div className="card-head"><h2 id="cards-title">Your cards</h2></div>
            {cards.map((c) => {
              const row = rows.find((r) => r.id === c.id)!
              const cardTrend = history ? utilizationTrend(c, history, row.limit) : []
              return (
                <div className="card-line" key={c.id}>
                  <div className="budget-top">
                    <span style={{ minWidth: 0 }}>
                      <span className="row-title" style={{ display: 'block' }}>{displayName(c)}</span>
                      <span className="row-sub" style={{ display: 'block' }}>{[c.institution, maskLabel(c.mask)].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="num budget-figures"><b>{money(c.balance)}</b>{row.limit ? <span className="muted"> of {money(row.limit)}</span> : null}</span>
                  </div>
                  {row.pct !== undefined && row.band && <Meter value={row.pct / 100} band={row.band} label={`${displayName(c)} utilization ${row.pct.toFixed(0)}%`} />}
                  <div className="facts small">
                    <span><b>{row.pct !== undefined ? `${row.pct.toFixed(0)}%` : '—'}</b> used</span>
                    {row.band && <span>{BAND_LABEL[row.band]}</span>}
                    <span>Pay to 30% <b>{row.limit ? money(row.payTo30) : '—'}</b></span>
                    <span>Pay to 10% <b>{row.limit ? money(row.payTo10) : '—'}</b></span>
                    <span><b>{aprOf(c) !== undefined ? `${aprOf(c)!.toFixed(2)}%` : '—'}</b> APR</span>
                    <span><b>{minOf(c) !== undefined ? money(minOf(c)!) : '—'}</b> minimum</span>
                    <span>Due <b>{dueOf(c) ? shortDate(dueOf(c)!) : '—'}</b></span>
                    {cardTrend.length >= 2 && <span data-testid={`util-trend-${c.id}`}>{cardTrend[0].pct.toFixed(0)}% → {cardTrend[cardTrend.length - 1].pct.toFixed(0)}%</span>}
                  </div>
                  {row.limitSource !== 'bank' && (
                    <form
                      className="inline-form"
                      onSubmit={(e) => { e.preventDefault(); void saveLimit(c.id) }}
                    >
                      <NumberField
                        id={`limit-${c.id}`}
                        label={row.limitSource === 'manual' ? 'Limit' : 'Add limit'}
                        prefix="$"
                        value={drafts[c.id] ?? row.limit ?? 0}
                        onChange={(v) => setDrafts((d) => ({ ...d, [c.id]: v }))}
                      />
                      <button type="submit" className="btn btn-secondary">Save</button>
                    </form>
                  )}
                  {(c.apr === undefined || c.minimumPayment === undefined || !c.nextPaymentDue) && (
                    <div className="form-grid compact">
                      <NumberField id={`apr-${c.id}`} label="APR" suffix="%" step="0.01" value={aprOf(c) ?? 22} onChange={(v) => setEdits((e) => ({ ...e, [c.id]: { ...e[c.id], apr: v } }))} />
                      <NumberField id={`min-${c.id}`} label="Minimum" prefix="$" value={minOf(c) ?? Math.max(25, c.balance * 0.02)} onChange={(v) => setEdits((e) => ({ ...e, [c.id]: { ...e[c.id], minimum: v } }))} />
                      <label className="field"><span>Due date</span><input className="input" type="date" value={dueOf(c) ?? ''} onChange={(e) => setEdits((prev) => ({ ...prev, [c.id]: { ...prev[c.id], due: e.target.value } }))} /></label>
                    </div>
                  )}
                </div>
              )
            })}
          </section>

          <section className="card card-pad" aria-labelledby="plan-title">
            <h2 id="plan-title">Payoff plan</h2>
            <div className="form-grid">
              <NumberField id="cc-budget" label="Monthly amount for cards" prefix="$" value={monthly} onChange={setBudget} />
            </div>
            <div className="stats plan-stats">
              {plan.feasible ? (
                <>
                  <Stat label="Debt-free in" value={months(plan.months)} tone="positive" />
                  <Stat label="Interest you'll pay" value={money(plan.totalInterest)} />
                  <Stat label="Pay off first" value={displayName(cards.find((c) => c.id === plan.order[0]) ?? cards[0])} />
                </>
              ) : (
                <p className="error" role="alert">That's less than the minimums ({money(minimums)}). Raise the monthly amount.</p>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
