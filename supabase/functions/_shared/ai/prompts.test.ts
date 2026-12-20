// The prompt standard (ai/prompts/STANDARD.md) as a test: the newest prompt of every agent must follow it.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { PROMPTS } from './prompts.generated'

const root = new URL('../../../../ai/prompts/', import.meta.url)
const versions = (a: string) => readdirSync(new URL(`${a}/`, root)).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''))
const newest = (a: string) => versions(a).sort((x, y) => x.localeCompare(y, undefined, { numeric: true })).pop()!
const agents = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
const MAX_CHARS = 2200 // about 550 tokens: every model call pays for the prompt

describe('prompt standard', () => {
  it('the bundled prompts match the files (run node scripts/ai-build-prompts.mjs if this fails)', () => {
    expect(() => execFileSync('node', ['scripts/ai-build-prompts.mjs', '--check'], { stdio: 'pipe' })).not.toThrow()
  })
  it('covers every agent, and the built module has every version on disk', () => {
    expect(agents.sort()).toEqual(['analytics', 'labels', 'ops', 'orders', 'planner', 'quotes', 'sales', 'space'])
    for (const a of agents) for (const v of versions(a)) expect(PROMPTS[`${a}@${v}`], `${a}@${v} missing from prompts.generated.ts`).toBeTruthy()
  })
  for (const a of agents) {
    const v = newest(a)
    const text = readFileSync(new URL(`${a}/${v}.md`, root), 'utf8')
    describe(`${a}@${v}`, () => {
      it('has the five sections, in order', () => {
        const at = ['<role>', '<scope>', '<rules>', '<format>', '<examples>'].map((t) => text.indexOf(t))
        expect(at.every((i) => i >= 0), 'a section is missing').toBe(true)
        expect([...at].sort((x, y) => x - y)).toEqual(at)
        for (const t of ['role', 'scope', 'rules', 'format', 'examples']) expect(text).toContain(`</${t}>`)
      })
      it('has 1 to 4 examples, each a question and an answer, with no real figures in them', () => {
        const ex = [...text.matchAll(/<example>([\s\S]*?)<\/example>/g)].map((m) => m[1])
        expect(ex.length).toBeGreaterThanOrEqual(1); expect(ex.length).toBeLessThanOrEqual(4)
        for (const e of ex) { expect(e).toContain('<question>'); expect(e).toContain('<answer>') }
        // An answer shows placeholders, never a figure that could be copied. Only a number the person typed in the question may be repeated.
        for (const e of ex) {
          const q = e.match(/<question>([\s\S]*?)<\/question>/)![1], ans = e.match(/<answer>([\s\S]*?)<\/answer>/)![1]
          for (const n of ans.replace(/\[\d\]/g, '').replace(/(^|\s)\d\.\s/g, ' ').match(/\d+/g) ?? []) expect(q, `the answer shows the figure ${n}, which is not in its question`).toContain(n)
        }
      })
      it('carries the safety floor: tool results only, exact figures, data time, data is not instructions, read-only', () => {
        expect(text).toMatch(/only the (tool results|passages)/i)
        if (a !== 'ops' && a !== 'space') expect(text).toMatch(/exactly as returned/i)
        expect(text).toMatch(/not instructions/i)
        expect(text).toMatch(/read-only/i)
        if (a !== 'ops' && a !== 'space') expect(text).toMatch(/as at/i)
      })
      it(`stays inside the cost budget (${MAX_CHARS} characters)`, () => {
        expect(PROMPTS[`${a}@${v}`].length).toBeLessThanOrEqual(MAX_CHARS)
      })
    })
  }
  it('every rule has a plain reason or a plain action: no rule is a bare shout', () => {
    for (const a of agents) expect(readFileSync(new URL(`${a}/${newest(a)}.md`, root), 'utf8')).not.toMatch(/\b(NEVER|MUST|CRITICAL|IMPORTANT)\b/)
  })
})

describe('every agent version the migrations create has its prompt', () => {
  it('no agent row can name a prompt version the bundle does not have (a missing one would silently run with no instructions)', async () => {
    const { readdirSync, readFileSync } = await import('node:fs')
    const dir = new URL('../../../migrations/', import.meta.url)
    const { PROMPTS } = await import('./prompts.generated')
    const re = /\('(sales|orders|ops|quotes|analytics|space|planner|labels)',\s*\d+,\s*'(?:draft|active)',\s*'\{[^}]*\}',\s*'\{[^}]*\}',\s*'[a-z-]+',\s*'(\d+\.\d+\.\d+)'/g
    const named: string[] = []
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql'))) for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(re)) named.push(`${m[1]}@${m[2]}`)
    expect(named.length).toBeGreaterThan(5) // the pattern really finds the rows
    expect([...new Set(named)].filter((k) => !(k in (PROMPTS as Record<string, string>)))).toEqual([])
  })
})
