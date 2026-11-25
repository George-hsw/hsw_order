// The Alex mark: the supplied eight-point star with its thickness, drawn as paths so it stays sharp at any size and takes its colour from the
// text colour (currentColor): a lighter-to-deeper face, a darker edge that gives it depth, and a thin bright rim on the face. Nothing is a new colour,
// every shade is the accent mixed with white or black. The inner radius is 0.437 of the outer one, measured from the artwork.
const POINTS = 8
const OUTER = 50
const INNER = OUTER * 0.437

function star(cx: number, cy: number, scale: number) {
  const pts: string[] = []
  for (let i = 0; i < POINTS * 2; i++) {
    const r = (i % 2 === 0 ? OUTER : INNER) * scale
    const a = (Math.PI * i) / POINTS - Math.PI / 2 // first tip points straight up
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z`
}

const SCALE = 0.93
const FACE = star(48.4, 47.2, SCALE)
// The edge is the same star stepped down and to the right, so the sides show on the lower edges as in the artwork.
const EDGE = [1, 2, 3, 4, 5].map((k) => star(48.4 + k * 0.6, 47.2 + k * 1.1, SCALE))

const mix = (pct: number, to: string) => `color-mix(in oklab, currentColor ${pct}%, ${to})`

export default function AlexStar({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="alex-star-face" x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" style={{ stopColor: mix(80, 'white') }} />
          <stop offset="0.5" style={{ stopColor: 'currentColor' }} />
          <stop offset="1" style={{ stopColor: mix(85, 'black') }} />
        </linearGradient>
      </defs>
      {EDGE.map((d, i) => <path key={i} d={d} style={{ fill: mix(64 + i * 2, 'black') }} />)}
      <path d={FACE} fill="url(#alex-star-face)" />
      <path d={FACE} fill="none" strokeLinejoin="miter" strokeWidth="1" style={{ stroke: mix(55, 'white') }} opacity="0.55" />
    </svg>
  )
}
