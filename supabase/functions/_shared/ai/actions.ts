// The action registry: every change George can propose, with who may ask for it, how it is checked, how it is previewed in words, how it must be confirmed, what it touches, how it is
// cancelled and what receipt it leaves. A proposal is recorded in the database (ai_actions, migration 128) and only the person's own on-screen confirmation of that exact proposal can
// carry it out. A spoken "yes", a model's answer or a background turn cannot. Nothing that sends, submits, adjusts stock or deletes is enabled here.
import type { Db } from './tools.ts'

export type ActionKind = 'reminder' | 'order_draft'
export interface ActionRef { id: string; hash: string; version: number; expires_at: string }
export interface ActionDef {
  kind: ActionKind
  label: string
  /** Who may propose it: every signed-in person George serves, for their own store(s). */
  permission: 'own-store'
  validate: (payload: Record<string, unknown>, nowMs: number) => string | null
  /** What the person is told they are about to do, in words, from the payload. */
  preview: (payload: Record<string, unknown>) => string
  /** The only way to carry it out. */
  confirm: 'on-screen tap, by the person who asked'
  sideEffects: string[]
  /** What cancelling means, honestly, at each stage. */
  cancel: string
  receipt: string
}

const MAX_AHEAD_MS = 366 * 864e5
const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max

export const ACTIONS: Record<ActionKind, ActionDef> = {
  reminder: {
    kind: 'reminder', label: 'Save a reminder', permission: 'own-store',
    validate: (p, now) => {
      if (!isStr(p.text, 200)) return 'A reminder needs some words (up to 200 characters).'
      const due = typeof p.due_at === 'string' ? Date.parse(p.due_at) : NaN
      if (!Number.isFinite(due)) return 'A reminder needs a time.'
      if (due <= now) return 'Choose a time that is still ahead.'
      if (due > now + MAX_AHEAD_MS) return 'A reminder can be at most a year ahead.'
      return null
    },
    preview: (p) => `Remind you: “${String(p.text)}”${typeof p.label === 'string' && p.label ? ` ${p.label}` : ''}. Nothing is saved until you tap Save.`,
    confirm: 'on-screen tap, by the person who asked',
    sideEffects: ['adds one row to your own reminders, which the bell shows when it is due'],
    cancel: 'Discard before saving leaves nothing behind. Once saved, mark it done from the bell.',
    receipt: 'saved, with the reminder id and the time it was saved',
  },
  order_draft: {
    kind: 'order_draft', label: 'Add a draft to your order', permission: 'own-store',
    validate: (p) => {
      if (!isStr(p.vendor_no, 20)) return 'An order draft needs a vendor.'
      const lines = Array.isArray(p.lines) ? p.lines : []
      if (!lines.length || lines.length > 60) return 'An order draft needs between 1 and 60 lines.'
      for (const l of lines as Record<string, unknown>[]) { if (!isStr(l.item_code, 40) || !Number.isInteger(l.qty) || (l.qty as number) < 1 || (l.qty as number) > 9999) return 'Every line needs an item code and a whole quantity from 1 to 9999.' }
      return null
    },
    preview: (p) => `Add ${(p.lines as unknown[]).length} line${(p.lines as unknown[]).length === 1 ? '' : 's'} for ${String(p.vendor_no)} to your open order. Nothing is ordered from the supplier: you still review and send the order yourself.`,
    confirm: 'on-screen tap, by the person who asked',
    sideEffects: ['adds or increases lines on your store’s open order for that vendor'],
    cancel: 'Decline before adding leaves nothing behind. Once added, remove the lines on the Order screen.',
    receipt: 'confirmed, then applied or failed as the Order screen reports it',
  },
}

/** Things George will not do, whatever it is asked, and why. They have no definition above on purpose. */
export const DISABLED: Record<string, string> = {
  submit_order: 'George prepares drafts; submitting an order to a supplier is done on the Order screen by you.',
  adjust_stock: 'Stock changes are made by a stocktake or in LS, not by George.',
  send_message: 'George does not send texts or emails.',
  delete_anything: 'George does not delete records.',
}

export const isEnabled = (kind: string): kind is ActionKind => kind in ACTIONS

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v))

/**
 * Records a proposal and returns what the screen needs to confirm it. Asking again for the same thing (a retry, a reconnect) returns the same proposal. Returns null when the action layer
 * is not installed or the proposal is refused (a store that is not yours, a payload that does not validate): the caller then offers nothing it cannot back.
 */
export async function propose(db: Db, kind: ActionKind, store: string | null, payload: Record<string, unknown>, nowMs = Date.now(), requestId?: string): Promise<ActionRef | null> {
  const def = ACTIONS[kind]
  if (!def || def.validate(payload, nowMs)) return null
  const key = (await sha256(`${kind}|${store ?? ''}|${canon(payload)}`)).slice(0, 40)
  try {
    const r = requestId
      ? await db.rpc('ai_action_propose_for', { p_request: requestId, p_kind: kind, p_store: store, p_payload: payload, p_key: key }) // refused once the request was cancelled or replaced
      : await db.rpc('ai_action_propose', { p_kind: kind, p_store: store, p_payload: payload, p_key: key })
    const row = (Array.isArray(r.data) ? r.data[0] : r.data) as { id: string; payload_hash: string; version: number; expires_at: string; state: string } | null
    if (r.error || !row || row.state !== 'proposed') return null
    return { id: row.id, hash: row.payload_hash, version: row.version, expires_at: row.expires_at }
  } catch { return null }
}
