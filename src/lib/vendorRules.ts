// Which items a store may order, by the item's NAV status code. A supplier with its own list is keyed by the 3-letter HSW supplier code
// a vendor number starts with (the same key as mov.ts), so MYHO001 belongs to MYH.
// The database applies the same rule to Needs ordering, the bell and Alex's draft orders (migration 082): change both together.

export const ORDER_STATUSES = ['ACTIVE', 'NEW', 'TOS']
export const VENDOR_ORDER_STATUSES: Record<string, { supplier: string; statuses: string[] }> = {
  MYH: { supplier: 'My Home Storage', statuses: ['ACTIVE', 'NEW'] },
}

const either = (s: string[]) => `${s.slice(0, -1).join(', ')} or ${s[s.length - 1]}`

/** Why this item cannot be ordered from this vendor, or null when it can. */
export function noOrderReason(vendorNo: string | null | undefined, status: string | null | undefined): string | null {
  const code = (vendorNo ?? '').trim().slice(0, 3).toUpperCase()
  const rule = Object.hasOwn(VENDOR_ORDER_STATUSES, code) ? VENDOR_ORDER_STATUSES[code] : null
  const allowed = rule?.statuses ?? ORDER_STATUSES
  if (allowed.includes((status ?? '').trim().toUpperCase())) return null
  return `${rule ? `${rule.supplier} items` : 'Items'} can be ordered only with status ${either(allowed)}.`
}
