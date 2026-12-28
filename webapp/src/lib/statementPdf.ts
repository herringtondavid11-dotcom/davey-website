/** Text-based PDF extraction with pdf.js. Scanned image PDFs return empty text. */

export async function extractPdfText(data: ArrayBuffer | Uint8Array): Promise<{ text: string; pages: number }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && !/jsdom/i.test(navigator.userAgent)) {
    const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const doc = await pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const content = await page.getTextContent()
    const line: string[] = []
    let lastY: number | undefined
    const rows: string[] = []
    for (const item of content.items) {
      if (!('str' in item)) continue
      const y = 'transform' in item ? Number(item.transform[5]) : 0
      if (lastY !== undefined && Math.abs(y - lastY) > 2) {
        rows.push(line.join(' ').replace(/\s+/g, ' ').trim())
        line.length = 0
      }
      if (item.str) line.push(item.str)
      lastY = y
    }
    if (line.length) rows.push(line.join(' ').replace(/\s+/g, ' ').trim())
    pages.push(rows.filter(Boolean).join('\n'))
  }
  return { text: pages.join('\n\n'), pages: doc.numPages }
}
