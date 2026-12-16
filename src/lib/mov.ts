// Minimum order value (MOV): the least a supplier accepts on one order, in dollars excluding GST.
// From "AU Supplier Terms And Conditions 2026". The table is keyed by the LS vendor number; the HSW supplier code is in the comment.
// Under the MOV the app warns and still lets the person go ahead (the same as MOQ), and holds the suggestion back from the bell.
// The order's vendor number decides the MOV, not the item code: JOS20099 is Joseph Joseph but comes from My Home Storage, so MYHO001's MOV applies.
// Not matched to an LS vendor number yet, so not here: EVO Lifestyle Products (CRS, the Scrub Daddy range) $350.
// Key Sun Laboratories takes over SpaceVac items from McGloins-Supertex (MCGL001) in February 2027, at a $200 MOV: add its vendor number then.
/** LS vendor number → MOV in dollars ex GST, and what happens if it is not met (a fee or a levy), when the supplier says so. */
export const MOV: Record<string, { mov: number; note?: string }> = {
  '3P001': { mov: 300 }, // EVR 3P Pty Ltd
  AROY001: { mov: 200 }, // ARC A. Royale & Co
  ANAS001: { mov: 750 }, // ANA Anasazi Trading
  BETT002: { mov: 250 }, // BET Better Living Products
  BUDE001: { mov: 324 }, // BUD Buderim Bucket Company
  DKSH001: { mov: 750 }, // ZLS DKSH Australia
  DONA002: { mov: 400 }, // DNE Donaldson Enterprises
  EHIA001: { mov: 275 }, // FIS EHI Australia
  EVOL001: { mov: 300 }, // EVO Evolve Lifewares (Everloc), the EvoVac range
  EZIF001: { mov: 400 }, // EFP Ezi Floor Products
  FACK001: { mov: 250 }, // CPS Fackelmann Housewares
  FRID002: { mov: 350 }, // FTG Fridge-To-Go Australasia
  GOUR001: { mov: 500 }, // DRF Gourmet Brands Two
  ISAL001: { mov: 500, note: '2.75% fuel levy applies' }, // ISA Isalbi
  JOSE001: { mov: 500 }, // JOS Joseph Joseph Australia
  JTYI001: { mov: 500 }, // JTY JTY Imports / Exports
  KEND001: { mov: 300 }, // KEN Kendler Corporation
  KEST001: { mov: 300 }, // KES Keston Australia
  LITT001: { mov: 550 }, // LSC Little Storage Co
  LTWI001: { mov: 700, note: '$50 charge if under' }, // LTW LT Williams
  MARK001: { mov: 300 }, // MMA Marketmakers Accessories
  VERG001: { mov: 500 }, // MMA (Stackers) The Verge Collective trading as Stackers Australia
  MCGL001: { mov: 250 }, // TRA McGloins-Supertex
  MYHO001: { mov: 2000 }, // My Home Storage
  PHIL001: { mov: 150 }, // SHL Phillips and House (Shelta)
  SHEL001: { mov: 400 }, // BRB Sheldon & Hammond
  SMCI001: { mov: 400 }, // STE Seymours (SMC International, Seymours Marketing Company): Sterilite (STE…) and Elfa (E and 6 or 7 digits)
  TANS001: { mov: 750, note: '$24.95 shipping fee if under' }, // TAN Tansel
  THER001: { mov: 300 }, // THR Thermos
  THUR001: { mov: 400 }, // THU Thurlby Herb Farm
  TOOL001: { mov: 250 }, // TOL Tooletries
}

export interface MovCheck { mov: number; short: number; met: boolean; note?: string }

/** The MOV for a vendor number, or null when the vendor has none on the list. */
export function movFor(vendorNo: string | null | undefined): { mov: number; note?: string } | null {
  const no = (vendorNo ?? '').trim().toUpperCase()
  return Object.hasOwn(MOV, no) ? MOV[no] : null
}

/** Whether an order of this cost (ex GST) reaches the vendor's MOV. Null when the vendor has no MOV. Worked in cents. */
export function movCheck(vendorNo: string | null | undefined, cost: number): MovCheck | null {
  const m = movFor(vendorNo)
  if (!m) return null
  const short = Math.max(0, Math.round(m.mov * 100) - Math.round(cost * 100)) / 100
  return { mov: m.mov, short, met: short === 0, note: m.note }
}
