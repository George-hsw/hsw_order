import { describe, expect, it } from 'vitest'
import { docKind, joinPdfItems, tidy } from './readDoc'

describe('readDoc', () => {
  it('knows which files it can read', () => {
    expect([docKind('a.docx'), docKind('B.PDF'), docKind('c.md'), docKind('d.txt'), docKind('e.xlsx'), docKind('x', 'text/plain'), docKind('y', 'application/pdf')]).toEqual(['docx', 'pdf', 'text', 'text', null, 'text', 'pdf'])
  })
  it('tidies extracted text', () => { expect(tidy('a  \r\n\r\n\r\n\r\nb\t\n')).toBe('a\n\nb') })
  it('puts a PDF back into lines and paragraphs from where the text sits', () => {
    const t = joinPdfItems([
      { str: 'Opening', y: 700, h: 10, eol: false }, { str: 'the store', y: 700, h: 10, eol: false },
      { str: 'Unlock the door.', y: 686, h: 10, eol: false },
      { str: 'Closing', y: 640, h: 10, eol: false },
    ])
    expect(t).toBe('Opening the store\nUnlock the door.\n\nClosing')
  })
})
