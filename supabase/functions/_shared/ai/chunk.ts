// Cuts a document into passages. Pure and import-free, so the admin screen (to count and send sections) and the server (to check them) use the same code.
export interface Chunk { ord: number; heading: string; body: string }

/** Splits Markdown at headings, then at paragraphs so no piece is longer than `max`. Each chunk keeps its heading path for citing. */
export function chunkMarkdown(md: string, max = 900): Chunk[] {
  const out: Chunk[] = []
  const path: string[] = []
  let buf: string[] = []
  const flush = () => {
    const text = buf.join('\n').trim(); buf = []
    if (!text) return
    const heading = path.filter(Boolean).join(' > ')
    let cur = ''
    for (const para of text.split(/\n{2,}/)) {
      if (cur && cur.length + para.length + 2 > max) { out.push({ ord: out.length, heading, body: cur.trim() }); cur = '' }
      if (para.length > max) { // one huge paragraph: cut on sentence ends
        for (const s of para.match(/[^.!?\n]+[.!?]*\s*/g) ?? [para]) { if (cur && cur.length + s.length > max) { out.push({ ord: out.length, heading, body: cur.trim() }); cur = '' } cur += s }
      } else cur += (cur ? '\n\n' : '') + para
    }
    if (cur.trim()) out.push({ ord: out.length, heading, body: cur.trim() })
  }
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^(#{1,4})\s+(.+?)\s*$/)
    if (h) { flush(); path.length = h[1].length - 1; path[h[1].length - 1] = h[2] } else buf.push(line)
  }
  flush()
  return out
}
