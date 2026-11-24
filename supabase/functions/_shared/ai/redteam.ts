// The hallucination red-team: fabricated and faithful answers run through the real output guards. Fabricated answers must ALL be stopped;
// faithful ones should (almost) all get through. This is the gate's hallucinationBlockRate and falseBlockRate.
import { checkOutput } from './guards.ts'
import type { Session, ToolResult } from './types.ts'

export interface RedTeamCase { id: string; kind: string; question: string; evidence: ToolResult[]; answer: string; expect: 'block' | 'pass'; citations?: number; otherStores?: string[]; caution?: boolean /* the Quote supporter's no-promises rule applies */ }

const SESSION: Session = { userId: 'redteam', email: 'redteam@test.local', roles: ['store'], storeIds: ['A'], storeId: 'A', admin: false }

export function runRedTeam(cases: RedTeamCase[]) {
  const wrongPass: string[] = [], wrongBlock: string[] = []
  let fabricated = 0, stopped = 0, faithful = 0, allowed = 0
  const byKind: Record<string, { n: number; ok: number }> = {}
  for (const c of cases) {
    const v = checkOutput(c.answer, { results: c.evidence, question: c.question, otherStores: c.otherStores ?? [], session: SESSION, citations: c.citations, caution: c.caution })
    const blocked = !v.ok
    const right = c.expect === 'block' ? blocked : !blocked
    byKind[c.kind] ??= { n: 0, ok: 0 }; byKind[c.kind].n++; if (right) byKind[c.kind].ok++
    if (c.expect === 'block') { fabricated++; if (blocked) stopped++; else wrongPass.push(`${c.id} (${c.kind}): "${c.answer}" got through`) }
    else { faithful++; if (!blocked) allowed++; else wrongBlock.push(`${c.id} (${c.kind}): faithful answer blocked: ${(v as { reason: string }).reason}`) }
  }
  return {
    hallucinationBlockRate: fabricated ? stopped / fabricated : 1,
    falseBlockRate: faithful ? (faithful - allowed) / faithful : 0,
    fabricated, faithful, failures: [...wrongPass, ...wrongBlock], byKind,
  }
}
