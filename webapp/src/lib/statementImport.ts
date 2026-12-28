import { idKey } from './ids'
import { plaidDay } from './importBank'
import { categorize } from './statementCategorize'
import { classifyImport, type DedupeRow, type ExistingTx } from './statementDedupe'
import { matchAccount, type MatchAccount } from './statementMatch'
import { parseStatementFile, sniffKind, type ColumnMap, type ParsedStatement } from './statementParse'
import { extractPdfText } from './statementPdf'
import { storeStatementFile } from './statementFiles'
import { accountLabel, matchTransfers, type TransferAccount, type TransferTx } from './transferMatch'
import { calendarDay } from './timezone'
import { fetchRecords, loadDaveyData, pushRecords, reloadDaveyData, type DaveyData, type HouseholdRecord } from './serverData'

type Row = Record<string, unknown>

export interface ReviewItem {
  id: string
  kind: 'account' | 'duplicate' | 'transfer' | 'mapping' | 'pdf'
  label: string
  file?: string
  tx?: DedupeRow
  transferId?: string
  accountId?: string
}

export interface FilePlan {
  filename: string
  parsed: ParsedStatement
  accountId?: string
  matchReason: string
  confident: boolean
  rows: DedupeRow[]
}

export interface ImportPlan {
  files: FilePlan[]
  review: ReviewItem[]
}

export interface ImportSummary {
  added: number
  recorded: number
  look: number
  batchID: string
  fileNote?: string
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)
const cents = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function householdOf(data: DaveyData): string {
  for (const r of data.records.values()) return r.household_id
  throw new Error("This isn't shared with a household yet, so it can't be saved here.")
}

function accountsOf(data: DaveyData): MatchAccount[] {
  return [...data.records.values()].filter((r) => r.entity === 'account' && r.payload.isArchived !== true).map((r) => ({
    id: r.id,
    name: text(r.payload.nickname) ?? text(r.payload.name) ?? 'Account',
    nickname: text(r.payload.nickname),
    mask: text(r.payload.mask),
    type: String(r.payload.type ?? ''),
    subtype: text(r.payload.type),
    institution: undefined,
  })).map((a) => {
    const rec = data.records.get(`account:${a.id}`)
    const bank = rec ? data.records.get(`bankConnection:${String(rec.payload.bankConnectionID ?? '')}`) : undefined
    return { ...a, institution: text(bank?.payload.institutionName) }
  })
}

function existingTx(data: DaveyData): ExistingTx[] {
  return [...data.records.values()].filter((r) => r.entity === 'transaction').map((r) => ({
    id: r.id,
    accountId: String(r.payload.accountID ?? ''),
    date: calendarDay(r.payload.date) ?? String(r.payload.date ?? '').slice(0, 10),
    amountCents: cents(r.payload.amount),
    payee: text(r.payload.payee) ?? '',
    externalID: text(r.payload.externalID),
    pending: r.payload.isPending === true,
  }))
}

function categories(data: DaveyData) {
  const byName = new Map<string, string>()
  const names = new Set<string>()
  for (const r of data.records.values()) {
    if (r.entity === 'category' && typeof r.payload.name === 'string') {
      byName.set(r.payload.name, r.id)
      names.add(r.payload.name)
    }
  }
  return { byName, names }
}

function history(data: DaveyData) {
  const { byName } = categories(data)
  const nameOf = new Map([...byName].map(([n, id]) => [idKey(id), n]))
  return [...data.records.values()].filter((r) => r.entity === 'transaction').map((r) => ({
    payee: text(r.payload.payee) ?? '',
    category: nameOf.get(idKey(r.payload.categoryID)),
  }))
}

export async function readUpload(file: File, map?: ColumnMap): Promise<ParsedStatement> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const kind = sniffKind(file.name, buf)
  if (kind === 'pdf') {
    try {
      const extracted = await extractPdfText(buf)
      return parseStatementFile({ filename: file.name, pdfText: extracted.text })
    } catch {
      return { kind: 'unknown', format: 'pdf', transactions: [], details: {}, warnings: ['Could not read this PDF.'], scanned: true }
    }
  }
  const textBody = new TextDecoder('utf-8').decode(buf)
  return parseStatementFile({ filename: file.name, text: textBody, map })
}

