import { useEffect, useState } from 'react'
import { BarList, ChartCard, ColumnChart, Legend } from './Charts'
import { compact } from './lib/sales/model'
import { dollars, type ChartSpec } from './lib/ai/chartFor'

/** A chart inside the chat, drawn from the rows an answer was worked from (never from the model's words). Chart and table views, like the rest of the app;
 *  weekly figures can also be shown as a line (the switch, or asking George "line chart?"). */
export default function GeorgeChart({ spec }: { spec: ChartSpec }) {
  const asked = spec.kind === 'columns' ? spec.shape ?? 'columns' : 'columns'
  const [shape, setShape] = useState<'columns' | 'line'>(asked)
  useEffect(() => setShape(asked), [asked])
  return (
    <div className="george-chart">
      <ChartCard title={spec.title} sub={spec.sub} table={spec.table}
        legend={spec.kind === 'columns' && spec.series.length > 1 ? <Legend items={spec.series.map((s) => ({ tone: s.tone, label: s.name }))} /> : undefined}
        actions={spec.kind === 'columns' ? (
          <div className="segmented" role="group" aria-label={`${spec.title} shape`}>
            <button type="button" aria-pressed={shape === 'columns'} onClick={() => setShape('columns')}>Columns</button>
            <button type="button" aria-pressed={shape === 'line'} onClick={() => setShape('line')}>Line</button>
          </div>
        ) : undefined}>
        {spec.kind === 'columns'
          ? <ColumnChart cats={spec.cats} series={spec.series} label={spec.label} height={180} shape={shape} fmt={spec.money ? (n) => (n >= 1000 ? `$${compact(n)}` : dollars(n)) : (n) => String(Math.round(n * 10) / 10)} />
          : <BarList rows={spec.rows} />}
      </ChartCard>
    </div>
  )
}
