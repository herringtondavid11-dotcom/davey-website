import { fetchRecords, type HouseholdRecord } from './serverData'
import type { StatementDetails, StatementKind } from './statementParse'

export interface StatementDetailRecord {
  id: string
  accountID?: string
  kind: StatementKind | string
  periodStart?: string
  periodEnd?: string
  taxYear?: number
  filename?: string
  filePath?: string
  batchID?: string
  details: StatementDetails
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

export function detailFromRecord(r: HouseholdRecord): StatementDetailRecord {
  const p = r.payload
  return {
    id: r.id,
    accountID: text(p.accountID),
    kind: text(p.kind) ?? 'unknown',
    periodStart: text(p.periodStart),
    periodEnd: text(p.periodEnd),
    taxYear: num(p.taxYear),
    filename: text(p.filename),
    filePath: text(p.filePath),
    batchID: text(p.batchID),
    details: {
      interestPaidCents: num(p.interestPaidCents),
      interestEarnedCents: num(p.interestEarnedCents),
      principalPaidCents: num(p.principalPaidCents),
      escrowCents: num(p.escrowCents),
      feesCents: num(p.feesCents),
      ytdInterestCents: num(p.ytdInterestCents),
      paymentCents: num(p.paymentCents),
      endingBalanceCents: num(p.endingBalanceCents),
      taxYear: num(p.taxYear),
    },
  }
}

export async function loadStatementDetails(): Promise<StatementDetailRecord[]> {
  try {
    return (await fetchRecords('statementDetail')).map(detailFromRecord)
  } catch {
    return []
  }
}

export function detailsForYear(list: StatementDetailRecord[], year: number) {
  return list.filter((d) => d.taxYear === year || d.periodEnd?.startsWith(String(year)) || d.periodStart?.startsWith(String(year)))
}

export function loanInterestPaid(list: StatementDetailRecord[], accountId: string, year?: number) {
  return list
    .filter((d) => d.accountID?.toLowerCase() === accountId.toLowerCase())
    .filter((d) => year === undefined || d.taxYear === year || d.periodEnd?.startsWith(String(year)))
    .reduce((sum, d) => sum + (d.details.interestPaidCents ?? d.details.ytdInterestCents ?? 0), 0)
}

export function taxFormTotals(list: StatementDetailRecord[], year: number) {
  const rows = detailsForYear(list, year)
  return {
    mortgageInterest: rows.filter((d) => d.kind === 'tax1098' || d.kind === 'loan').reduce((s, d) => s + (d.details.interestPaidCents ?? d.details.ytdInterestCents ?? 0), 0),
    interestEarned: rows.filter((d) => d.kind === 'tax1099int').reduce((s, d) => s + (d.details.interestEarnedCents ?? d.details.ytdInterestCents ?? 0), 0),
  }
}
