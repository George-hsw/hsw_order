// Earlier chats, on the screen. They live in ai_sessions (one row per chat, only the owner can read or delete it: Row Level Security), and the server
// appends to them. The screen only lists, opens and deletes; it never writes a turn, and it never sends history to the server (the server reads it itself).
import type { Source } from './chat'

export interface ChatSummary { id: string; title: string; updated_at: string }
export interface StoredTurn { q: string; a: string; held?: boolean; photo?: boolean; sources?: Source[]; at?: string }
export interface Shown { id: number; who: 'me' | 'george'; text: string; photo?: string; note?: string; sources?: Source[]; restored: true }

interface Sb {
  from(t: string): {
    select(cols: string): {
      order(col: string, o: { ascending: boolean }): { limit(n: number): PromiseLike<{ data: unknown; error: unknown }> }
      eq(col: string, v: string): { maybeSingle(): PromiseLike<{ data: unknown; error: unknown }> }
    }
    delete(): { eq(col: string, v: string): PromiseLike<{ error: unknown }> }
  }
}

export const MAX_CHATS = 50

export async function listChats(sb: Sb | null): Promise<ChatSummary[]> {
  if (!sb) return []
  try {
    const { data, error } = await sb.from('ai_sessions').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(MAX_CHATS)
    if (error || !Array.isArray(data)) return []
    return (data as ChatSummary[]).filter((c) => typeof c.id === 'string')
  } catch { return [] }
}

/** The turns of one chat, or null when it could not be opened (gone, or not theirs). */
export async function openChat(sb: Sb | null, id: string): Promise<StoredTurn[] | null> {
  if (!sb) return null
  try {
    const { data, error } = await sb.from('ai_sessions').select('turns').eq('id', id).maybeSingle()
    const turns = (data as { turns?: unknown } | null)?.turns
    if (error || !Array.isArray(turns)) return null
    return turns.filter((t): t is StoredTurn => !!t && typeof t === 'object' && typeof (t as StoredTurn).q === 'string' && typeof (t as StoredTurn).a === 'string')
  } catch { return null }
}

/** How long after its last message a chat is picked up again when George is opened afresh (a reload, or the app reopened). */
export const RESUME_MS = 8 * 3600_000

/** The chat to carry on with after a reload: the latest one, if it was used recently. Older ones stay under History. */
export async function latestChat(sb: Sb | null, now = Date.now()): Promise<{ id: string; turns: StoredTurn[] } | null> {
  const newest = (await listChats(sb))[0]
  if (!newest || !(now - Date.parse(newest.updated_at) < RESUME_MS)) return null
  const turns = await openChat(sb, newest.id)
  return turns?.length ? { id: newest.id, turns } : null
}

export async function deleteChat(sb: Sb | null, id: string): Promise<boolean> {
  if (!sb) return false
  try { return !(await sb.from('ai_sessions').delete().eq('id', id)).error } catch { return false }
}

/** Stored turns as screen turns: question, then answer. A held-back answer says so. Nothing here can be rated or acted on again. */
export function toShown(turns: StoredTurn[]): Shown[] {
  const out: Shown[] = []
  turns.forEach((t, i) => {
    out.push({ id: i * 2 + 1, who: 'me', text: t.q, photo: t.photo ? 'Photo attached' : undefined, restored: true })
    out.push({ id: i * 2 + 2, who: 'george', text: t.a, sources: Array.isArray(t.sources) && t.sources.length ? t.sources : undefined, note: t.held ? 'This answer was held back by a check.' : undefined, restored: true })
  })
  return out
}
