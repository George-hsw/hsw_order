import { describe, expect, it } from 'vitest'
import settings from '../../../src/data/settings.json'
import {
  DEFAULT_VALID_DAYS, MAX_SEGMENTS, auMobile, checkEdited, dayText, dollars, firstName, noTemplatesReason, plain, readSendReply, secondDate, segments,
  showMobile, smsBody, templatesFor, type SmsDoc, type SmsStore, type SmsTemplate,
} from './sms'

const STORE: SmsStore = { name: 'Moorabbin', phone: '03 9555 1234', address: 'Shop 4, 1 South Road', suburb: 'Moorabbin VIC 3189' }
const TODAY = '2026-12-09'
const CREATED = '2026-12-08T03:00:00Z'
const quote = (over: Partial<SmsDoc> = {}): SmsDoc => ({
  doc_type: 'Quote', doc_number: 'Q-MOR-1001', customer_name: 'Mrs SARAH JONES', total_cents: 123450, paid_cents: 0, status: 'open',
  fulfilment: null, payload: { date: '2026-12-08', validUntil: '2027-01-16', customer: { phone: '0412 345 678' } }, ...over,
})
const order = (fulfilment: string, over: Partial<SmsDoc> = {}): SmsDoc =>
  quote({ doc_type: 'Customer Order', doc_number: 'CO-MOR-1002', fulfilment, paid_cents: 20000, ...over })

describe('mobile numbers', () => {
  it('takes the ways people write an Australian mobile and gives E.164', () => {
    for (const n of ['0412 345 678', '0412-345-678', '(0412) 345 678', '+61 412 345 678', '61412345678', '0061412345678', '412345678'])
      expect(auMobile(n)).toBe('+61412345678')
    expect(showMobile('+61412345678')).toBe('0412 345 678')
  })
  it('refuses landlines, short numbers and other countries', () => {
    for (const n of ['03 9555 1234', '0412 345 67', '+64 21 123 4567', '', 'call me']) expect(auMobile(n)).toBeNull()
  })
})

describe('characters and parts', () => {
  it('swaps curly quotes, dashes and accents so the message stays in the 160-character alphabet', () => {
    expect(plain('O’Brien – “Zoë”…  ok')).toBe('O\'Brien - "Zoe"... ok') // ë is not in the alphabet; é is, so it stays
    expect(plain('Renée')).toBe('Renée')
    expect(segments(plain('Hi Siobhán Zoë')).unicode).toBe(false)
  })
  it('counts parts the way the networks do', () => {
    expect(segments('a'.repeat(160))).toEqual({ parts: 1, chars: 160, unicode: false })
    expect(segments('a'.repeat(161)).parts).toBe(2)
    expect(segments('a'.repeat(306)).parts).toBe(2)
    expect(segments('a'.repeat(307)).parts).toBe(3)
    expect(segments('€'.repeat(80)).chars).toBe(160)
    expect(segments('你好'.repeat(35))).toEqual({ parts: 1, chars: 70, unicode: true })
    expect(segments('你好'.repeat(36)).parts).toBe(2)
  })
})

describe('values in a message', () => {
  it('uses a friendly first name', () => {
    expect(firstName('Mrs SARAH JONES')).toBe('Sarah')
    expect(firstName('Jones, Sarah')).toBe('Sarah')
    expect(firstName('McKenzie Ltd')).toBe('McKenzie')
    expect(firstName('  ')).toBe('there')
  })
  it('writes money and dates as Australians read them', () => {
    expect(dollars(123450)).toBe('$1,234.50')
    expect(dollars(5)).toBe('$0.05')
    expect(dayText('2027-01-16')).toBe('16 Jan 2027')
  })
  it('finds the valid-until date the PDF shows, with the same default as the app settings', () => {
    expect(DEFAULT_VALID_DAYS).toBe(settings.validDays)
    expect(secondDate({ date: '2026-12-08', validUntil: '2027-01-16' }, CREATED)).toBe('2027-01-16')
    expect(secondDate({ date: '2026-12-08', validUntil: '' }, CREATED)).toBe('2027-01-07')
    expect(secondDate(null, CREATED)).toBe('2027-01-07')
  })
})

describe('which messages a document can have', () => {
  it('offers quote messages only while the quote is valid', () => {
    expect(templatesFor(quote(), CREATED, TODAY)).toEqual(['quote_sent', 'quote_reminder'])
    const old = quote({ payload: { date: '2026-10-01', validUntil: '2026-11-01' } })
    expect(templatesFor(old, CREATED, TODAY)).toEqual([])
    expect(noTemplatesReason(old, CREATED)).toBe('This quote expired on 1 Nov 2026.')
    expect(templatesFor(quote({ payload: { validUntil: TODAY } }), CREATED, TODAY)).toHaveLength(2) // valid through the last day
  })
  it('follows the customer order steps', () => {
    expect(templatesFor(order('to_order'), CREATED, TODAY)).toEqual(['order_placed'])
    expect(templatesFor(order('ordered'), CREATED, TODAY)).toEqual(['order_ordered', 'order_placed'])
    expect(templatesFor(order('arrived'), CREATED, TODAY)).toEqual(['order_ready', 'order_reminder'])
    expect(templatesFor(order('collected'), CREATED, TODAY)).toEqual([])
  })
  it('offers nothing for invoices, measurements or void documents', () => {
    expect(templatesFor(quote({ doc_type: 'Tax Invoice' }), CREATED, TODAY)).toEqual([])
    expect(templatesFor(quote({ doc_type: 'Measurements' }), CREATED, TODAY)).toEqual([])
    expect(templatesFor(quote({ status: 'void' }), CREATED, TODAY)).toEqual([])
  })
})

