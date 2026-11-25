// Demand outlook: how many units an item is likely to sell over the next 13 weeks at a store, from the weeks of sales already loaded.
// Plain arithmetic, so every figure can be checked by hand; no model writes a number. With only 26 weeks loaded there is no last year to lean on,
// so the outlook is flat (no seasonal lift) and says so. A backtest on the store's own history reports how far off it would have been.
import { MIN_WEEKS, RATE_WEEKS, stockInsight, type StockInsight } from './insights'

export const HORIZON = 13
/** rate13: the average of the last 13 weeks (what the Order screen uses). blend: leans on the last 4 weeks, which follows a change sooner. */
export type Method = 'rate13' | 'blend'
export const METHODS: Method[] = ['rate13', 'blend']
export const METHOD_TEXT: Record<Method, string> = { rate13: 'the average of the last 13 weeks', blend: 'the last 4 weeks, weighted with the last 13' }

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

/** Units a week to expect, from a history of weekly units (oldest first). Returns null when there are too few weeks to say anything. */
export function projectRate(history: number[], method: Method): number | null {
  if (history.length < MIN_WEEKS) return null
  const clean = history.map((q) => Math.max(0, Number(q) || 0))
  const r13 = mean(clean.slice(-RATE_WEEKS))
  return method === 'rate13' ? r13 : 0.6 * mean(clean.slice(-4)) + 0.4 * r13
}

export interface Backtest { method: Method; wape: number | null; bias: number | null; checks: number }

/**
 * How each method would have done on the weeks already known: at every point with at least 8 weeks behind it, predict the next 4 weeks and compare
 * with what sold. wape = total error as a share of units sold (lower is better); bias = over (+) or under (−) forecast as a share of units sold.
 */
export function backtest(histories: number[][], method: Method, ahead = 4): Backtest {
  let err = 0, over = 0, sold = 0, checks = 0
  for (const h of histories) {
    for (let o = 8; o + ahead <= h.length; o++) {
      const rate = projectRate(h.slice(0, o), method)
      if (rate === null) continue
      const actual = h.slice(o, o + ahead).reduce((a, b) => a + Math.max(0, b), 0)
      err += Math.abs(rate * ahead - actual); over += rate * ahead - actual; sold += actual; checks++
    }
  }
  return { method, wape: sold > 0 ? err / sold : null, bias: sold > 0 ? over / sold : null, checks }
}

/** The method that would have been closest on this store's own history; the 13-week average when there is not enough history to tell (or it is a tie). */
export function pickMethod(histories: number[][]): Backtest {
  const results = METHODS.map((m) => backtest(histories, m))
  const usable = results.filter((r) => r.wape !== null)
  if (usable.length < METHODS.length) return results[0]
  return usable.reduce((best, r) => (r.wape! < best.wape! - 1e-9 ? r : best))
}

export interface Outlook extends StockInsight {
  method: Method
  next13: number // units expected over the next 13 weeks
  /** Weeks of stock at the expected rate, as a whole number of weeks (never rounds up), or null when it does not sell. */
  runsOutIn: number | null
}

/** One item at one store: the expected rate, 13-week units, how long stock lasts, and what to order to reach the cover target. Never fills in a quantity. */
export function outlook(history: number[], method: Method, stock: { inventory: number; qty_on_po: number; transfer_in?: number } | undefined, target: number, moq: number, inOrder = 0): Outlook | null {
  const rate = projectRate(history, method)
  if (rate === null) return null
  const s = stockInsight(stock, rate, target, moq, inOrder)
  return { ...s, method, next13: Math.round(rate * HORIZON), runsOutIn: s.cover === null ? null : Math.floor(s.cover) }
}
