import { useEffect, useMemo, useState } from 'react'
import { compact } from '../components/BarChart'
import { LineChart } from '../components/LineChart'
import { NumberField, Stat } from '../components/Controls'
import { Spinner } from '../components/Spinner'
import { useData } from '../lib/DataProvider'
import { fetchAllTransactions } from '../lib/data'
import { money, moneyWhole } from '../lib/format'
import {
  FORECAST_HORIZONS,
  deriveForecastInputs,
  forecastSummary,
  projectCashForecast,
  type ForecastHorizon,
} from '../lib/cashForecast'
import { normalizeRecurring } from '../lib/tables'
import { useTable } from '../lib/useTable'
import type { Transaction } from '../lib/schema'

export function Forecast() {
  const { accounts, transactions, status } = useData()
  const recurringT = useTable('recurring')
  const [all, setAll] = useState<Transaction[] | null>(null)
  const [horizon, setHorizon] = useState<ForecastHorizon>(12)
  const [extra, setExtra] = useState(0)
  const [cut, setCut] = useState(0)

  useEffect(() => {
    if (!transactions) return
    let live = true
    fetchAllTransactions().then((t) => live && setAll(t), () => live && setAll(transactions))
    return () => { live = false }
  }, [transactions])

  const now = useMemo(() => new Date(), [])
  const inputs = useMemo(() => {
    if (!accounts || !all) return null
    const stored = (recurringT.result?.rows ?? []).map(normalizeRecurring)
    return deriveForecastInputs(accounts, all, stored, now)
  }, [accounts, all, recurringT.result, now])

  const forecast = useMemo(() => {
    if (!inputs) return null
    return projectCashForecast(inputs, horizon, { extraDebtPayment: extra, spendingCut: cut }, now)
  }, [inputs, horizon, extra, cut, now])

  if (status === 'loading' || !accounts || !inputs || !forecast) return <Spinner label="Loading forecast" />

  const points = forecast.points.map((p) => ({
    label: p.label,
    title: p.label,
    values: { cash: p.cash, worth: p.netWorth },
  }))

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Forecast</h1>
        </div>
        <div className="segmented" role="group" aria-label="Horizon">
          {FORECAST_HORIZONS.map((n) => (
            <button key={n} type="button" aria-pressed={horizon === n} onClick={() => setHorizon(n)}>{n} mo</button>
          ))}
        </div>
      </div>

      <section className="card card-pad" aria-label="Forecast summary">
        <div className="stats">
          <div data-testid="forecast-cash">
            <Stat label={`Cash in ${horizon} mo`} value={money(forecast.endCash)} tone={forecast.endCash >= 0 ? 'positive' : 'negative'} sub={`Today ${money(inputs.cash)}`} />
          </div>
          <div data-testid="forecast-worth">
            <Stat label={`Net worth in ${horizon} mo`} value={money(forecast.endNetWorth)} tone={forecast.endNetWorth >= 0 ? 'positive' : 'negative'} />
          </div>
          <Stat label="Debts" value={money(forecast.endDebts)} tone={forecast.endDebts > 0 ? 'negative' : undefined} />
        </div>
        <p className="forecast-summary" data-testid="forecast-summary">{forecastSummary(forecast, horizon)}</p>
      </section>

      <section className="card card-pad" aria-labelledby="forecast-chart-title">
        <h2 id="forecast-chart-title">Cash and net worth</h2>
        <LineChart
          points={points}
          fitRange
          label={`Cash and net worth over ${horizon} months`}
          format={compact}
          series={[
            { key: 'cash', name: 'Cash', className: 'mark-positive' },
            { key: 'worth', name: 'Net worth', className: 'mark-slate' },
          ]}
        />
      </section>

      <section className="card card-pad" aria-labelledby="forecast-whatif-title">
        <h2 id="forecast-whatif-title">What if</h2>
        <div className="form-grid compact">
          <NumberField id="forecast-extra" label="Extra debt payment" prefix="$" value={extra} onChange={setExtra} />
          <NumberField id="forecast-cut" label="Spending cut" prefix="$" value={cut} onChange={setCut} />
        </div>
      </section>

      {forecast.payoffs.length > 0 && (
        <section className="card" aria-labelledby="forecast-debts-title">
          <div className="card-head"><h2 id="forecast-debts-title">Debt payoff</h2></div>
          <ul className="forecast-payoffs">
            {forecast.payoffs.map((d) => (
              <li key={d.id}>
                <span>{d.name}</span>
                <span className="num">{d.paysOff && Number.isFinite(d.months) ? `${d.months} mo` : 'Never'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card card-pad">
        <div className="stats">
          <Stat label="Income / mo" value={moneyWhole(inputs.monthlyIncome)} />
          <Stat label="Bills / mo" value={moneyWhole(inputs.monthlyBills)} />
          <Stat label="Other spending / mo" value={moneyWhole(inputs.monthlyVariable)} />
          <Stat label="Debt payments / mo" value={moneyWhole(inputs.monthlyDebtPayment)} />
        </div>
      </section>
    </div>
  )
}
