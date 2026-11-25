// Reads a Word or PDF file into plain text in the browser, so a procedure can be uploaded without saving it as text first. The file never leaves the computer:
// only the text that comes out is sent, and only when the admin presses Add. Both readers are loaded on demand so the rest of the app does not carry them.

export type DocKind = 'text' | 'docx' | 'pdf'

export function docKind(name: string, type = ''): DocKind | null {
  if (/\.(md|markdown|txt)$/i.test(name) || type.startsWith('text/')) return 'text'
  if (/\.docx$/i.test(name)) return 'docx'
  if (/\.pdf$/i.test(name) || type === 'application/pdf') return 'pdf'
  return null
}

/** Tidies extracted text: no stray spaces at line ends, no runs of blank lines. */
export function tidy(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** PDF lines come out as separate text pieces; join the pieces of a line, start a new line when the height changes, and a blank line when the gap is large. */
export function joinPdfItems(items: { str: string; y: number; h: number; eol: boolean }[]): string {
  let out = '', lastY: number | null = null
  for (const it of items) {
    if (lastY !== null && Math.abs(it.y - lastY) > 0.5) out += Math.abs(it.y - lastY) > it.h * 1.8 ? '\n\n' : '\n'
    else if (out && !out.endsWith('\n') && it.str && !out.endsWith(' ')) out += ' '
    out += it.str
    lastY = it.y
    if (it.eol && !out.endsWith('\n')) out += '\n'
  }
  return out
}

export async function readDocFile(file: File): Promise<string> {
  const kind = docKind(file.name, file.type)
  if (kind === 'text') return file.text()
  if (kind === 'docx') {
    const mammoth = await import('mammoth')
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })
    return tidy(r.value)
  }
  if (kind === 'pdf') {
    const pdfjs = await import('pdfjs-dist')
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    pdfjs.GlobalWorkerOptions.workerSrc = worker
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
    const pages: string[] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent()
      const items = content.items.flatMap((i) => ('str' in i ? [{ str: i.str, y: i.transform[5], h: i.height || 10, eol: !!i.hasEOL }] : []))
      pages.push(joinPdfItems(items))
    }
    return tidy(pages.join('\n\n'))
  }
  throw new Error('Upload a Word (.docx), PDF, text or Markdown file.')
}
