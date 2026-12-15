// Item photos from NAV (the item-image function). Kept apart so the checks can be tested.

/** An item number that is safe to put in a NAV OData key: letters, digits, space, dot, dash, underscore and star. Never a quote. */
export const validImageCode = (code: unknown): code is string => typeof code === 'string' && /^[A-Za-z0-9 ._\-*]{1,30}$/.test(code) && code.trim() === code

/** The picture's address on the image web service, for one item number. */
export const imageUrl = (serviceUrl: string, code: string) => `${serviceUrl.replace(/\/+$/, '')}('${encodeURIComponent(code)}')/Image_Blob`

/** True when the bytes begin as a JPEG or a PNG: NAV sends every blob as plain bytes, so this is how a picture is told from anything else. */
export const isPicture = (bytes: Uint8Array): boolean =>
  (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
  (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
