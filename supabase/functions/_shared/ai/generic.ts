// A verified sentence for ANY tool result, written by code from the approved (role-stripped, model-safe) figures only. It is what stands in when a model's narration is empty,
// a bare JSON object, timed out or unavailable and the tool has no template of its own. No tool-specific rules: it reads the result's own column names, so a new tool is covered
// without a line of new code. It is handed the model-safe view (no cost columns for a role that may not see them), and it states only values that are in the result.
import type { ToolResult } from './types.ts'

const MONEY = /(?:sales|revenue|amount|price|cost|owing|balance|value|takings|profit)$/i
const humanise = (k: string) => k.replace(/^total_/, 'total ').replace(/_/g, ' ')
const fmt = (k: string, v: unknown): string => {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const n = v.toLocaleString('en-AU', { minimumFractionDigits: MONEY.test(k) ? 2 : 0, maximumFractionDigits: 2 })
    return MONEY.test(k) ? `$${n}` : n
  }
  if (typeof v === 'string' || typeof v === 'boolean') return String(v)
  return ''
}
const asOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', day: 'numeric', month: 'short', year: 'numeric' }) : '')

export function genericSummary(r: ToolResult, opts: { maxRows?: number } = {}): string {
  const rows = r.rows as Record<string, unknown>[]
  const cap = opts.maxRows ?? 5
  const lines: string[] = []
  const total = r.row_count ?? rows.length
  lines.push(total === 0 ? 'The lookup ran and found nothing.' : `${total} ${total === 1 ? 'result' : 'results'}${total > cap ? `, showing ${Math.min(cap, rows.length)}` : ''}:`)
  for (const row of rows.slice(0, cap)) {
    const parts = Object.entries(row).map(([k, v]) => [k, fmt(k, v)] as const).filter(([, s]) => s !== '').map(([k, s]) => `${humanise(k)} ${s}`)
    if (parts.length) lines.push(`- ${parts.join(', ')}`)
  }
  const sums = Object.entries(r.summary ?? {}).filter(([k]) => k !== 'rows_not_shown')
  if (sums.length) lines.push(`${sums.map(([k, v]) => `${humanise(k)}: ${fmt(k, v)}`).join('; ')}.`)
  if (r.as_of) lines.push(`Data as of ${asOf(r.as_of)}.`)
  return lines.join('\n')
}
