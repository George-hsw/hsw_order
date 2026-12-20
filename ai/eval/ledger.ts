// The CUMULATIVE spending ledger for paid model evaluation (V10.1). One file, shared by every run, model, planner mode and retry. The authorised total is ZERO until a person raises it
// with the explicit command below; a paid run RESERVES its own cap against what is left before it starts (so two runs can never both spend the same money), and settles to the real
// spend when it ends. A run that crashes keeps its reservation: the ledger errs towards spending less, never more. Nothing in the application or the other scripts can raise the total.
//   npx tsx ai/eval/ledger.ts status
//   npx tsx ai/eval/ledger.ts approve --usd 5 --yes-i-authorise-paid-spending    (the ONLY way to authorise money; run by the person, never by the assistant)
import fs from 'node:fs'
import path from 'node:path'

export interface LedgerEntry { at: string; run: string; reservedUsd: number; spentUsd: number | null }
export interface Ledger { authorisedUsd: number; approvals: { at: string; addedUsd: number; note: string }[]; entries: LedgerEntry[] }
export const LEDGER_PATH = path.resolve('AI_AUDIT/EVIDENCE/spend-ledger.json')
const empty = (): Ledger => ({ authorisedUsd: 0, approvals: [], entries: [] })

export function load(file = LEDGER_PATH): Ledger {
  if (!fs.existsSync(file)) return empty()
  const l = JSON.parse(fs.readFileSync(file, 'utf8')) as Ledger
  if (!(l.authorisedUsd >= 0) || !Array.isArray(l.entries)) throw new Error(`the spending ledger ${file} is malformed; refusing every paid run until it is fixed`)
  return l
}
export function save(l: Ledger, file = LEDGER_PATH): void { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(l, null, 2)}\n`) }
/** Money that is spent, or reserved by a run that has not settled. */
export const committed = (l: Ledger): number => l.entries.reduce((s, e) => s + (e.spentUsd ?? e.reservedUsd), 0)
export const remaining = (l: Ledger): number => Math.max(0, Math.round((l.authorisedUsd - committed(l)) * 1e6) / 1e6)

/** Reserves a run's own cap. Refuses (throws) unless that much is still authorised. A zero-cost run reserves nothing and is always allowed. */
export function reserve(run: string, usd: number, file = LEDGER_PATH): void {
  if (!(usd >= 0) || !Number.isFinite(usd)) throw new Error(`the run's spending cap must be a number of dollars, got ${usd}`)
  if (usd === 0) return
  const l = load(file)
  if (usd > remaining(l)) throw new Error(`PAID RUN REFUSED: it may spend up to $${usd}, but only $${remaining(l)} of paid spending is authorised and unreserved (authorised in total: $${l.authorisedUsd}). The default is $0. A person must run: npx tsx ai/eval/ledger.ts approve --usd <amount> --yes-i-authorise-paid-spending`)
  l.entries.push({ at: new Date().toISOString(), run, reservedUsd: usd, spentUsd: null })
  save(l, file)
}
/** Replaces the reservation with what was really spent (never more than was reserved: the run stops itself at its cap). */
export function settle(run: string, spentUsd: number, file = LEDGER_PATH): void {
  const l = load(file)
  const e = [...l.entries].reverse().find((x) => x.run === run && x.spentUsd === null)
  if (!e) return
  e.spentUsd = Math.min(Math.max(0, spentUsd), e.reservedUsd)
  save(l, file)
}
export function approve(usd: number, note: string, file = LEDGER_PATH): Ledger {
  if (!(usd > 0) || !Number.isFinite(usd)) throw new Error('approve needs a positive --usd')
  const l = load(file)
  l.authorisedUsd = Math.round((l.authorisedUsd + usd) * 1e6) / 1e6
  l.approvals.push({ at: new Date().toISOString(), addedUsd: usd, note })
  save(l, file)
  return l
}

if (process.argv[1]?.endsWith('ledger.ts')) {
  const [cmd, ...a] = process.argv.slice(2)
  const flag = (n: string) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : undefined }
  if (cmd === 'approve') {
    if (!a.includes('--yes-i-authorise-paid-spending')) { console.error('approve needs --yes-i-authorise-paid-spending: this raises the total money that paid evaluation runs may spend, across all models and runs'); process.exit(1) }
    const l = approve(Number(flag('usd')), flag('note') ?? '')
    console.log(`authorised in total: $${l.authorisedUsd}; unreserved: $${remaining(l)}`)
  } else {
    const l = load()
    console.log(`authorised in total: $${l.authorisedUsd}; committed (spent or reserved): $${committed(l).toFixed(4)}; still available: $${remaining(l).toFixed(4)}; runs recorded: ${l.entries.length}`)
  }
}
