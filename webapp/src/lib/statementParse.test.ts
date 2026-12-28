import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { Pdf } from './pdf'
import { extractPdfText } from './statementPdf'
import { parseAmountCents, parseDay, parseStatementFile, parseStatementText } from './statementParse'

const dir = dirname(fileURLToPath(import.meta.url))
const fixture = (name: string) => readFileSync(join(dir, '__fixtures__', name), 'utf8')

describe('statement parsing', () => {
  it('reads Chase checking CSV with money-out negative and a trailing comma', () => {
    const parsed = parseStatementFile({ filename: 'Chase-0000.csv', text: fixture('chase-checking.csv') })
    expect(parsed.format).toBe('chase-checking')
    expect(parsed.kind).toBe('bank')
    expect(parsed.transactions).toHaveLength(7)
    expect(parsed.transactions[0]).toMatchObject({ date: '2026-12-26', amountCents: -8420, description: 'WHOLE FOODS MARKET #1234' })
    expect(parsed.transactions[1].amountCents).toBe(420_000)
    expect(parsed.transactions.find((t) => t.checkNumber === '1042')?.bankId).toBe('1042')
  })

  it('reads Chase credit CSV with purchases negative and payments positive', () => {
    const parsed = parseStatementFile({ filename: 'card.csv', text: fixture('chase-credit.csv') })
    expect(parsed.format).toBe('chase-credit')
    expect(parsed.kind).toBe('card')
    expect(parsed.transactions.find((t) => t.description.startsWith('WHOLE'))?.amountCents).toBe(-8420)
    expect(parsed.transactions.find((t) => /Payment Thank You/.test(t.description))?.amountCents).toBe(25_000)
  })

  it('flips older Chase card files whose sales are positive', () => {
    const parsed = parseStatementFile({ filename: 'old-card.csv', text: fixture('chase-credit-positive-sales.csv') })
    expect(parsed.warnings[0]).toMatch(/flipped/)
    expect(parsed.transactions.find((t) => t.description.startsWith('WHOLE'))?.amountCents).toBe(-8420)
    expect(parsed.transactions.find((t) => /Payment/.test(t.description))?.amountCents).toBe(25_000)
  })

  it('maps generic debit/credit columns', () => {
    const parsed = parseStatementFile({ filename: 'other.csv', text: fixture('generic-debit-credit.csv') })
    expect(parsed.needsMapping).toBeFalsy()
    expect(parsed.transactions.map((t) => t.amountCents)).toEqual([-4210, 210_000, -8800])
    expect(parsed.transactions[0].bankId).toBe('REF-1001')
  })

  it('reads Chase QFX and card OFX with FITID and last four', () => {
    const qfx = parseStatementFile({ filename: 'chase.qfx', text: fixture('chase-checking.qfx') })
    expect(qfx.format).toBe('qfx')
    expect(qfx.accountMask).toBe('1234')
    expect(qfx.institution).toBe('Chase')
    expect(qfx.transactions.map((t) => t.bankId)).toEqual(['20261226001', '20261224002', '20261223003'])
    expect(qfx.transactions[0].amountCents).toBe(-8420)
    const ofx = parseStatementFile({ filename: 'card.ofx', text: fixture('chase-credit.ofx') })
    expect(ofx.kind).toBe('card')
    expect(ofx.accountMask).toBe('3333')
    expect(ofx.transactions[1].amountCents).toBe(25_000)
  })

  it('parses mortgage, 1098, 1099-INT and a Chase PDF text statement', () => {
    const loan = parseStatementText(fixture('mortgage-statement.txt'))
    expect(loan.kind).toBe('loan')
    expect(loan.accountMask).toBe('5555')
    expect(loan.details.interestPaidCents).toBe(150_833)
    expect(loan.details.principalPaidCents).toBe(81_240)
    expect(loan.details.escrowCents).toBe(45_000)
    expect(loan.details.ytdInterestCents).toBe(1_842_011)
    const form = parseStatementText(fixture('form-1098.txt'))
    expect(form.kind).toBe('tax1098')
    expect(form.details.interestPaidCents).toBe(1_842_011)
    expect(form.details.taxYear).toBe(2026)
    const interest = parseStatementText(fixture('form-1099-int.txt'))
    expect(interest.kind).toBe('tax1099int')
    expect(interest.details.interestEarnedCents).toBe(21_455)
    const pdf = parseStatementText(fixture('chase-checking-statement.txt'), 'Chase-0000.pdf')
    expect(pdf.transactions.length).toBeGreaterThanOrEqual(3)
    expect(pdf.transactions.find((t) => /PAYROLL/.test(t.description))?.amountCents).toBe(420_000)
    expect(pdf.transactions.find((t) => /WHOLE FOODS/.test(t.description))?.amountCents).toBe(-8420)
  })

  it('flags a scanned PDF with no text', () => {
    const parsed = parseStatementText('   ')
    expect(parsed.scanned).toBe(true)
    expect(parsed.warnings[0]).toMatch(/Scanned/)
  })

  it('extracts text from a generated PDF', async () => {
    const pdf = new Pdf('stmt')
    pdf.writeLine('Form 1099-INT Interest Income')
    pdf.writeLine('Tax Year 2026')
    pdf.writeLine('Account number: ****1111')
    pdf.writeLine('Box 1 Interest income: $214.55')
    const extracted = await extractPdfText(pdf.output())
    expect(extracted.text).toMatch(/1099-INT/)
    const parsed = parseStatementFile({ filename: '1099.pdf', pdfText: extracted.text })
    expect(parsed.kind).toBe('tax1099int')
    expect(parsed.details.interestEarnedCents).toBe(21_455)
  })

  it('parses dates and amounts', () => {
    expect(parseDay('12/26/2026')).toBe('2026-12-26')
    expect(parseDay('20261226')).toBe('2026-12-26')
    expect(parseAmountCents('($1,234.56)')).toBe(-123456)
    expect(parseAmountCents('12.30-')).toBe(-1230)
  })
})
