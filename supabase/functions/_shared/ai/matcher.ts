// The capability matcher (V10): when the rules and the small model have not chosen a lookup, the question is matched to what this person's assistant really offers by the words of
// the catalogue itself (what each use case says it answers, and its example questions). No question is written in here: add a capability to catalogue.ts and it is found.
// Conservative by design: it picks only a clear winner, only a lookup that needs nothing from the person beyond the question, and otherwise says nothing (the caller then asks).
import { USE_CASES } from './catalogue.ts'
import type { AgentRow } from './types.ts'

const STOP = new Set(('a an the and or of to for in on at by with from is are was were be been do does did can could would should will my our your me we you i it its this that these those what which who how when where why any all some there here have has had not no just also please tell show give about than then them they their out up down over into per each more most less least get got lot lots one ones').split(' '))
const stem = (w: string) => w.replace(/(?:ing|ed|es|s)$/, '')
export const wordsOf = (t: string): string[] => (t.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []).filter((w) => !STOP.has(w)).map(stem)

export interface Match { tool: string; score: number; second: number }

/** The best-fitting lookup among the tools this agent may use, from the catalogue's own words. Null when nothing is a clear winner. */
export function matchCapability(question: string, agent: AgentRow, usable: (tool: string) => boolean): Match | null {
  const q = new Set(wordsOf(question))
  if (q.size === 0) return null
  const tools = agent.allowed_tools.filter((t) => USE_CASES[t] && usable(t))
  // A word that every tool of this agent shares says nothing about which one is wanted.
  const docs = tools.map((t) => ({ t, w: new Set(wordsOf(`${USE_CASES[t].answers} ${USE_CASES[t].examples.join(' ')} ${t.replace(/_/g, ' ')}`)) }))
  const df = new Map<string, number>()
  for (const d of docs) for (const w of d.w) df.set(w, (df.get(w) ?? 0) + 1)
  const scored = docs.map((d) => ({ tool: d.t, score: [...q].filter((w) => d.w.has(w)).reduce((s, w) => s + Math.log(1 + docs.length / (df.get(w) ?? 1)), 0) })).sort((a, b) => b.score - a.score)
  const [a, b] = scored
  if (!a || a.score < 2.2 || a.score < (b?.score ?? 0) * 1.6) return null
  return { tool: a.tool, score: a.score, second: b?.score ?? 0 }
}
