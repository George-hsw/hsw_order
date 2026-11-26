import { afterEach, describe, expect, it } from 'vitest'
import { GEORGE_ASK, askGeorge } from './ask'

describe('handing George a question from another screen', () => {
  afterEach(() => { Reflect.deleteProperty(globalThis, 'window') })
  it('delivers the text to whoever listens, and does nothing harmful when nobody does', () => {
    const bus = new EventTarget()
    Object.defineProperty(globalThis, 'window', { value: bus, configurable: true })
    askGeorge('nobody is listening') // no throw
    const got: string[] = []
    bus.addEventListener(GEORGE_ASK, (e) => got.push((e as CustomEvent<{ text: string }>).detail.text))
    askGeorge('What is the outlook for item ABC123?')
    expect(got).toEqual(['What is the outlook for item ABC123?'])
  })
})
