import { describe, expect, it } from 'vitest'
import { voiceSpeed } from './aiDash'

describe('voice speed', () => {
  it('counts tries and failures, and times only what worked', () => {
    const rows = [...[100, 200, 300, 4000].map((ms) => ({ tool: 'voice', outcome: 'ok', detail: { ms } })), { tool: 'voice', outcome: 'error', detail: { ms: 9 } }, { tool: 'speech', outcome: 'error', detail: null }]
    expect(voiceSpeed(rows)).toMatchObject([{ tool: 'voice', tries: 5, failed: 1, p50: 200, p95: 4000 }, { tool: 'speech', tries: 1, failed: 1, p50: null, p95: null }])
  })
})
