// Near-term household forecast: cash and net worth over 3, 6, or 12 months.
// Builds on recurring detection, cash-flow averages, and the same debt buckets as Future.
// Hidden accounts are skipped (same rule as netWorth). Duplicate copies are already hidden.

import { averages, cashFlow, currentMonth, isTransfer } from './budget'
import { payoff } from './debt'
import { netWorth } from './finance'
import { accountBucket, assumedApr, assumedMinimum, type BaselineAccount } from './futureBaseline'
import { detectRecurring, mergeStored, type Recurring } from './recurring'
import type { Account, Transaction } from './schema'
import type { StoredRecurring } from './tables'

export const FORECAST_HORIZONS = [3, 6, 12] as const
export type ForecastHorizon = (typeof FORECAST_HORIZONS)[number]

/** Cash below this is treated as a dip. */
export const LOW_CASH = 1000

export interface ForecastDebt {
  id: string
  name: string
  balance: number
  apr: number
  payment: number
}

export interface ForecastInputs {
  cash: number
  investments: number
  other: number
  debts: ForecastDebt[]
  monthlyIncome: number
  monthlyBills: number
  monthlyVariable: number
  monthlyDebtPayment: number
}

export interface ForecastWhatIf {
  extraDebtPayment: number
  spendingCut: number
}

export interface ForecastPoint {
  month: number
  label: string
  cash: number
  debts: number
  netWorth: number
}

export interface DebtPayoff {
  id: string
  name: string
  months: number
  paysOff: boolean
}

export interface CashForecast {
  points: ForecastPoint[]
  lowCashMonth: number | null
  lowCash: number | null
  payoffs: DebtPayoff[]
  endCash: number
  endNetWorth: number
  endDebts: number
}

const finite = (n: number) => (Number.isFinite(n) ? n : 0)
const round2 = (n: number) => Math.round(n * 100) / 100

export function visibleAccounts<T extends { hidden?: boolean }>(accounts: T[]): T[] {
  return accounts.filter((a) => !a.hidden)
}

const DEBT_PAYMENT = /mortgage|loan payment|loan pmt|auto loan|student loan|card payment|credit card|payment thank you|autopay/i

/**
 * Transfers and debt payments. Cash-flow already drops transfers; mortgage, loan,
 * and card payments often stay in spending, and the forecast also subtracts the
 * scheduled debt payment. Count each of those once.
 */
export function isDebtPayment(t: Pick<Transaction, 'category' | 'name'>): boolean {
  if (isTransfer(t)) return true
  return DEBT_PAYMENT.test(`${t.category ?? ''} ${t.name}`)
}

function isDebtBill(name: string): boolean {
  return DEBT_PAYMENT.test(name)
}

function monthLabel(now: Date, offset: number): string {
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
}

function asBaseline(a: Account): BaselineAccount {
  return {
    id: a.id,
    name: a.name,
    type: a.type,
    subtype: a.subtype,
    balance: a.balance,
    hidden: a.hidden,
    apr: a.apr,
    minimumPayment: a.minimumPayment,
    termMonths: a.termMonths,
    originationDate: a.originationDate,
    propertyValue: a.propertyValue,
  }
}

/** Recurring income, bills, leftover variable spending, and current debt payments. */
export function deriveForecastInputs(
  accounts: Account[],
  transactions: Transaction[],
  stored: StoredRecurring[] = [],
  now = new Date(),
): ForecastInputs {
  const visible = visibleAccounts(accounts)
  let cash = 0
  let investments = 0
  let other = 0
  const debts: ForecastDebt[] = []
  for (const account of visible) {
    const bucket = accountBucket(asBaseline(account))
    if (!bucket) continue
    const balance = finite(account.balance)
    if (bucket === 'cash') cash += Math.max(0, balance)
    else if (bucket === 'investment') investments += Math.max(0, balance)
    else if (bucket === 'other') other += Math.max(0, balance)
    else {
      const owed = Math.abs(balance)
      if (owed <= 0) continue
      const base = asBaseline(account)
      debts.push({
        id: account.id,
        name: account.nickname?.trim() || account.name,
        balance: owed,
        apr: assumedApr(base),
        payment: assumedMinimum(base, owed),
      })
    }
  }

  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const posted = transactions.filter((t) => !t.pending)
  // Debt payments stay out of the spending baseline. They are applied below as monthlyDebtPayment.
  const forSpend = posted.filter((t) => !isDebtPayment(t))
  const recurring = mergeStored(detectRecurring(forSpend, today), stored, today)
  const monthlyIncomeRecurring = sumMonthly(recurring, (r) => r.kind === 'income')
  const monthlyBills = sumMonthly(recurring, (r) => r.kind !== 'income' && !isDebtBill(r.name))

  const months = cashFlow(forSpend, currentMonth(now), 6)
  const avg = averages(months)
  const monthlyIncome = monthlyIncomeRecurring > 0 ? monthlyIncomeRecurring : Math.max(0, avg.income)
  const monthlyVariable = Math.max(0, avg.spending - monthlyBills)
  const monthlyDebtPayment = debts.reduce((sum, d) => sum + d.payment, 0)

  return {
    cash: round2(cash),
    investments: round2(investments),
    other: round2(other),
    debts,
    monthlyIncome: round2(monthlyIncome),
    monthlyBills: round2(monthlyBills),
    monthlyVariable: round2(monthlyVariable),
    monthlyDebtPayment: round2(monthlyDebtPayment),
  }
}

function sumMonthly(items: Recurring[], keep: (r: Recurring) => boolean): number {
  return items.filter(keep).reduce((sum, r) => sum + Math.max(0, r.monthly), 0)
}

