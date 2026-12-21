// An order draft is added to the order only after the person's own tap confirms the exact proposal they were shown (migration 128), and the result is reported back so the record says
// what really happened: applied, or failed. Without a recorded proposal (an older server) the card works the way it always did.
import type { Choice, DraftMeta } from './draft'
import { chosen, wholeQty } from './draft'

type Action = NonNullable<DraftMeta['action']>
interface Rpc { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> }

export function draftActionMessage(raw: string): string {
  if (/stale/i.test(raw)) return 'This draft changed since it was shown, so I have not added it. Ask George again.'
  if (/expired|declined|applied|failed/i.test(raw)) return 'This draft is no longer waiting for you. Ask George again.'
  if (/not yours/i.test(raw)) return 'That store is not yours, so I have not added it.'
  return 'Could not confirm the draft. Try again.'
}

/** The proposal as the person now sees it: the ticked lines and their whole quantities, nothing else (no costs). */
export const shownPayload = (vendor: string, rows: Choice[]) => ({ vendor_no: vendor, lines: chosen(rows).map((c) => ({ item_code: c.line.item_code, qty: wholeQty(c.qty) })) })

/** Confirms exactly what was shown (with the person's edits). ok means the screen may now add the lines to the order. */
export async function confirmDraft(sb: Rpc | null, meta: DraftMeta, rows: Choice[]): Promise<{ ok: true } | { ok: false; message: string }> {
  const action: Action | undefined = meta.action
  if (!action) return { ok: true } // no recorded proposal: the card's own confirmation is all there is
  if (!sb) return { ok: false, message: 'Drafts are not available here.' }
  const now = shownPayload(meta.vendor_no, rows)
  try {
    const { data, error } = await sb.rpc('ai_action_confirm', { p_id: action.id, p_hash: action.hash, p_version: action.version, p_edit: now })
    if (error) return { ok: false, message: draftActionMessage(error.message) }
    const row = (Array.isArray(data) ? data[0] : data) as { state?: string } | null
    // 'confirmed' is a first confirmation or a retry of one whose lines were never reported as added: the screen may add them. 'applied' means they WERE added already: never twice.
    if (row?.state === 'applied') return { ok: false, message: 'This draft was already added to your order.' }
    return row?.state === 'confirmed' ? { ok: true } : { ok: false, message: draftActionMessage(String(row?.state ?? '')) }
  } catch { return { ok: false, message: 'Could not confirm the draft. Try again.' } }
}

/** After the lines were added (or could not be): tell the record, so it never says "added" for something that was not. */
export async function reportDraft(sb: Rpc | null, meta: DraftMeta, ok: boolean, detail: Record<string, unknown>): Promise<void> {
  if (!meta.action || !sb) return
  try { await sb.rpc('ai_action_receipt', { p_id: meta.action.id, p_ok: ok, p_detail: detail }) } catch { /* the order is already as it is; the record can be reconciled from the order */ }
}
export async function declineDraft(sb: Rpc | null, meta: DraftMeta): Promise<void> {
  if (!meta.action || !sb) return
  try { await sb.rpc('ai_action_decline', { p_id: meta.action.id }) } catch { /* nothing was added either way */ }
}
