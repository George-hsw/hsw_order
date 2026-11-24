// The Alex mark: an eight-point star, drawn as a path so it takes the colour of its text (currentColor) and stays sharp at any size.
// The inner radius is 0.437 of the outer one, measured from the supplied artwork.
const POINTS = 8
const OUTER = 50
const INNER = OUTER * 0.437

const PATH = (() => {
  const pts: string[] = []
  for (let i = 0; i < POINTS * 2; i++) {
    const r = i % 2 === 0 ? OUTER : INNER
    const a = (Math.PI * i) / POINTS - Math.PI / 2 // first tip points straight up
    pts.push(`${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`)
  }
  return `M${pts.join('L')}Z`
})()

export default function AlexStar({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 100 100" aria-hidden="true" focusable="false"><path d={PATH} fill="currentColor" /></svg>
}
