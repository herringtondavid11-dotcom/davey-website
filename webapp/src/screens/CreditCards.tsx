import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Meter } from '../components/BarChart'
import { NumberField, Stat } from '../components/Controls'
import { Spinner } from '../components/Spinner'
import { useData } from '../lib/DataProvider'
import { BAND_LABEL, avalanche, utilization } from '../lib/debt'
import { displayName, maskLabel, money, shortDate } from '../lib/format'

const months = (n: number) => (n === Infinity ? 'never' : n >= 12 ? `${Math.floor(n / 12)} yr ${n % 12} mo` : `${n} mo`)

export function CreditCards() {
  const { accounts } = useData()
  const cards = useMemo(() => (accounts ?? []).filter((a) => a.type === 'credit' && !a.hidden), [accounts])
  const loansOwed = useMemo(() => (accounts ?? []).filter((a) => a.type === 'loan' && !a.hidden).reduce((s, a) => s + Math.abs(a.balance), 0), [accounts])
  const [edits, setEdits] = useState<Record<string, { apr?: number; minimum?: number; due?: string }>>({})
  const totalBalance = cards.reduce((s, c) => s + Math.max(0, c.balance), 0)
  const totalLimit = cards.reduce((s, c) => s + (c.creditLimit ?? 0), 0)
  const overall = utilization(totalBalance, totalLimit)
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

  if (!accounts) return <Spinner label="Loading cards" />
  return (
    <div className="page">
      <div className="page-head"><div><h1>Credit cards</h1><p>Balances, utilization and a plan to pay them down. Cards {money(totalBalance)} · loans <Link to="/loans">{money(loansOwed)}</Link> · all debts {money(totalBalance + loansOwed)}.</p></div></div>
      {cards.length === 0 ? (
        <section className="card"><div className="empty"><p>No credit cards connected.</p><Link className="btn btn-primary" to="/connect">Connect an account</Link></div></section>
      ) : (
        <>
          <section className="card card-pad util-hero">
            <div className="stats">
              <Stat label="Total balance" value={money(totalBalance)} tone="negative" />
              <Stat label="Total limit" value={totalLimit ? money(totalLimit) : '—'} />
              <Stat label="Overall utilization" value={overall ? `${overall.pct.toFixed(0)}%` : '—'} sub={overall ? BAND_LABEL[overall.band] : 'Limits not reported'} />
            </div>
            {overall && <Meter value={overall.pct / 100} over={overall.band === 'high' || overall.band === 'fair'} label={`Overall utilization ${overall.pct.toFixed(0)}%`} />}
            <p className="muted small">Keeping utilization under 30% (ideally under 10%) helps your credit score.</p>
          </section>

          <section className="card" aria-labelledby="cards-title">
            <div className="card-head"><h2 id="cards-title">Your cards</h2></div>
            {cards.map((c) => {
              const u = utilization(c.balance, c.creditLimit)
              return (
                <div className="card-line" key={c.id}>
                  <div className="budget-top">
                    <span style={{ minWidth: 0 }}>
                      <span className="row-title" style={{ display: 'block' }}>{displayName(c)}</span>
                      <span className="row-sub" style={{ display: 'block' }}>{[c.institution, maskLabel(c.mask)].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="num budget-figures"><b>{money(c.balance)}</b>{c.creditLimit ? <span className="muted"> of {money(c.creditLimit)}</span> : null}</span>
                  </div>
                  {u && <Meter value={u.pct / 100} over={u.band === 'high' || u.band === 'fair'} label={`${displayName(c)} utilization ${u.pct.toFixed(0)}%`} />}
                  <div className="facts small">
                    <span><b>{u ? `${u.pct.toFixed(0)}%` : '—'}</b> used</span>
                    <span><b>{aprOf(c) !== undefined ? `${aprOf(c)!.toFixed(2)}%` : '—'}</b> APR</span>
                    <span><b>{minOf(c) !== undefined ? money(minOf(c)!) : '—'}</b> minimum</span>
                    <span>Due <b>{dueOf(c) ? shortDate(dueOf(c)!) : '—'}</b></span>
                  </div>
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
            <p className="muted" style={{ margin: '6px 0 16px' }}>Pay every minimum, then put the rest on the highest-APR card (avalanche). Cards without a reported APR assume 22%.</p>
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
