import { describe, expect, it } from 'vitest'
import { metricOnly } from './metrics'
import { expandShorthand } from './lingo'

describe('metricOnly: a measure on its own, and nothing else', () => {
  it.each([['on hand?', 'on_hand'], ['o/h?', 'on_hand'], ['stock', 'on_hand'], ['how many left', 'on_hand'], ['any on po', 'on_order'], ['anything incoming', 'on_order'], ['what is on order', 'on_order'], ['cover?', 'cover'], ['weeks of cover', 'cover'], ['and the sales?', 'sales'], ['how much did they sell', 'sales']])('%s -> %s', (q, id) => {
    expect(metricOnly(expandShorthand(q))?.id).toBe(id)
  })
  it.each(['stock of ELF001', 'sales last 12 weeks', 'show me stock under 5', 'how much stock do we have on hand of X1', 'on hand for the XELF ones', 'remind me about stock', 'what is the weather', ''])('%s is not a measure-only follow-up', (q) => {
    expect(metricOnly(expandShorthand(q))).toBeNull()
  })
})
