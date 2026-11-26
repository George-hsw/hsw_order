import { BarList, ChartCard, ColumnChart, Legend } from './Charts'
import { compact } from './lib/sales/model'
import { dollars, type ChartSpec } from './lib/ai/chartFor'

/** A chart inside the chat, drawn from the rows an answer was worked from (never from the model's words). Chart and table views, like the rest of the app. */
export default function GeorgeChart({ spec }: { spec: ChartSpec }) {
  return (
    <div className="george-chart">
      <ChartCard title={spec.title} sub={spec.sub} table={spec.table}
        legend={spec.kind === 'columns' && spec.series.length > 1 ? <Legend items={spec.series.map((s) => ({ tone: s.tone, label: s.name }))} /> : undefined}>
        {spec.kind === 'columns'
          ? <ColumnChart cats={spec.cats} series={spec.series} label={spec.label} height={180} fmt={spec.money ? (n) => (n >= 1000 ? `$${compact(n)}` : dollars(n)) : (n) => String(Math.round(n * 10) / 10)} />
          : <BarList rows={spec.rows} />}
      </ChartCard>
    </div>
  )
}
