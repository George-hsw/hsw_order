import { describe, expect, it } from 'vitest'
import { screenContext, setScreenContext } from './screen'

describe('what is chosen on the screen', () => {
  it('is kept as it changes and forgotten when cleared', () => {
    setScreenContext({ storeId: 's1', vendor: 'V1' })
    const held = screenContext()
    setScreenContext({ storeId: 's1', vendor: 'V1' })
    expect(screenContext()).toBe(held) // the same choice is not announced again
    setScreenContext({ storeId: 's2' })
    expect(screenContext()).toEqual({ storeId: 's2' })
    setScreenContext({})
    expect(screenContext()).toEqual({})
  })
})
