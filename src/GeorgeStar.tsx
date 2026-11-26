// The George mark: an eight-point star with soft, rounded points, filled with a top-to-bottom gradient. Drawn as one path so it stays sharp at any
// size, and coloured from the text colour (currentColor): the accent a little lighter at the top and a little deeper at the bottom, as in the
// supplied artwork. Nothing is a new colour. The outline is a smooth curve in polar form: the radius swings from the valleys (57% of the tip radius)
// out to the tips, with a power that narrows the points and keeps their ends round.
const POINTS = 8
const OUTER = 47
const INNER = OUTER * 0.57
const SHARPNESS = 1.5 // higher is narrower points

const PATH = (() => {
  const steps = 288
  const pts: string[] = []
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps - Math.PI / 2 // the first point is straight up
    const wave = (1 + Math.cos(POINTS * (a + Math.PI / 2))) / 2
    const r = INNER + (OUTER - INNER) * Math.pow(wave, SHARPNESS)
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z`
})()

const mix = (pct: number, to: string) => `color-mix(in oklab, currentColor ${pct}%, ${to})`

export default function GeorgeStar({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="george-star-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: mix(88, 'white') }} />
          <stop offset="1" style={{ stopColor: mix(90, 'black') }} />
        </linearGradient>
      </defs>
      <path d={PATH} fill="url(#george-star-fill)" />
    </svg>
  )
}
