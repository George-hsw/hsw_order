/** A card or panel that could not be read: says what is missing and offers another go, so a failed load never looks like an empty one. */
export default function LoadError({ what, hint, retry }: { what: string; hint?: string; retry: () => void }) {
  return (
    <div className="state error compact" role="alert">
      <p>Could not load {what}</p>
      {hint && <p className="muted">{hint}</p>}
      <div className="actions"><button type="button" className="btn" onClick={retry}>Try again</button></div>
    </div>
  )
}