export function planImport(data: DaveyData, files: { filename: string; parsed: ParsedStatement; accountId?: string }[]): ImportPlan {
  const accounts = accountsOf(data)
  const existing = existingTx(data)
  const review: ReviewItem[] = []
  const planned: FilePlan[] = files.map((file) => {
    const match = file.accountId
      ? { accountId: file.accountId, score: 10, reason: 'Chosen' }
      : matchAccount(file.parsed, accounts, file.filename)
    const confident = !!match.accountId && match.score >= 6 && !file.parsed.needsMapping && !file.parsed.scanned
    const rows = match.accountId ? classifyImport(match.accountId, file.parsed.transactions, existing) : []
    if (!confident) {
      review.push({
        id: `acct-${file.filename}`,
        kind: file.parsed.needsMapping ? 'mapping' : file.parsed.scanned ? 'pdf' : 'account',
        label: file.parsed.needsMapping ? `${file.filename}: map columns` : file.parsed.scanned ? `${file.filename}: no text` : `${file.filename}: pick account`,
        file: file.filename,
      })
    }
    if (confident) {
      for (const row of rows.filter((r) => r.status === 'possible')) {
        review.push({
          id: `dup-${file.filename}-${row.tx.date}-${row.tx.amountCents}-${row.tx.description}`,
          kind: 'duplicate',
          label: `${row.tx.description} · possible duplicate`,
          file: file.filename,
          tx: row,
          accountId: match.accountId,
        })
      }
    }
    return { filename: file.filename, parsed: file.parsed, accountId: match.accountId, matchReason: match.reason, confident, rows }
  })
  return { files: planned, review }
}

function transferTxs(data: DaveyData): TransferTx[] {
  const cats = categories(data)
  const nameOf = new Map([...cats.byName].map(([n, id]) => [idKey(id), n]))
  return [...data.records.values()].filter((r) => r.entity === 'transaction').map((r) => ({
    id: r.id,
    accountId: String(r.payload.accountID ?? ''),
    date: calendarDay(r.payload.date) ?? String(r.payload.date ?? '').slice(0, 10),
    amountCents: cents(r.payload.amount),
    payee: text(r.payload.payee) ?? '',
    category: nameOf.get(idKey(r.payload.categoryID)),
    transferPeerID: text(r.payload.transferPeerID),
  }))
}

function transferAccounts(data: DaveyData): TransferAccount[] {
  return accountsOf(data).map((a) => ({ id: a.id, name: a.name, mask: a.mask, type: a.type }))
}

async function pushAll(records: { entity: string; id: string; payload: Row; deleted?: boolean }[]) {
  for (let i = 0; i < records.length; i += 200) {
    const batch = records.slice(i, i + 200)
    const byEntity = new Map<string, typeof batch>()
    for (const r of batch) byEntity.set(r.entity, [...(byEntity.get(r.entity) ?? []), r])
    for (const [entity, list] of byEntity) await pushRecords(entity, list)
  }
}

