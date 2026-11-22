import { describe, expect, it } from 'vitest'
import { addressOf, explainResendError, layout, row, senderOf } from './mail'

describe('senderOf', () => {
  it('puts the store name on the one verified address', () => {
    expect(senderOf('HSW Quotes <quotes@hsw.com.au>', 'Artarmon')).toBe('"Howards Storage World Artarmon" <quotes@hsw.com.au>')
    expect(senderOf('quotes@hsw.com.au', 'Artarmon')).toBe('"Howards Storage World Artarmon" <quotes@hsw.com.au>')
  })
  it('cannot be broken out of by a store name', () => {
    const s = senderOf('a@b.com', 'Bad" <evil@x.com>\r\nBcc: z@z.com')
    expect(s.match(/</g)?.length).toBe(1)
    expect(s).not.toMatch(/[\r\n]/)
  })
  it('reads the address out of either form', () => {
    expect(addressOf('Name <a@b.com>')).toBe('a@b.com')
    expect(addressOf(' a@b.com ')).toBe('a@b.com')
  })
})

describe('explainResendError', () => {
  it('names causes an admin can fix', () => {
    expect(explainResendError(401, 'x')).toMatch(/key/i)
    expect(explainResendError(403, 'The hsw.com.au domain is not verified')).toMatch(/domain is not verified/i)
  })
  it('falls back to a plain message and never repeats the raw reply', () => {
    const m = explainResendError(500, 'internal secret detail')
    expect(m).not.toMatch(/secret/)
    expect(m).toMatch(/could not be sent/i)
  })
})

describe('layout', () => {
  const store = { name: 'Artarmon', phone: '02 1111 2222', email: 'artarmon@hsw.com.au', address: '1 Hall St', suburb: 'Artarmon NSW 2064', legal_name: 'HSW Artarmon Pty Ltd', abn: '12 345 678 901' }
  const html = layout({ preheader: 'Quote 1001 attached', heading: 'Quote 1001', body: '<p>Hi</p>', store })
  it('carries the store, the legal details and a preheader', () => {
    expect(html).toContain('Howards Storage World')
    expect(html).toContain('HSW Artarmon Pty Ltd · ABN 12 345 678 901')
    expect(html).toContain('1 Hall St, Artarmon NSW 2064')
    expect(html).toContain('Quote 1001 attached')
  })
  it('escapes store details', () => {
    const bad = layout({ preheader: 'p', heading: '<script>', body: '', store: { name: 'A & <B>', legal_name: '"x"' } })
    expect(bad).not.toContain('<script>')
    expect(bad).toContain('A &amp; &lt;B&gt;')
  })
  it('falls back to the trading name without a legal name or ABN', () => {
    expect(layout({ preheader: '', heading: 'h', body: '', store: { name: 'Aspley' } })).toContain('Howards Storage World Aspley')
  })
})

describe('row', () => {
  it('makes a label and value row', () => {
    expect(row('Total', '$1.00', true)).toContain('font-weight:bold')
    expect(row('Total', '$1.00')).not.toContain('font-weight')
  })
})
