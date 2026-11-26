import { describe, expect, it } from 'vitest'
import { buildTools } from './tools'
import { checkTools } from './config'

describe('the real tool registry', () => {
  it('every tool is described the same way to the model and to the code', () => {
    const problems = checkTools(buildTools({} as never, {} as never))
    expect(problems.map((p) => `${p.id}: ${p.field} ${p.reason}`)).toEqual([])
  })
})