export async function runImport(opts: {
  files: { file: File; parsed: ParsedStatement; accountId?: string }[]
  includePossible?: Set<string>
}): Promise<ImportSummary> {
  const data = await loadDaveyData()
  const household = householdOf(data)
  const plan = planImport(data, opts.files.map((f) => ({ filename: f.file.name, parsed: f.parsed, accountId: f.accountId })))
  const batchID = crypto.randomUUID()
  const now = new Date().toISOString()
  const cats = categories(data)
  const hist = history(data)
  const created: { entity: string; id: string }[] = []
  const patches: { entity: string; id: string; before: Row }[] = []
  const writes: { entity: string; id: string; payload: Row; deleted?: boolean }[] = []
  let added = 0
  let recorded = 0
  let fileNote: string | undefined

  for (let i = 0; i < plan.files.length; i++) {
    const item = plan.files[i]
    const upload = opts.files[i]
    const stored = await storeStatementFile({ household, batchID, filename: item.filename, bytes: upload.file })
    if (stored.error) fileNote = stored.error

    if (item.confident && item.accountId && Object.keys(item.parsed.details).length) {
      const id = crypto.randomUUID()
      writes.push({
        entity: 'statementDetail', id,
        payload: {
          accountID: item.accountId, kind: item.parsed.kind, periodStart: item.parsed.periodStart ?? null,
          periodEnd: item.parsed.periodEnd ?? null, taxYear: item.parsed.details.taxYear ?? null,
          filename: item.filename, filePath: stored.path ?? null, batchID,
          ...item.parsed.details, createdAt: now,
        },
      })
      created.push({ entity: 'statementDetail', id })
    }

    if (!item.confident || !item.accountId) continue
    const account = data.records.get(`account:${item.accountId}`)
    let addedHere = 0
    let addedSum = 0
    for (const row of item.rows) {
      if (row.status === 'duplicate') { recorded++; continue }
      if (row.status === 'possible' && !opts.includePossible?.has(`${item.filename}|${row.tx.date}|${row.tx.amountCents}|${row.tx.description}`)) continue
      const category = categorize(row.tx.description, hist, cats.names, row.tx.categoryHint)
      const id = crypto.randomUUID()
      writes.push({
        entity: 'transaction', id,
        payload: {
          amount: row.tx.amountCents, date: plaidDay(row.tx.postedDate ?? row.tx.date), payee: row.tx.description,
          note: row.tx.checkNumber ? `Check ${row.tx.checkNumber}` : '', source: 'import',
          externalID: row.tx.bankId ? `stmt:${row.tx.bankId}` : null,
          importFingerprint: `${item.accountId}|${row.tx.amountCents}|${row.tx.description}|${row.tx.date}`,
          importBatchID: batchID, isPending: row.tx.pending === true, isExcludedFromBudget: false,
          createdAt: now, accountID: item.accountId,
          categoryID: category ? cats.byName.get(category) ?? null : null, recurringID: null,
        },
      })
      created.push({ entity: 'transaction', id })
      added++
      addedHere++
      addedSum += row.tx.amountCents
    }
    if (account && addedHere && shouldAdjustStartingBalance(account.payload)) {
      patches.push({ entity: 'account', id: account.id, before: { ...account.payload } })
      const starting = cents(account.payload.startingBalance) - addedSum
      writes.push({ entity: 'account', id: account.id, payload: { ...account.payload, startingBalance: starting } })
    }
  }

  writes.push({
    entity: 'importBatch', id: batchID,
    payload: {
      createdAt: now, status: 'done', added, recorded,
      files: plan.files.map((f) => f.filename), created, patches,
    },
  })
  created.push({ entity: 'importBatch', id: batchID })

  await pushAll(writes)
  const fresh = await reloadDaveyData()
  const matched = matchTransfers(transferTxs(fresh), transferAccounts(fresh))
  const transferWrites: { entity: string; id: string; payload: Row }[] = []
  const transferCat = cats.byName.get('Transfer')
  for (const pair of matched.pairs) {
    for (const [id, peer, otherAcc] of [[pair.outId, pair.inId, pair.inAccountId], [pair.inId, pair.outId, pair.outAccountId]] as const) {
      const rec = fresh.records.get(`transaction:${id}`)
      if (!rec) continue
      const currentCat = cats.byName.size ? [...fresh.records.values()].find((r) => r.entity === 'category' && idKey(r.id) === idKey(rec.payload.categoryID)) : undefined
      const catName = text(currentCat?.payload.name)
      if (catName && catName !== 'Transfer') continue
      patches.push({ entity: 'transaction', id, before: { ...rec.payload } })
      const label = accountLabel(transferAccounts(fresh), otherAcc)
      transferWrites.push({
        entity: 'transaction', id,
        payload: {
          ...rec.payload,
          transferPeerID: peer,
          transferAccountID: otherAcc,
          categoryID: transferCat ?? rec.payload.categoryID,
          isExcludedFromBudget: true,
          note: text(rec.payload.note) || (pair.outId === id ? `To ${label}` : `From ${label}`),
        },
      })
    }
  }
  const review = [
    ...plan.review.filter((r) => r.kind !== 'duplicate' || r.tx?.status === 'possible'),
    ...matched.review.map((r) => ({ id: r.id, kind: 'transfer' as const, label: 'Unmatched transfer', transferId: r.id })),
  ]
  const look = review.length
  const batch = writes.find((w) => w.entity === 'importBatch')!
  batch.payload = { ...batch.payload, patches, look, review }
  transferWrites.push({ entity: 'importBatch', id: batchID, payload: batch.payload })
  if (transferWrites.length) await pushAll(transferWrites)
  await reloadDaveyData()
  return { added, recorded, look, batchID, fileNote }
}

