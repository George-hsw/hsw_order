// An ordering rule, and the check made before one is saved. No imports, so the admin screen can use the same code as the edge function.
export interface Rule {
  id: string
  name: string
  /** The store must carry this tag ("beach", "picnic", "school"...). Empty means every store. */
  store_tag: string
  /** The item must carry this theme. Empty means every item. */
  theme: string
  /** Plus or minus percent on the weeks of cover. */
  boost_pct: number
  /** Months 1 to 12 the rule applies in. Empty means all year. */
  months: number[]
  /** Applies only to items that sold in at least this many of the weeks loaded (a "good mover"). 0 means any item. */
  min_sold_weeks: number
  active: boolean
}

export const MAX_BOOST_PCT = 100 // at most double the weeks of cover
export const MIN_BOOST_PCT = -50 // at most halve it

/** Plain-language checks on a rule before it is saved. Returns the problems; an empty list means it is fine. */
export function checkRule(r: Partial<Rule>): string[] {
  const p: string[] = []
  if (!r.name || !r.name.trim()) p.push('Give the rule a name.')
  if (!Number.isFinite(r.boost_pct)) p.push('The change must be a number of percent.')
  else if ((r.boost_pct as number) > MAX_BOOST_PCT || (r.boost_pct as number) < MIN_BOOST_PCT) p.push(`The change must be between ${MIN_BOOST_PCT}% and +${MAX_BOOST_PCT}%.`)
  else if (r.boost_pct === 0) p.push('A change of 0% does nothing.')
  if (r.months?.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) p.push('Months must be 1 to 12.')
  if (!r.store_tag?.trim() && !r.theme?.trim() && !(r.min_sold_weeks && r.min_sold_weeks > 0)) p.push('Say which stores, which items, or how well they sell, otherwise it changes every item in every store.')
  return p
}
