import { describe, expect, it } from 'vitest'
import { agentWord, byDay, dayLabel, guardWord, latestRuns, metricText, notAnswered, percentile, readNewest, subjectWord } from './aiDash'
import type { EvalRun } from './aiDash'

describe('percentile', () => {
  it('uses the nearest rank: 10 values, the 95th is the largest and the median is the 5th', () => {
    const xs = [900, 100, 300, 200, 500, 400, 700, 600, 800, 1000]
    expect(percentile(xs, 0.5)).toBe(500); expect(percentile(xs, 0.95)).toBe(1000); expect(percentile(xs, 0)).toBe(100)
  })
  it('has nothing to say about nothing', () => { expect(percentile([], 0.5)).toBeNull() })
})

describe('byDay', () => {
  const t = (iso: string, ms: number | null, outcome = 'ok') => ({ at: iso, latency_ms: ms, outcome })
  it('groups by Melbourne day, oldest first, with speed, errors and held-back answers counted', () => {
    const rows = [
      t('2026-11-24T20:30:00Z', 100), // 25 Nov 07:30 in Melbourne
      t('2026-11-25T01:00:00Z', 300, 'error'),
      t('2026-11-25T02:00:00Z', 200, 'blocked'),
      t('2026-11-23T05:00:00Z', 400), // 23 Nov
    ]
    expect(byDay(rows)).toEqual([
      { day: '2026-11-23', questions: 1, p50: 400, p95: 400, errors: 0, heldBack: 0 },
      { day: '2026-11-25', questions: 3, p50: 200, p95: 300, errors: 1, heldBack: 1 },
    ])
  })
  it('skips rows with a bad date and ignores missing latencies in the speed', () => {
    expect(byDay([t('nope', 5), t('2026-11-25T01:00:00Z', null)])).toEqual([{ day: '2026-11-25', questions: 1, p50: null, p95: null, errors: 0, heldBack: 0 }])
  })
})

describe('latestRuns', () => {
  const run = (id: number, subject: string, at: string, pass: boolean): EvalRun => ({ id, subject, kind: 'agent', git_sha: '', pass, failures: [], metrics: {}, created_at: at })
  it('keeps the newest run of each subject, so a later pass replaces an earlier fail', () => {
    const out = latestRuns([run(1, 'agent:sales@2', '2026-11-20T00:00:00Z', false), run(3, 'agent:sales@2', '2026-11-25T00:00:00Z', true), run(2, 'agent:quotes@2', '2026-11-22T00:00:00Z', true)])
    expect(out.map((r) => [r.subject, r.pass])).toEqual([['agent:sales@2', true], ['agent:quotes@2', true]])
  })
})

describe('notAnswered', () => {
  it('names every outcome it counts, so the note adds up to the share', () => {
    expect(notAnswered({ ok: 108, blocked: 6, error: 4, degraded: 2 })).toEqual({ count: 12, note: '6 held back, 4 errors, 2 figures only' })
    expect(notAnswered({ denied: 3, error: 1 })).toEqual({ count: 4, note: '3 not allowed, 1 error' })
  })
  it('says none when everything was answered', () => { expect(notAnswered({ ok: 5 })).toEqual({ count: 0, note: 'None' }) })
})

describe('plain names', () => {
  it('writes days as day/month', () => { expect(dayLabel('2026-11-04')).toBe('4/11') })
  it('names assistants', () => { expect(agentWord('sales')).toBe('Sales'); expect(agentWord('sales_quotes')).toBe('Sales quotes'); expect(agentWord('')).toBe('No assistant') })
  it('names what a release check was about', () => {
    expect(subjectWord('agent:sales@3')).toBe('Sales assistant, version 3')
    expect(subjectWord('prompt:ops@1.1.0')).toBe('Ops instructions, version 1.1.0')
    expect(subjectWord('model:nvidia:some/model')).toBe('Model nvidia:some/model')
    expect(subjectWord('something else')).toBe('something else')
  })
  it('names the check that held an answer back', () => { expect(guardWord('output')).toBe('the answer check'); expect(guardWord('new-layer')).toBe('new-layer') })
})

describe('readNewest', () => {
  const source = (n: number) => async (from: number, to: number) => ({ data: Array.from({ length: n }, (_, i) => i).slice(from, to + 1), error: null })
  it('reads page after page until a short one', async () => {
    const out = await readNewest(source(2500), 1000, 5000)
    expect(out.rows.length).toBe(2500); expect(out.truncated).toBe(false)
  })
  it('stops at the limit and says there is more', async () => {
    const out = await readNewest(source(9000), 1000, 5000)
    expect(out.rows.length).toBe(5000); expect(out.truncated).toBe(true)
  })
  it('fails loudly, never with part of the rows', async () => {
    await expect(readNewest(async () => ({ data: null, error: { message: 'no' } }), 1000, 5000)).rejects.toThrow('no')
  })
})

describe('metricText', () => {
  it('writes shares as percentages, times in seconds or milliseconds, and counts as they are', () => {
    expect(metricText(0.953, 'pct')).toBe('95.3%'); expect(metricText(1, 'pct')).toBe('100%')
    expect(metricText(246, 'ms')).toBe('246 ms'); expect(metricText(15000, 'ms')).toBe('15.0 s'); expect(metricText(0, 'count')).toBe('0')
    expect(metricText(undefined, 'pct')).toBe('–'); expect(metricText(NaN, 'ms')).toBe('–')
  })
})