function cloneDebts(debts: ForecastDebt[]): ForecastDebt[] {
  return debts.map((d) => ({ ...d, balance: Math.max(0, finite(d.balance)), payment: Math.max(0, finite(d.payment)), apr: finite(d.apr) }))
}

function debtTotal(debts: ForecastDebt[]): number {
  return debts.reduce((sum, d) => sum + Math.max(0, d.balance), 0)
}

/** Pay minimums, then extra, highest APR first. Returns the cash actually paid. */
function applyDebtPayment(debts: ForecastDebt[], budget: number): number {
  let left = Math.max(0, finite(budget))
  const paidStart = left
  const open = () => debts.filter((d) => d.balance > 0.005).sort((a, b) => b.apr - a.apr || b.balance - a.balance)
  for (const d of open()) {
    if (left <= 0) break
    const paid = Math.min(d.balance, d.payment, left)
    d.balance -= paid
    left -= paid
  }
  for (const d of open()) {
    if (left <= 0) break
    const paid = Math.min(d.balance, left)
    d.balance -= paid
    left -= paid
  }
  for (const d of debts) if (d.balance < 0.005) d.balance = 0
  return paidStart - left
}

function accrue(debts: ForecastDebt[]) {
  for (const d of debts) {
    if (d.balance <= 0) continue
    d.balance += d.balance * (Math.max(0, d.apr) / 100 / 12)
  }
}

export function projectCashForecast(
  inputs: ForecastInputs,
  horizon: ForecastHorizon,
  whatIf: ForecastWhatIf = { extraDebtPayment: 0, spendingCut: 0 },
  now = new Date(),
): CashForecast {
  const months = FORECAST_HORIZONS.includes(horizon) ? horizon : 12
  const extra = Math.max(0, finite(whatIf.extraDebtPayment))
  const cut = Math.max(0, finite(whatIf.spendingCut))
  const income = Math.max(0, finite(inputs.monthlyIncome))
  const bills = Math.max(0, finite(inputs.monthlyBills))
  const variable = Math.max(0, finite(inputs.monthlyVariable))
  const spend = Math.max(0, bills + variable - cut)
  const debts = cloneDebts(inputs.debts)
  let cash = finite(inputs.cash)
  const investments = Math.max(0, finite(inputs.investments))
  const other = Math.max(0, finite(inputs.other))
  const startDebts = debtTotal(debts)
  const points: ForecastPoint[] = [{
    month: 0,
    label: monthLabel(now, 0),
    cash: round2(cash),
    debts: round2(startDebts),
    netWorth: round2(cash + investments + other - startDebts),
  }]

  const paidOff = new Map<string, number>()
  let lowCashMonth: number | null = cash < LOW_CASH ? 0 : null
  let lowCash: number | null = cash < LOW_CASH ? cash : null

  for (let month = 1; month <= months; month++) {
    accrue(debts)
    const paid = applyDebtPayment(debts, inputs.monthlyDebtPayment + extra)
    cash = cash + income - spend - paid
    const owed = debtTotal(debts)
    for (const d of debts) {
      if (d.balance <= 0.005 && !paidOff.has(d.id)) paidOff.set(d.id, month)
    }
    if (cash < LOW_CASH && (lowCash === null || cash < lowCash)) {
      lowCashMonth = month
      lowCash = cash
    }
    points.push({
      month,
      label: monthLabel(now, month),
      cash: round2(cash),
      debts: round2(owed),
      netWorth: round2(cash + investments + other - owed),
    })
  }

  const payoffs: DebtPayoff[] = inputs.debts.map((d) => {
    const hit = paidOff.get(d.id)
    if (hit !== undefined) return { id: d.id, name: d.name, months: hit, paysOff: true }
    const plan = payoff(d.balance, d.apr, d.payment + extra / Math.max(1, inputs.debts.length))
    return { id: d.id, name: d.name, months: plan.months, paysOff: plan.paysOff }
  })

  const last = points[points.length - 1]
  return {
    points,
    lowCashMonth,
    lowCash: lowCash === null ? null : round2(lowCash),
    payoffs,
    endCash: last.cash,
    endNetWorth: last.netWorth,
    endDebts: last.debts,
  }
}

export function forecastSummary(forecast: CashForecast, horizon: ForecastHorizon): string {
  const cash = moneyPlain(forecast.endCash)
  const worth = moneyPlain(forecast.endNetWorth)
  const bits = [`In ${horizon} months cash is ${cash} and net worth ${worth}.`]
  if (forecast.lowCashMonth !== null && forecast.lowCash !== null) {
    const when = forecast.lowCashMonth === 0 ? 'now' : forecast.points[forecast.lowCashMonth]?.label ?? `month ${forecast.lowCashMonth}`
    bits.push(`Cash dips to ${moneyPlain(forecast.lowCash)} in ${when}.`)
  } else {
    bits.push(`Cash stays above ${moneyPlain(LOW_CASH)}.`)
  }
  const soon = forecast.payoffs.filter((p) => p.paysOff && p.months <= horizon).sort((a, b) => a.months - b.months)[0]
  if (soon) bits.push(`${soon.name} pays off in ${soon.months} mo.`)
  else {
    const next = forecast.payoffs.filter((p) => p.paysOff && Number.isFinite(p.months)).sort((a, b) => a.months - b.months)[0]
    if (next) bits.push(`${next.name} pays off in ${next.months} mo.`)
    else if (forecast.payoffs.length) bits.push('Debts do not pay off at current payments.')
  }
  return bits.join(' ')
}

function moneyPlain(n: number): string {
  const sign = n < 0 ? '-' : ''
  return `${sign}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`
}

/** Starting net worth using the same hidden-account rule as Overview. */
export function startingNetWorth(accounts: Account[]): number {
  return netWorth(accounts).net
}