describe('the messages', () => {
  const body = (t: SmsTemplate, d: SmsDoc, s = STORE) => smsBody(t, d, s, CREATED, TODAY)
  it('reads right for each step', () => {
    expect(body('quote_sent', quote())).toBe(
      'Hi Sarah, thanks for visiting Howards Storage World Moorabbin. Your quote Q-MOR-1001 for $1,234.50 is valid until 16 Jan 2027. Questions? Call 03 9555 1234')
    expect(body('quote_reminder', quote())).toBe(
      'Hi Sarah, a reminder from Howards Storage World Moorabbin: your quote Q-MOR-1001 for $1,234.50 is valid until 16 Jan 2027. Questions? Call 03 9555 1234')
    expect(body('order_placed', order('to_order'))).toBe(
      'Hi Sarah, thanks for your order CO-MOR-1002 with Howards Storage World Moorabbin. Deposit received: $200.00. We expect it by 16 Jan 2027 and will text you when it is ready to collect. Questions? Call 03 9555 1234')
    expect(body('order_ordered', order('ordered'))).toBe(
      'Hi Sarah, your order CO-MOR-1002 with Howards Storage World Moorabbin has been ordered from our supplier. We will text you when it arrives in store. Questions? Call 03 9555 1234')
    expect(body('order_ready', order('arrived'))).toBe(
      'Hi Sarah, your order CO-MOR-1002 is ready to collect from Howards Storage World Moorabbin, Shop 4, 1 South Road Moorabbin VIC 3189. Balance to pay: $1,034.50. Questions? Call 03 9555 1234')
    expect(body('order_reminder', order('arrived', { paid_cents: 123450 }))).toBe(
      'Hi Sarah, a reminder that your order CO-MOR-1002 is waiting for you at Howards Storage World Moorabbin, Shop 4, 1 South Road Moorabbin VIC 3189. Questions? Call 03 9555 1234')
  })
  it('leaves out what the store or document does not have', () => {
    const bare = { name: 'Moorabbin', phone: '', address: '', suburb: '' }
    expect(body('order_ready', order('arrived', { paid_cents: 123450 }), bare)).toBe('Hi Sarah, your order CO-MOR-1002 is ready to collect from Howards Storage World Moorabbin.')
    expect(body('order_placed', order('to_order', { paid_cents: 0, payload: { validUntil: '2026-12-01' } }), bare)).toBe(
      'Hi Sarah, thanks for your order CO-MOR-1002 with Howards Storage World Moorabbin. We will text you when it is ready to collect.')
  })
  it('keeps quotes to one part and every message within the limit, even for a long store', () => {
    expect(segments(body('quote_sent', quote())).parts).toBe(1)
    expect(segments(body('quote_reminder', quote())).parts).toBe(1)
    const long = { name: 'Broadway On The Mall', phone: '(07) 3555 1234', address: 'Shop 1234, Level 2, Westfield Shopping Centre, 123 Long Street', suburb: 'Southport QLD 4215' }
    const all: SmsTemplate[] = ['quote_sent', 'quote_reminder', 'order_placed', 'order_ordered', 'order_ready', 'order_reminder']
    for (const t of all) expect(segments(body(t, t.startsWith('quote') ? quote() : order('arrived'), long)).parts).toBeLessThanOrEqual(MAX_SEGMENTS)
  })
  it('stays in plain characters with a curly-quoted name', () => {
    expect(segments(body('quote_sent', quote({ customer_name: 'Siobhán O’Neill' }))).unicode).toBe(false)
  })
})

describe('an edited message', () => {
  it('goes out plain, as long as it still says who it is from', () => {
    expect(checkEdited('  Hi Sarah – your order is in at Howards Storage World Moorabbin. See you soon! ')).toEqual({
      ok: true, body: 'Hi Sarah - your order is in at Howards Storage World Moorabbin. See you soon!' })
    expect(checkEdited('hi from howards storage world')).toMatchObject({ ok: true })
  })
  it('is refused when empty, anonymous or too long', () => {
    expect(checkEdited('   ')).toEqual({ ok: false, error: 'The message is empty.' })
    expect(checkEdited('Hi Sarah, your order is ready.')).toMatchObject({ ok: false, error: expect.stringContaining('Howards Storage World') })
    expect(checkEdited('Howards Storage World ' + 'a'.repeat(450))).toMatchObject({ ok: false, error: expect.stringContaining('too long') })
  })
})

describe('ClickSend reply', () => {
  const reply = (status: string) => ({ http_code: 200, response_code: 'SUCCESS', data: { messages: [{ status, message_id: 'ABC-123', message_price: '0.0770' }] } })
  it('is sent only when the message itself succeeded', () => {
    expect(readSendReply(200, reply('SUCCESS'))).toEqual({ ok: true, messageId: 'ABC-123', price: '0.0770' })
    const bad = readSendReply(200, reply('INVALID_RECIPIENT'))
    expect(bad).toMatchObject({ ok: false, code: 'INVALID_RECIPIENT' })
  })
  it('explains account problems in plain words', () => {
    expect(readSendReply(401, { response_code: 'INVALID_CREDENTIALS' })).toMatchObject({ ok: false, error: expect.stringContaining('ClickSend login') })
    expect(readSendReply(400, { response_code: 'INSUFFICIENT_CREDIT' })).toMatchObject({ ok: false, error: expect.stringContaining('credit') })
    expect(readSendReply(500, null)).toMatchObject({ ok: false, code: 'HTTP_500' })
  })
})