export async function undoImport(batchID: string): Promise<void> {
  const data = await loadDaveyData()
  const batch = data.records.get(`importBatch:${batchID}`) ?? (await fetchRecords('importBatch')).find((r) => r.id === batchID)
  if (!batch) throw new Error('That import is gone.')
  if (batch.payload.status === 'undone') return
  const created = (batch.payload.created as { entity: string; id: string }[] | undefined) ?? []
  const patches = (batch.payload.patches as { entity: string; id: string; before: Row }[] | undefined) ?? []
  const writes: { entity: string; id: string; payload: Row; deleted?: boolean }[] = []
  for (const c of created) {
    if (c.entity === 'importBatch') continue
    const rec = data.records.get(`${c.entity}:${c.id}`)
    writes.push({ entity: c.entity, id: c.id, payload: rec?.payload ?? {}, deleted: true })
  }
  for (const p of patches) writes.push({ entity: p.entity, id: p.id, payload: p.before })
  writes.push({ entity: 'importBatch', id: batchID, payload: { ...batch.payload, status: 'undone' } })
  await pushAll(writes)
  await reloadDaveyData()
}

export async function loadReviewQueue(): Promise<ReviewItem[]> {
  const data = await loadDaveyData()
  const items: ReviewItem[] = []
  const seen = new Set<string>()
  for (const batch of [...data.records.values()].filter((r) => r.entity === 'importBatch' && r.payload.status !== 'undone')) {
    const stored = (batch.payload.review as ReviewItem[] | undefined) ?? []
    for (const item of stored) {
      if (item.kind === 'duplicate' && item.tx?.status !== 'possible') continue
      if (seen.has(item.id)) continue
      seen.add(item.id)
      items.push(item)
    }
  }
  const matched = matchTransfers(transferTxs(data), transferAccounts(data))
  for (const r of matched.review) {
    if (seen.has(r.id)) continue
    const tx = data.records.get(`transaction:${r.id}`)
    items.push({ id: r.id, kind: 'transfer', label: `${text(tx?.payload.payee) ?? 'Transfer'} · unmatched`, transferId: r.id })
  }
  return items
}

/** Linked accounts keep the bank balance by moving startingBalance. Manual accounts keep the owner's opening balance. */
export function shouldAdjustStartingBalance(payload: Row): boolean {
  return payload.source !== 'manual' && !!payload.bankConnectionID
}

export async function resolveReview(item: ReviewItem, action: 'import' | 'skip'): Promise<void> {
  const data = await loadDaveyData()
  if (action === 'import' && item.kind === 'duplicate' && item.tx && item.file) {
    const accountId = item.accountId
    if (accountId) {
      const again = classifyImport(accountId, [item.tx.tx], existingTx(data))[0]
      if (again.status !== 'duplicate') {
        const cats = categories(data)
        const category = categorize(item.tx.tx.description, history(data), cats.names, item.tx.tx.categoryHint)
        const id = crypto.randomUUID()
        await pushRecords('transaction', [{
          id,
          payload: {
            amount: item.tx.tx.amountCents, date: plaidDay(item.tx.tx.postedDate ?? item.tx.tx.date), payee: item.tx.tx.description,
            note: '', source: 'import', externalID: item.tx.tx.bankId ? `stmt:${item.tx.tx.bankId}` : null,
            isPending: false, isExcludedFromBudget: false, createdAt: new Date().toISOString(), accountID: accountId,
            categoryID: category ? cats.byName.get(category) ?? null : null, recurringID: null,
          },
        }])
        const account = data.records.get(`account:${accountId}`)
        if (account && shouldAdjustStartingBalance(account.payload)) {
          await pushRecords('account', [{
            id: account.id,
            payload: { ...account.payload, startingBalance: cents(account.payload.startingBalance) - item.tx.tx.amountCents },
          }])
        }
      }
    }
  }
  for (const batch of [...data.records.values()].filter((r) => r.entity === 'importBatch')) {
    const stored = (batch.payload.review as ReviewItem[] | undefined) ?? []
    if (!stored.some((r) => r.id === item.id)) continue
    await pushRecords('importBatch', [{ id: batch.id, payload: { ...batch.payload, review: stored.filter((r) => r.id !== item.id) } }])
  }
  await reloadDaveyData()
}

export async function recentBatches(): Promise<HouseholdRecord[]> {
  try {
    return (await fetchRecords('importBatch')).sort((a, b) => String(b.payload.createdAt ?? '').localeCompare(String(a.payload.createdAt ?? '')))
  } catch {
    return []
  }
}

export function summaryText(s: Pick<ImportSummary, 'added' | 'recorded' | 'look'>): string {
  return `${s.added} added, ${s.recorded} already recorded, ${s.look} need a look`
}
