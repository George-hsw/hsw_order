// Fresh data needs no label. George only mentions how old the data is when it is older than a normal week of reporting, so the person is not
// shown a timestamp on every answer.
export const STALE_DAYS = 8

/** "Based on data from 14 Nov" when the data is older than STALE_DAYS, otherwise nothing. `iso` is when the data is as at. */
export function staleNote(iso: string | null | undefined, now: Date = new Date()): string | undefined {
  if (!iso) return undefined
  const d = new Date(iso)
  if (Number.isNaN(d.getTime()) || now.getTime() - d.getTime() < STALE_DAYS * 864e5) return undefined
  return `Based on data from ${d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', timeZone: 'Australia/Melbourne' })}`
}
