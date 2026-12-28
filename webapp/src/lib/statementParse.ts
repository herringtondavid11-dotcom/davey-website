/** Parse bank, card, loan and tax files into Davey amounts (cents, money out negative). */

export type StatementKind = 'bank' | 'card' | 'loan' | 'tax1098' | 'tax1099int' | 'unknown'
export type StatementFormat =
  | 'chase-checking'
  | 'chase-credit'
  | 'generic-csv'
  | 'ofx'
  | 'qfx'
  | 'pdf'
  | 'unknown'

export interface ParsedTx {
  date: string
  postedDate?: string
  description: string
  amountCents: number
  bankId?: string
  pending?: boolean
  checkNumber?: string
  categoryHint?: string
  memo?: string
}

export interface StatementDetails {
  interestPaidCents?: number
  interestEarnedCents?: number
  principalPaidCents?: number
  escrowCents?: number
  feesCents?: number
  ytdInterestCents?: number
  paymentCents?: number
  endingBalanceCents?: number
  taxYear?: number
  boxes?: Record<string, number>
}

export interface ColumnMap {
  date?: string
  postedDate?: string
  description?: string
  amount?: string
  debit?: string
  credit?: string
  id?: string
  invert?: boolean
}

export interface ParsedStatement {
  kind: StatementKind
  format: StatementFormat
  institution?: string
  accountMask?: string
  accountNumber?: string
  periodStart?: string
  periodEnd?: string
  transactions: ParsedTx[]
  details: StatementDetails
  headers?: string[]
  needsMapping?: boolean
  warnings: string[]
  scanned?: boolean
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++ }
        else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"') { quoted = true; continue }
    if (ch === ',') { row.push(cell); cell = ''; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
      continue
    }
    cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

