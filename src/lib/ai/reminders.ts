// Reminders on the screen. George only DRAFTS one; the person checks it here and saves it as themselves (Row Level Security ties it to them), so nothing is
// ever saved by the assistant. The bell reads the due ones and marks them done. In the app only: no email, no text message.
export const MAX_TEXT = 200
export const MAX_AHEAD_DAYS = 366

/** The value a datetime-local box wants ("2026-11-26T15:00") for an instant, in the browser's own time zone. */
export function toLocalInput(iso: string | number | Date): string {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}
/** The instant a datetime-local box holds, or null when it is empty or not a date. */
export function fromLocalInput(v: string): Date | null {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  return Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 ? null : d
}

/** What stops this reminder from being saved, in plain words, or "" when it is fine. */
export function checkReminder(text: string, due: Date | null, now = Date.now()): string {
  if (!text.trim()) return 'Say what to be reminded about.'
  if (text.trim().length > MAX_TEXT) return `Keep it to ${MAX_TEXT} characters.`
  if (!due) return 'Choose when.'
  if (due.getTime() <= now) return 'Choose a time that is still ahead.'
  if (due.getTime() > now + MAX_AHEAD_DAYS * 864e5) return 'A reminder can be at most a year ahead.'
  return ''
}

interface Sb {
  from(t: string): {
    insert(r: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>
    update(r: Record<string, unknown>): { eq(c: string, v: string): PromiseLike<{ error: { message: string } | null }> }
    select(c: string): { is(c: string, v: null): { lte(c: string, v: string): { order(c: string, o: { ascending: boolean }): { limit(n: number): PromiseLike<{ data: unknown; error: unknown }> } } } }
  }
}

export async function saveReminder(sb: Sb | null, text: string, due: Date): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!sb) return { ok: false, message: 'Reminders are not available here.' }
  const why = checkReminder(text, due)
  if (why) return { ok: false, message: why }
  try {
    const { error } = await sb.from('ai_reminders').insert({ text: text.trim().replace(/\s+/g, ' '), due_at: due.toISOString() })
    return error ? { ok: false, message: error.message } : { ok: true }
  } catch { return { ok: false, message: 'Could not save the reminder. Try again.' } }
}

/** The recorded proposal a reminder card was made from (see supabase/functions/_shared/ai/actions.ts). */
export interface ActionRef { id: string; hash: string; version: number; expires_at: string }
interface Rpc { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> }
/** What a failed confirmation means, in words a person can act on. */
export function actionMessage(raw: string): string {
  if (/stale/i.test(raw)) return 'This reminder changed since it was shown, so I have not saved it. Ask George again.'
  if (/expired|declined/i.test(raw)) return 'This reminder is no longer waiting for you. Ask George again.'
  if (/no such proposal/i.test(raw)) return 'I could not find that reminder to save. Ask George again.'
  return 'Could not save the reminder. Try again.'
}
/**
 * Saves the reminder by confirming the exact proposal that was shown (its hash and version), with the person's edits if they made any. Asking twice (a double tap, a reconnect) saves it once.
 * Returns the state the database says the proposal reached: saved, or expired (nothing saved).
 */
export async function confirmReminder(sb: Rpc | null, action: ActionRef, shown: { text: string; due_at: string; label: string }, text: string, due: Date): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!sb) return { ok: false, message: 'Reminders are not available here.' }
  const why = checkReminder(text, due)
  if (why) return { ok: false, message: why }
  const edit = text.trim().replace(/\s+/g, ' ') !== shown.text || due.toISOString() !== new Date(shown.due_at).toISOString() ? { text: text.trim().replace(/\s+/g, ' '), due_at: due.toISOString(), label: shown.label } : null
  try {
    const { data, error } = await sb.rpc('ai_action_confirm', { p_id: action.id, p_hash: action.hash, p_version: action.version, p_edit: edit })
    if (error) return { ok: false, message: actionMessage(error.message) }
    const row = (Array.isArray(data) ? data[0] : data) as { state?: string } | null
    return row?.state === 'saved' ? { ok: true } : { ok: false, message: actionMessage(String(row?.state ?? '')) }
  } catch { return { ok: false, message: 'Could not save the reminder. Try again.' } }
}
/** Discard: tell the database so the proposal is closed (best effort: nothing was saved either way). */
export async function declineReminder(sb: Rpc | null, action: ActionRef): Promise<void> { try { await sb?.rpc('ai_action_decline', { p_id: action.id }) } catch { /* nothing was saved */ } }

export interface DueReminder { id: string; text: string; due_at: string }
/** The person's open reminders that are due now or earlier, earliest first. Empty (not an error) when they cannot be read. */
export async function dueReminders(sb: Sb | null, now = new Date()): Promise<DueReminder[]> {
  if (!sb) return []
  try {
    const { data, error } = await sb.from('ai_reminders').select('id,text,due_at').is('done_at', null).lte('due_at', now.toISOString()).order('due_at', { ascending: true }).limit(20)
    if (error || !Array.isArray(data)) return []
    return (data as DueReminder[]).filter((r) => !!r && typeof r.id === 'string' && typeof r.text === 'string')
  } catch { return [] }
}
export async function finishReminder(sb: Sb | null, id: string): Promise<boolean> {
  if (!sb) return false
  try { return !(await sb.from('ai_reminders').update({ done_at: new Date().toISOString() }).eq('id', id)).error } catch { return false }
}
