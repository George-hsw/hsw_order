import { describe, expect, it } from 'vitest'
import { localVoice, pickFormat, speakable, toBase64 } from './voice'

describe('voice in the browser', () => {
  it('records in the first format the browser can make, named as the speech service knows it', () => {
    expect(pickFormat(() => true)).toEqual({ mime: 'audio/webm;codecs=opus', format: 'webm' })
    expect(pickFormat((t) => t === 'audio/mp4')).toEqual({ mime: 'audio/mp4', format: 'm4a' }) // iPhone
    expect(pickFormat(() => false)).toBeNull()
  })
  it('encodes a recording without breaking on a long one', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 251)
    expect(Buffer.from(toBase64(bytes), 'base64')).toEqual(Buffer.from(bytes))
  })
  it('only ever reads aloud with a voice on the device, Australian first', () => {
    const v = (lang: string, localService: boolean, name: string) => ({ lang, localService, name })
    expect(localVoice([v('en-AU', false, 'online'), v('en-US', true, 'us'), v('en-AU', true, 'au')])?.name).toBe('au')
    expect(localVoice([v('en-GB', false, 'online'), v('fr-FR', true, 'fr')])).toBeNull()
  })
  it('does not read source markers or markup', () => { expect(speakable('Sales were up [1]. **Good** news.')).toBe('Sales were up . Good news.') })
})
