import { supabase } from './supabase'

export const STATEMENT_BUCKET = 'statement-files'

export interface StoredStatementFile {
  path: string
  name: string
  batchID: string
}

function householdPrefix(household: string, batchID: string, filename: string) {
  const safe = filename.replace(/[^\w.\-]+/g, '_').slice(0, 80)
  return `${household}/${batchID}/${safe}`
}

/** Upload the original file to the private household folder. Missing bucket is not fatal. */
export async function storeStatementFile(opts: {
  household: string
  batchID: string
  filename: string
  bytes: Blob
}): Promise<{ path?: string; error?: string }> {
  const path = householdPrefix(opts.household, opts.batchID, opts.filename)
  const { error } = await supabase.storage.from(STATEMENT_BUCKET).upload(path, opts.bytes, {
    upsert: false,
    contentType: opts.bytes.type || 'application/octet-stream',
  })
  if (error) return { error: error.message.includes('Bucket not found') || error.message.includes('not found') ? 'File storage is not set up yet.' : error.message }
  return { path }
}

export async function downloadStatementFile(path: string): Promise<Blob> {
  const { data, error } = await supabase.storage.from(STATEMENT_BUCKET).download(path)
  if (error || !data) throw new Error("Couldn't open that file.")
  return data
}

export async function listStatementFiles(household: string): Promise<StoredStatementFile[]> {
  const { data, error } = await supabase.storage.from(STATEMENT_BUCKET).list(household, { limit: 100 })
  if (error || !Array.isArray(data)) return []
  const out: StoredStatementFile[] = []
  for (const folder of data) {
    if (!folder.name) continue
    const inner = await supabase.storage.from(STATEMENT_BUCKET).list(`${household}/${folder.name}`, { limit: 50 })
    for (const file of Array.isArray(inner.data) ? inner.data : []) {
      out.push({ path: `${household}/${folder.name}/${file.name}`, name: file.name, batchID: folder.name })
    }
  }
  return out
}
