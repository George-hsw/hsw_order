import { describe, expect, it } from 'vitest'
import { imageUrl, isPicture, validImageCode } from './itemImage'

describe('validImageCode', () => {
  it('takes item numbers as NAV writes them', () => {
    for (const c of ['AER05811', 'ZYL052', '*ANA33600*', 'AB-12.3_4', 'AB 12']) expect(validImageCode(c)).toBe(true)
  })
  it('refuses anything that could change the NAV address', () => {
    for (const c of ['', ' AER05811', "A'B", 'A/B', 'A)B', 'A?B', 'A%27B', 'X'.repeat(31), 12, null, undefined]) expect(validImageCode(c)).toBe(false)
  })
})

describe('imageUrl', () => {
  it('addresses one item on the service', () => {
    expect(imageUrl("https://nav.example.com:7048/PROD/ODataV4/Company('Co')/hsw_ai_image/", 'AER05811'))
      .toBe("https://nav.example.com:7048/PROD/ODataV4/Company('Co')/hsw_ai_image('AER05811')/Image_Blob")
  })
  it('encodes a space', () => {
    expect(imageUrl('https://nav.example.com/img', 'AB 12')).toBe("https://nav.example.com/img('AB%2012')/Image_Blob")
  })
})

describe('isPicture', () => {
  it('knows a JPEG and a PNG by their first bytes', () => {
    expect(isPicture(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe(true)
    expect(isPicture(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(true)
  })
  it('refuses anything else', () => {
    expect(isPicture(new Uint8Array([]))).toBe(false)
    expect(isPicture(new TextEncoder().encode('<html>Sign in</html>'))).toBe(false)
    expect(isPicture(new TextEncoder().encode('%PDF-1.7 ....'))).toBe(false)
  })
})
