// Data minimisation: what leaves for a cloud model is the least that can answer the question.
// The UI still gets the full tool result. The model gets only allowlisted fields, a capped number of rows, any personal details
// scrubbed, and totals worked out by code. The output check then holds the model to exactly what it was shown.
import type { ToolDef } from './guards.ts'
import type { ToolResult } from './types.ts'

const SCRUB = [/[\w.+-]+@[\w-]+\.[\w.-]+/g, /(?:\+?61|0)[\s-]?[2-478](?:[\s-]?\d){8}\b/g]
export const scrub = (v: string) => SCRUB.reduce((t, re) => t.replace(re, '[removed]'), v)

export function forModel(r: ToolResult, def: ToolDef): ToolResult {
  const keep = new Set(def.modelFields ?? [])
  const cap = def.modelRows ?? 20
  const all = r.rows as Record<string, unknown>[]
  const rows = all.slice(0, cap).map((row) => {
    const out: Record<string, unknown> = {}
    for (const k of keep) if (k in row) out[k] = typeof row[k] === 'string' ? scrub(row[k] as string) : row[k]
    return out
  })
  const summary: Record<string, number> = { ...(r.summary ?? {}) }
  for (const f of def.sumFields ?? []) summary[`total_${f}`] = Math.round(all.reduce((t, row) => t + (Number(row[f]) || 0), 0) * 100) / 100
  if (all.length > cap) summary.rows_not_shown = all.length - cap
  return { rows, as_of: r.as_of, row_count: r.row_count, ...(r.report ? { report: r.report } : {}), ...(r.exact ? { exact: true } : {}), ...(Object.keys(summary).length ? { summary } : {}) }
}

/** Roughly what leaves the building: a size to log and cap. */
export const payloadSize = (r: ToolResult) => JSON.stringify(r).length
