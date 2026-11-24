// Policy: may this person use this agent and tool? Decided in code, never by the model. Also the breakpoints and data freshness rules.
import type { AgentRow, Session, ToolResult } from './types.ts'

export function canUseAgent(a: AgentRow, s: Session): boolean {
  return a.status === 'active' && a.allowed_roles.some((r) => s.roles.includes(r) || (r === 'admin' && s.admin))
}
export function canUseTool(a: AgentRow, tool: string): boolean {
  return a.allowed_tools.includes(tool)
}

// ---------- freshness ----------
/** Refuse rather than guess when the data is older than the tool allows. */
export function isFresh(r: ToolResult, maxAgeMs: number, now = Date.now()): boolean {
  if (!r.as_of) return false
  const t = Date.parse(r.as_of)
  return Number.isFinite(t) && now - t <= maxAgeMs
}
export const MAX_AGE_MS: Record<string, number> = { stock: 14 * 3600_000, sales: 10 * 24 * 3600_000, orders: 8 * 3600_000, default: 24 * 3600_000 }

// ---------- breakpoints ----------
export interface BreakpointInput {
  isWrite: boolean
  storesSpanned: number
  rowCount: number
  rowThreshold: number
  outputFlagged: boolean
  stepThrough: boolean // development only
}
/** A named pause point where a human or inspector decides. Returns why, or null to carry on. */
export function breakpoint(b: BreakpointInput): string | null {
  if (b.isWrite) return 'write tool: needs a person to approve'
  if (b.storesSpanned > 1) return 'query spans more than one store'
  if (b.rowCount > b.rowThreshold) return `result is over ${b.rowThreshold} rows`
  if (b.outputFlagged) return 'output guard flagged this answer for review'
  if (b.stepThrough) return 'step-through mode'
  return null
}

// ---------- cost caps ----------
export interface Usage { request: number; userDay: number; storeMonth: number; globalMonth: number } // tokens
export interface Caps { request: number; userDay: number; storeMonth: number; globalMonth: number }
export function checkCaps(u: Usage, c: Caps): { ok: boolean; reason?: string; alert: boolean } {
  const alert = u.globalMonth >= c.globalMonth * 0.8
  if (u.request > c.request) return { ok: false, reason: 'This question is too large. Ask something narrower.', alert }
  if (u.userDay >= c.userDay) return { ok: false, reason: 'You have reached today\'s limit for the assistant.', alert }
  if (u.storeMonth >= c.storeMonth) return { ok: false, reason: 'Your store has reached its monthly limit for the assistant.', alert }
  if (u.globalMonth >= c.globalMonth) return { ok: false, reason: 'The assistant is paused for the month.', alert }
  return { ok: true, alert }
}

/** Per-user request rate: a sliding window. */
export class RateLimiter {
  private hits = new Map<string, number[]>()
  constructor(private max = 20, private windowMs = 60_000, private now: () => number = Date.now) {}
  allow(key: string): boolean {
    const t = this.now()
    const list = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs)
    if (list.length >= this.max) { this.hits.set(key, list); return false }
    list.push(t)
    this.hits.set(key, list)
    return true
  }
}

export const costUsd = (tokensIn: number, tokensOut: number, inPerM: number, outPerM: number) =>
  (tokensIn * inPerM + tokensOut * outPerM) / 1_000_000