export function parseDay(raw: string, fallbackYear?: number): string | null {
  const s = raw.trim()
  if (!s) return null
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (m) {
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return isoDay(year, Number(m[1]), Number(m[2]))
  }
  m = s.match(/^(\d{1,2})[/-](\d{1,2})$/)
  if (m && fallbackYear) return isoDay(fallbackYear, Number(m[1]), Number(m[2]))
  m = s.match(/^(\d{8})/)
  if (m) return `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/)
  if (m) {
    const month = MONTHS[m[1].slice(0, 3).toLowerCase()]
    if (month) return isoDay(Number(m[3]), month, Number(m[2]))
  }
  return null
}

function isoDay(y: number, month: number, d: number): string | null {
  if (month < 1 || month > 12 || d < 1 || d > 31) return null
  return `${y}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Dollars text → cents. Parentheses and trailing minus are negative. */
export function parseAmountCents(raw: string): number | null {
  let s = raw.trim()
  if (!s) return null
  let sign = 1
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  if (s.endsWith('-')) { sign = -1; s = s.slice(0, -1) }
  s = s.replace(/[$,\s]/g, '')
  if (s.startsWith('+')) s = s.slice(1)
  if (s.startsWith('-')) { sign *= -1; s = s.slice(1) }
  if (!/^\d+(\.\d{1,2})?$/.test(s) && !/^\.\d{1,2}$/.test(s)) return null
  const n = Math.round(Number(s) * 100)
  return Number.isFinite(n) ? sign * n : null
}

export function lastFour(value: string | undefined | null): string | undefined {
  if (!value) return undefined
  const digits = value.replace(/\D/g, '')
  return digits.length >= 4 ? digits.slice(-4) : undefined
}

export function maskFromText(text: string): string | undefined {
  const numbered = text.match(/(?:account(?:\s+number)?|acct|loan(?:\s+number)?|ending(?:\s+in)?)[^\d]{0,16}(\d{4,})/i)
  if (numbered) return lastFour(numbered[1])
  const m = text.match(/(?:•+|x{2,}|\*{2,}|#)[^\d]{0,8}(\d{4})\b/i)
    ?? text.match(/\b(?:\d{4}[- ]){2,}(\d{4})\b/)
    ?? text.match(/\bxx+(\d{4})\b/i)
  return m?.[1]
}

function headerKey(h: string): string {
  return h.trim().toLowerCase().replace(/[#]/g, '').replace(/\s+/g, ' ').trim()
}

function col(headers: string[], names: string[]): number {
  const keys = headers.map(headerKey)
  for (const name of names) {
    const i = keys.indexOf(name)
    if (i >= 0) return i
  }
  return -1
}

function cell(row: string[], i: number): string {
  return i >= 0 ? (row[i] ?? '').trim() : ''
}

function detectCsvFormat(headers: string[]): StatementFormat {
  const keys = headers.map(headerKey)
  const has = (...n: string[]) => n.every((x) => keys.includes(x))
  if (has('details', 'posting date', 'description', 'amount') && keys.includes('balance')) return 'chase-checking'
  if (has('transaction date', 'post date', 'description', 'amount') && (keys.includes('category') || keys.includes('type'))) return 'chase-credit'
  if (keys.includes('trans date') && keys.includes('post date') && keys.includes('amount')) return 'chase-credit'
  if (keys.includes('type') && keys.includes('trans date') && keys.includes('amount')) return 'chase-credit'
  return 'generic-csv'
}

function guessMap(headers: string[]): ColumnMap {
  const keys = headers.map(headerKey)
  const find = (...names: string[]) => {
    for (const n of names) {
      const i = keys.indexOf(n)
      if (i >= 0) return headers[i]
    }
    return undefined
  }
  return {
    date: find('date', 'transaction date', 'trans date', 'posting date', 'post date', 'posted'),
    postedDate: find('post date', 'posting date', 'posted date'),
    description: find('description', 'payee', 'name', 'memo', 'narrative'),
    amount: find('amount', 'transaction amount'),
    debit: find('debit', 'withdrawal', 'withdrawals'),
    credit: find('credit', 'deposit', 'deposits'),
    id: find('id', 'fitid', 'reference', 'transaction id', 'check or slip'),
  }
}

function flipCardIfNeeded(rows: { type: string; amountCents: number }[]): boolean {
  const sales = rows.filter((r) => /sale|purchase|fee|interest/i.test(r.type) && r.amountCents !== 0)
  if (sales.length < 1) return false
  const positive = sales.filter((r) => r.amountCents > 0).length
  return positive > sales.length / 2
}

function parseChaseChecking(headers: string[], body: string[][]): ParsedStatement {
  const iDate = col(headers, ['posting date'])
  const iDesc = col(headers, ['description'])
  const iAmt = col(headers, ['amount'])
  const iCheck = col(headers, ['check or slip'])
  const iType = col(headers, ['type'])
  const transactions: ParsedTx[] = []
  for (const row of body) {
    const date = parseDay(cell(row, iDate))
    const amountCents = parseAmountCents(cell(row, iAmt))
    const description = cell(row, iDesc)
    if (!date || amountCents === null || !description) continue
    const check = cell(row, iCheck)
    transactions.push({
      date, description, amountCents,
      checkNumber: check || undefined,
      bankId: check || undefined,
      memo: cell(row, iType) || undefined,
    })
  }
  return {
    kind: 'bank', format: 'chase-checking', institution: 'Chase',
    transactions, details: {}, warnings: [],
  }
}

function parseChaseCredit(headers: string[], body: string[][]): ParsedStatement {
  const iDate = col(headers, ['transaction date', 'trans date'])
  const iPost = col(headers, ['post date'])
  const iDesc = col(headers, ['description'])
  const iAmt = col(headers, ['amount'])
  const iType = col(headers, ['type'])
  const iCat = col(headers, ['category'])
  const raw: { date: string; posted?: string; description: string; amountCents: number; type: string; category?: string }[] = []
  for (const row of body) {
    const date = parseDay(cell(row, iDate) || cell(row, iPost))
    const amountCents = parseAmountCents(cell(row, iAmt))
    const description = cell(row, iDesc)
    if (!date || amountCents === null || !description) continue
    raw.push({
      date, posted: parseDay(cell(row, iPost)) ?? undefined, description, amountCents,
      type: cell(row, iType), category: cell(row, iCat) || undefined,
    })
  }
  const flip = flipCardIfNeeded(raw)
  const transactions = raw.map((r) => ({
    date: r.date, postedDate: r.posted, description: r.description,
    amountCents: flip ? -r.amountCents : r.amountCents,
    categoryHint: r.category, memo: r.type || undefined,
  }))
  return {
    kind: 'card', format: 'chase-credit', institution: 'Chase',
    transactions, details: {}, warnings: flip ? ['Card amounts flipped so purchases are money out.'] : [],
  }
}

export function parseMappedCsv(text: string, map: ColumnMap): ParsedStatement {
  const rows = parseCsv(text)
  if (rows.length < 2) return empty('generic-csv', ['No rows found.'])
  const headers = rows[0]
  const idx = (name?: string) => (name ? headers.findIndex((h) => h === name) : -1)
  const iDate = idx(map.date)
  const iPost = idx(map.postedDate)
  const iDesc = idx(map.description)
  const iAmt = idx(map.amount)
  const iDebit = idx(map.debit)
  const iCredit = idx(map.credit)
  const iId = idx(map.id)
  const transactions: ParsedTx[] = []
  for (const row of rows.slice(1)) {
    const date = parseDay(cell(row, iDate) || cell(row, iPost))
    const description = cell(row, iDesc)
    let amountCents: number | null = null
    if (iAmt >= 0) amountCents = parseAmountCents(cell(row, iAmt))
    else {
      const debit = parseAmountCents(cell(row, iDebit)) ?? 0
      const credit = parseAmountCents(cell(row, iCredit)) ?? 0
      if (debit || credit) amountCents = credit - Math.abs(debit)
    }
    if (!date || amountCents === null || !description) continue
    if (map.invert) amountCents = -amountCents
    const id = cell(row, iId)
    transactions.push({ date, postedDate: parseDay(cell(row, iPost)) ?? undefined, description, amountCents, bankId: id || undefined })
  }
  return { kind: 'bank', format: 'generic-csv', transactions, details: {}, headers, warnings: [] }
}

function parseGenericCsv(text: string): ParsedStatement {
  const rows = parseCsv(text)
  if (!rows.length) return empty('generic-csv', ['Empty file.'])
  const headers = rows[0]
  const format = detectCsvFormat(headers)
  if (format === 'chase-checking') return parseChaseChecking(headers, rows.slice(1))
  if (format === 'chase-credit') return parseChaseCredit(headers, rows.slice(1))
  const map = guessMap(headers)
  const parsed = parseMappedCsv(text, map)
  const needsMapping = !map.date || !map.description || (!map.amount && !(map.debit && map.credit))
  return { ...parsed, headers, needsMapping, warnings: needsMapping ? ['Map the columns.'] : parsed.warnings }
}

function ofxTag(block: string, tag: string): string {
  const xml = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i'))
  if (xml) return xml[1].trim()
  const sgml = block.match(new RegExp(`<${tag}>([^\\r\\n<]*)`, 'i'))
  return sgml ? sgml[1].trim() : ''
}

function parseOfx(text: string, format: 'ofx' | 'qfx'): ParsedStatement {
  const acct = ofxTag(text, 'ACCTID')
  const org = ofxTag(text, 'ORG')
  const isCard = /<CCSTMTRS>|<CCACCTFROM>/i.test(text)
  const blocks = text.split(/<STMTTRN>/i).slice(1)
  const transactions: ParsedTx[] = []
  for (const raw of blocks) {
    const block = raw.split(/<\/STMTTRN>/i)[0]
    const date = parseDay(ofxTag(block, 'DTPOSTED') || ofxTag(block, 'DTUSER'))
    const amountCents = parseAmountCents(ofxTag(block, 'TRNAMT'))
    const description = ofxTag(block, 'NAME') || ofxTag(block, 'MEMO') || ofxTag(block, 'PAYEE')
    if (!date || amountCents === null || !description) continue
    const fit = ofxTag(block, 'FITID')
    transactions.push({
      date, description, amountCents, bankId: fit || undefined,
      memo: ofxTag(block, 'MEMO') || undefined,
      checkNumber: ofxTag(block, 'CHECKNUM') || undefined,
    })
  }
  const start = parseDay(ofxTag(text, 'DTSTART'))
  const end = parseDay(ofxTag(text, 'DTEND'))
  const bal = parseAmountCents(ofxTag(text, 'BALAMT'))
  return {
    kind: isCard ? 'card' : 'bank',
    format,
    institution: org || undefined,
    accountNumber: acct || undefined,
    accountMask: lastFour(acct),
    periodStart: start ?? undefined,
    periodEnd: end ?? undefined,
    transactions,
    details: bal !== null ? { endingBalanceCents: bal } : {},
    warnings: [],
  }
}

function moneyNear(text: string, labels: RegExp): number | undefined {
  const m = text.match(new RegExp(`(?:${labels.source})[^\\d$\\-(]{0,40}(\\(?-?\\$?[\\d,]+\\.\\d{2}\\)?)`, 'i'))
  if (!m) return undefined
  const cents = parseAmountCents(m[1])
  return cents === null ? undefined : Math.abs(cents)
}

export function parseStatementText(text: string, filename = ''): ParsedStatement {
  const compact = text.replace(/\u00a0/g, ' ')
  const lower = compact.toLowerCase()
  const warnings: string[] = []
  if (compact.replace(/\s/g, '').length < 40) {
    return { kind: 'unknown', format: 'pdf', transactions: [], details: {}, warnings: ['No text in this PDF. Scanned statements are not supported.'], scanned: true }
  }

  const yearMatch = compact.match(/\b(20\d{2})\b/)
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear()
  const mask = maskFromText(compact) ?? maskFromText(filename)
  const institution = /jpmorgan|chase/i.test(compact) ? 'Chase'
    : /rocket mortgage/i.test(compact) ? 'Rocket Mortgage'
    : /wells fargo/i.test(compact) ? 'Wells Fargo'
    : undefined

  if (/form\s*1099-?int|interest income/.test(lower) && /1099/.test(lower)) {
    const interest = moneyNear(compact, /(?:box\s*1|interest income)/i)
    const taxYear = Number((compact.match(/tax year\s*(20\d{2})/i) ?? compact.match(/\b(20\d{2})\b/) ?? [])[1]) || year
    return {
      kind: 'tax1099int', format: 'pdf', institution, accountMask: mask, accountNumber: mask,
      transactions: [], details: { interestEarnedCents: interest, taxYear, ytdInterestCents: interest },
      periodStart: `${taxYear}-01-01`, periodEnd: `${taxYear}-12-31`, warnings,
    }
  }

  if (/form\s*1098|mortgage interest statement/.test(lower)) {
    const interest = moneyNear(compact, /(?:box\s*1|mortgage interest(?: received)?)/i)
    const principal = moneyNear(compact, /(?:box\s*2|outstanding mortgage principal)/i)
    const taxYear = Number((compact.match(/tax year\s*(20\d{2})/i) ?? compact.match(/\b(20\d{2})\b/) ?? [])[1]) || year
    return {
      kind: 'tax1098', format: 'pdf', institution, accountMask: mask,
      transactions: [], details: { interestPaidCents: interest, ytdInterestCents: interest, taxYear, boxes: principal ? { principal } : undefined },
      periodStart: `${taxYear}-01-01`, periodEnd: `${taxYear}-12-31`, warnings,
    }
  }

  const loanLike = /mortgage statement|loan statement|principal|escrow|amount due/.test(lower) && /interest/.test(lower)
  const details: StatementDetails = {}
  if (loanLike) {
    details.principalPaidCents = moneyNear(compact, /principal(?:\s+paid)?/)
    details.interestPaidCents = moneyNear(compact, /interest(?:\s+paid)?/)
    details.escrowCents = moneyNear(compact, /escrow/)
    details.feesCents = moneyNear(compact, /(?:late\s+)?fees?/)
    details.ytdInterestCents = moneyNear(compact, /(?:year[- ]to[- ]date|ytd)\s+interest/)
    details.paymentCents = moneyNear(compact, /(?:regular\s+)?(?:monthly\s+)?payment|amount due/)
    details.endingBalanceCents = moneyNear(compact, /(?:principal\s+)?balance|unpaid principal/)
  }

  const transactions: ParsedTx[] = []
  let section: 'in' | 'out' | '' = ''
  for (const line of compact.split(/\r?\n/)) {
    const t = line.trim()
    if (/deposits?(?:\s+and\s+additions)?|credits?/i.test(t) && t.length < 40) { section = 'in'; continue }
    if (/withdrawals?|debits?|purchases?|payments?(?:\s+and\s+credits)?/i.test(t) && t.length < 48) {
      section = /payment/i.test(t) && /credit/i.test(t) ? 'in' : 'out'
      continue
    }
    const m = t.match(/^(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\s+(.+?)\s+(-?\$?[\d,]+\.\d{2})(?:\s+(-?\$?[\d,]+\.\d{2}))?$/)
    if (!m) continue
    const date = parseDay(m[1], year)
    let amountCents = parseAmountCents(m[3])
    if (!date || amountCents === null) continue
    if (section === 'out' && amountCents > 0) amountCents = -amountCents
    if (section === 'in' && amountCents < 0) amountCents = -amountCents
    const description = m[2].replace(/\s+/g, ' ').trim()
    if (!description) continue
    transactions.push({ date, description, amountCents })
  }

  const kind: StatementKind = loanLike ? 'loan' : /credit card|sapphire|freedom/.test(lower) ? 'card' : transactions.length ? 'bank' : 'unknown'
  if (!transactions.length && !loanLike) warnings.push('No transactions found in this PDF.')
  return {
    kind, format: 'pdf', institution, accountMask: mask, transactions, details, warnings,
  }
}

function empty(format: StatementFormat, warnings: string[]): ParsedStatement {
  return { kind: 'unknown', format, transactions: [], details: {}, warnings }
}

export function sniffKind(filename: string, bytes: Uint8Array): 'pdf' | 'ofx' | 'csv' | 'unknown' {
  const name = filename.toLowerCase()
  if (name.endsWith('.pdf') || (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) return 'pdf'
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, 400)).toUpperCase()
  if (name.endsWith('.ofx') || name.endsWith('.qfx') || name.endsWith('.qbo') || head.includes('OFXHEADER') || head.includes('<OFX>')) return 'ofx'
  if (name.endsWith('.csv') || name.endsWith('.txt') || head.includes(',')) return 'csv'
  return 'unknown'
}

export function parseStatementFile(opts: { filename: string; text?: string; pdfText?: string; map?: ColumnMap }): ParsedStatement {
  const name = opts.filename.toLowerCase()
  if (opts.pdfText !== undefined) {
    const parsed = parseStatementText(opts.pdfText, opts.filename)
    const mask = parsed.accountMask ?? maskFromText(opts.filename)
    return { ...parsed, accountMask: mask }
  }
  const text = opts.text ?? ''
  if (name.endsWith('.qfx') || name.endsWith('.qbo') || /OFXHEADER/i.test(text) || /<OFX>/i.test(text)) {
    return parseOfx(text, name.endsWith('.qfx') || name.endsWith('.qbo') ? 'qfx' : 'ofx')
  }
  if (opts.map) return parseMappedCsv(text, opts.map)
  return parseGenericCsv(text)
}
