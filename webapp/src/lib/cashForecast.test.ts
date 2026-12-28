import { describe, expect, it } from 'vitest'
import { deriveForecastInputs, forecastSummary, projectCashForecast, startingNetWorth } from './cashForecast'
import { normalizeAccount, normalizeTransaction } from './schema'

const now = new Date(2026, 5, 15)

const accounts = [
  normalizeAccount({ id: 'chk', name: 'Checking', type: 'depository', current_balance: 4000 }),
  normalizeAccount({ id: 'inv', name: 'Brokerage', type: 'investment', current_balance: 10000 }),
  normalizeAccount({ id: 'card', name: 'Visa', type: 'credit', current_balance: 1200, apr: 18, minimum_payment: 50 }),
  normalizeAccount({ id: 'hid', name: 'Hidden cash', type: 'depository', current_balance: 9999, is_hidden: true }),
  normalizeAccount({ id: 'dup', name: 'Copy card', type: 'credit', current_balance: 800, credit_limit: 2000, is_hidden: true }),
]

function monthTx(month: string, day: string, amount: number, name: string, category: string, account = 'chk') {
  return normalizeTransaction({ id: `${month}-${name}-${day}`, account_id: account, date: `${month}-${day}`, merchant_name: name, amount, category })
}

const transactions = [
  ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].flatMap((month) => [
    monthTx(month, '01', -3000, 'Payroll', 'Income'),
    monthTx(month, '03', 1500, 'Rent Co', 'Home'),
    monthTx(month, '12', 200, 'Grocer', 'Groceries'),
  ]),
]

describe('near-term forecast inputs', () => {
  it('skips hidden accounts and uses cash, debts, and spending', () => {
    const inputs = deriveForecastInputs(accounts, transactions, [], now)
    expect(inputs.cash).toBe(4000)
    expect(inputs.investments).toBe(10000)
    expect(inputs.debts.map((d) => d.id)).toEqual(['card'])
    expect(startingNetWorth(accounts)).toBe(4000 + 10000 - 1200)
    expect(inputs.monthlyIncome).toBeGreaterThan(0)
    expect(inputs.monthlyBills + inputs.monthlyVariable).toBeGreaterThan(0)
  })

  it('counts a mortgage or card payment once, not in spending and again as a debt payment', () => {
    const withDebts = [
      ...accounts,
      normalizeAccount({ id: 'loan', name: 'Home Mortgage', type: 'loan', subtype: 'mortgage', current_balance: 200000, minimum_payment: 1200 }),
    ]
    const paid = [
      ...transactions,
      ...['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].flatMap((month) => [
        monthTx(month, '05', 1200, 'Rocket Mortgage', 'Home'),
        monthTx(month, '08', 50, 'CHASE CREDIT CRD AUTOPAY', 'Transfer'),
        monthTx(month, '09', 80, 'Auto Loan Payment', 'Home'),
      ]),
    ]
    const inputs = deriveForecastInputs(withDebts, paid, [], now)
    const baseline = deriveForecastInputs(accounts, transactions, [], now)
    expect(inputs.monthlyBills + inputs.monthlyVariable).toBeCloseTo(baseline.monthlyBills + baseline.monthlyVariable, 5)
    expect(inputs.monthlyDebtPayment).toBeGreaterThan(baseline.monthlyDebtPayment)
    expect(inputs.debts.some((d) => d.id === 'loan')).toBe(true)
  })
})

describe('projectCashForecast', () => {
  const inputs = {
    cash: 5000,
    investments: 0,
    other: 0,
    debts: [{ id: 'card', name: 'Visa', balance: 600, apr: 0, payment: 100 }],
    monthlyIncome: 2000,
    monthlyBills: 800,
    monthlyVariable: 400,
    monthlyDebtPayment: 100,
  }

  it('projects cash and net worth and pays a debt off', () => {
    const forecast = projectCashForecast(inputs, 6, { extraDebtPayment: 0, spendingCut: 0 }, now)
    expect(forecast.points).toHaveLength(7)
    expect(forecast.endCash).toBe(5000 + 6 * (2000 - 800 - 400 - 100))
    expect(forecast.endDebts).toBe(0)
    expect(forecast.payoffs[0]).toMatchObject({ paysOff: true, months: 6 })
    expect(forecastSummary(forecast, 6)).toMatch(/Visa pays off/)
  })

  it('flags a cash dip and responds to what-ifs', () => {
    const tight = { ...inputs, cash: 900, monthlyIncome: 500, monthlyBills: 400, monthlyVariable: 300, monthlyDebtPayment: 100 }
    const base = projectCashForecast(tight, 3, { extraDebtPayment: 0, spendingCut: 0 }, now)
    expect(base.lowCashMonth).not.toBeNull()
    expect(base.lowCash).toBeLessThan(1000)
    const cut = projectCashForecast(tight, 3, { extraDebtPayment: 0, spendingCut: 200 }, now)
    expect(cut.endCash).toBeGreaterThan(base.endCash)
    const billsOnly = { ...tight, monthlyVariable: 0, monthlyBills: 700 }
    const billsCut = projectCashForecast(billsOnly, 3, { extraDebtPayment: 0, spendingCut: 200 }, now)
    expect(billsCut.endCash).toBeGreaterThan(projectCashForecast(billsOnly, 3, { extraDebtPayment: 0, spendingCut: 0 }, now).endCash)
    const extra = projectCashForecast(inputs, 3, { extraDebtPayment: 200, spendingCut: 0 }, now)
    expect(extra.endDebts).toBeLessThan(projectCashForecast(inputs, 3, { extraDebtPayment: 0, spendingCut: 0 }, now).endDebts)
    expect(extra.endCash).toBeLessThan(projectCashForecast(inputs, 3, { extraDebtPayment: 0, spendingCut: 0 }, now).endCash)
  })
})
