// What George says when asked which labels can be printed: worked out by code, and the same sizes the Labels screen prints.
import { describe, expect, it } from 'vitest'
import { LABELS, buildTools } from './tools'
import { checkOutput } from './guards'
import { forModel } from './minimise'
import { TEMPLATES, perSheet } from '../../../../src/lib/labels'
import type { Session } from './types'

const sess: Session = { userId: 'u1', email: 'a@b.c', roles: ['manager'], storeIds: ['store-a'], storeId: 'store-a', admin: false }

describe('list_label_types', () => {
  it('matches the labels the app prints', () => {
    expect(LABELS).toEqual(TEMPLATES.map((t) => ({ name: t.name, size: `${t.w} x ${t.h} mm`, per_sheet: perSheet(t) })))
  })
  it('lists them in an answer that passes the output check', async () => {
    const t = buildTools({} as never).list_label_types
    const shown = forModel(await t.run({}, sess), t.def)
    const text = t.template!(shown, 'what label types can I print?')
    expect(text).toContain('You can print 4 label types:'); expect(text).toContain('- Shelf strip: 58 x 25 mm, 33 per A4 sheet')
    expect(checkOutput(text, { results: [shown], question: 'what label types', otherStores: [], session: sess, relevance: false }).ok).toBe(true)
  })
})
