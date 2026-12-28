import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Spinner } from '../components/Spinner'
import { useData } from '../lib/DataProvider'
import { displayName, maskLabel } from '../lib/format'
import { downloadStatementFile, listStatementFiles } from '../lib/statementFiles'
import {
  loadReviewQueue, planImport, readUpload, recentBatches, resolveReview, runImport, summaryText, undoImport,
  type ImportSummary, type ReviewItem,
} from '../lib/statementImport'
import { parseMappedCsv, type ColumnMap, type ParsedStatement } from '../lib/statementParse'
import { loadDaveyData } from '../lib/serverData'
import '../styles/import.css'

interface PendingFile {
  file: File
  parsed: ParsedStatement
  accountId?: string
}

export function ImportStatement() {
  const { accounts, reload } = useData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [review, setReview] = useState<ReviewItem[]>([])
  const [pending, setPending] = useState<PendingFile[]>([])
  const [batches, setBatches] = useState<{ id: string; added: number; status: string; createdAt: string }[]>([])
  const [files, setFiles] = useState<{ path: string; name: string }[]>([])
  const [drag, setDrag] = useState(false)

  const refreshSide = useCallback(async () => {
    const [queue, list] = await Promise.all([loadReviewQueue(), recentBatches()])
    setReview(queue)
    setBatches(list.slice(0, 8).map((b) => ({
      id: b.id, added: Number(b.payload.added ?? 0), status: String(b.payload.status ?? 'done'), createdAt: String(b.payload.createdAt ?? ''),
    })))
    const household = [...(await loadDaveyData()).records.values()][0]?.household_id
    if (household) setFiles((await listStatementFiles(household)).map((f) => ({ path: f.path, name: f.name })))
  }, [])

  useEffect(() => { void refreshSide() }, [refreshSide])

  async function handleFiles(list: FileList | File[]) {
    const incoming = [...list]
    if (!incoming.length) return
    setBusy(true)
    setError('')
    try {
      const parsed: PendingFile[] = []
      for (const file of incoming) parsed.push({ file, parsed: await readUpload(file) })
      const data = await loadDaveyData()
      const plan = planImport(data, parsed.map((p) => ({ filename: p.file.name, parsed: p.parsed })))
      const ready = parsed.map((p, i) => ({ ...p, accountId: plan.files[i].accountId }))
      const blocked = plan.files.filter((f) => !f.confident)
      setPending(ready.filter((_, i) => !plan.files[i].confident))
      const auto = ready.filter((_, i) => plan.files[i].confident)
      if (auto.length) {
        const result = await runImport({ files: auto })
        setSummary(result)
        await reload()
      } else {
        setSummary({ added: 0, recorded: 0, look: blocked.length, batchID: '' })
      }
      if (blocked.length && auto.length) {
        setSummary((s) => s ? { ...s, look: s.look + blocked.length } : s)
      }
      await refreshSide()
    } catch (e) {
      setError((e as Error).message || "Couldn't import.")
    } finally {
      setBusy(false)
    }
  }

  async function importPending(item: PendingFile, accountId: string, map?: ColumnMap) {
    setBusy(true)
    setError('')
    try {
      const parsed = map ? parseMappedCsv(await item.file.text(), map) : item.parsed
      const result = await runImport({ files: [{ file: item.file, parsed, accountId }] })
      setSummary(result)
      setPending((p) => p.filter((x) => x.file !== item.file))
      await reload()
      await refreshSide()
    } catch (e) {
      setError((e as Error).message || "Couldn't import.")
    } finally {
      setBusy(false)
    }
  }

  async function undo(id: string) {
    setBusy(true)
    setError('')
    try {
      await undoImport(id)
      setSummary(null)
      await reload()
      await refreshSide()
    } catch (e) {
      setError((e as Error).message || "Couldn't undo.")
    } finally {
      setBusy(false)
    }
  }

  if (!accounts) return <Spinner label="Loading import" />

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Import</h1>
          <p>Drop a statement. Davey matches the account and skips what is already recorded.</p>
        </div>
      </div>

      <label
        className={'import-drop' + (drag ? ' over' : '')}
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); void handleFiles(e.dataTransfer.files) }}
      >
        <input
          type="file"
          multiple
          accept=".csv,.ofx,.qfx,.qbo,.pdf,text/csv,application/pdf"
          aria-label="Statement files"
          onChange={(e) => { if (e.target.files) void handleFiles(e.target.files); e.target.value = '' }}
        />
        <strong>Drop files or choose</strong>
        <span className="muted small">CSV, OFX, QFX, PDF. Scanned PDFs are not supported.</span>
      </label>

      {busy && <Spinner label="Importing" />}
      {error && <p className="error" role="alert">{error}</p>}
      {summary && (
        <p className="notice" role="status" data-testid="import-summary">
          {summaryText(summary)}
          {summary.fileNote ? ` · ${summary.fileNote}` : ''}
          {summary.batchID && (
            <> · <button type="button" className="link-btn" onClick={() => void undo(summary.batchID)}>Undo</button></>
          )}
        </p>
      )}

      {pending.length > 0 && (
        <section className="card card-pad" aria-labelledby="pick-title">
          <h2 id="pick-title">Pick account</h2>
          {pending.map((item) => (
            <PendingPick key={item.file.name + item.file.size} item={item} accounts={accounts} onImport={importPending} />
          ))}
        </section>
      )}

      <section className="card" aria-labelledby="review-title">
        <div className="card-head"><h2 id="review-title">Need a look</h2><span className="muted small">{review.length}</span></div>
        {review.length === 0 ? <p className="muted card-notice">Nothing waiting.</p> : (
          <ul className="list">
            {review.map((r) => (
              <li key={r.id} className="row">
                <span className="row-main"><span className="row-title">{r.label}</span></span>
                {r.kind === 'duplicate' && (
                  <span className="row-actions">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void resolveReview(r, 'skip').then(refreshSide)}>Skip</button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void resolveReview(r, 'import').then(async () => { await reload(); await refreshSide() })}>Add</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {batches.length > 0 && (
        <section className="card" aria-labelledby="batch-title">
          <div className="card-head"><h2 id="batch-title">Recent imports</h2></div>
          <ul className="list">
            {batches.map((b) => (
              <li key={b.id} className="row">
                <span className="row-main">
                  <span className="row-title">{b.added} added</span>
                  <span className="row-sub">{b.status === 'undone' ? 'Undone' : b.createdAt.slice(0, 10)}</span>
                </span>
                {b.status !== 'undone' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => void undo(b.id)}>Undo</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {files.length > 0 && (
        <section className="card" aria-labelledby="files-title">
          <div className="card-head"><h2 id="files-title">Files</h2></div>
          <ul className="list">
            {files.map((f) => (
              <li key={f.path} className="row">
                <button type="button" className="link-btn" onClick={() => void downloadStatementFile(f.path).then((blob) => {
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = f.name
                  a.click()
                  URL.revokeObjectURL(url)
                })}>{f.name}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="muted small"><Link to="/transactions">Transactions</Link> · <Link to="/tax">Tax</Link> · <Link to="/loans">Loans</Link></p>
    </div>
  )
}

function PendingPick({ item, accounts, onImport }: {
  item: PendingFile
  accounts: { id: string; name: string; nickname?: string; mask?: string }[]
  onImport: (item: PendingFile, accountId: string, map?: ColumnMap) => Promise<void>
}) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '')
  const headers = item.parsed.headers ?? []
  const [map, setMap] = useState<ColumnMap>({})
  return (
    <div className="import-pending">
      <p><b>{item.file.name}</b> · {item.parsed.warnings[0] ?? 'Pick an account'}</p>
      {item.parsed.needsMapping && headers.length > 0 && (
        <div className="field-row">
          {(['date', 'description', 'amount'] as const).map((key) => (
            <label key={key} className="field"><span>{key}</span>
              <select className="input" value={map[key] ?? ''} onChange={(e) => setMap((m) => ({ ...m, [key]: e.target.value }))}>
                <option value="">Column</option>
                {headers.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      <div className="field-row">
        <label className="field"><span>Account</span>
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{displayName(a)} {maskLabel(a.mask)}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-primary" disabled={!accountId} onClick={() => void onImport(item, accountId, item.parsed.needsMapping ? map : undefined)}>Import</button>
      </div>
    </div>
  )
}
