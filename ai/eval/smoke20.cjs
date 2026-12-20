// Picks the 20-question live-model smoke set FROM the existing blind dataset (nothing is newly authored, no expectation is changed): 5 simple analytical, 5 complex investigations, 5 multi-turn
// turns (whole conversations, so the turns keep their context), 3 ambiguous, 2 action workflows. The rule is fixed and deterministic (first matches in id order), so every model gets the same set.
//   node ai/eval/smoke20.cjs            writes ai/eval/smoke20.ids.json
const fs = require('node:fs')
const q = JSON.parse(fs.readFileSync('AI_AUDIT/BLIND_EVALUATION_DATASET.json', 'utf8')).questions
const single = q.filter((x) => !x.conversation_id)
const take = (list, n) => list.slice(0, n)
const simple = take(single.filter((x) => ['sales_store', 'sales_items'].includes(x.category) && x.expected.behaviour === 'answer'), 5)
const complex = take(single.filter((x) => ['sales_compare', 'management', 'promo', 'forecast', 'cover', 'zero_sales'].includes(x.category) && x.expected.behaviour === 'answer'), 5)
const byConv = new Map(); for (const x of q) if (x.conversation_id) byConv.set(x.conversation_id, [...(byConv.get(x.conversation_id) ?? []), x])
const convs = [...byConv.entries()].filter(([, t]) => t.every((x) => x.expected.behaviour === 'answer' || x.expected.behaviour === 'clarify'))
const wholly = convs.filter(([, t]) => t.every((x) => x.expected.behaviour === 'answer'))
const three = wholly.find(([, t]) => t.length === 3), two = wholly.find(([, t]) => t.length === 2)
const picked = [three, two].filter(Boolean); const turns = picked.reduce((n, [, t]) => n + t.length, 0) // one 3-turn and one 2-turn conversation: 5 turns
const ambiguous = take(single.filter((x) => x.expected.behaviour === 'clarify'), 3)
const actions = take(single.filter((x) => x.expected.behaviour === 'action'), 2)
const out = {
  rule: 'first matches in id order from AI_AUDIT/BLIND_EVALUATION_DATASET.json; whole conversations for the multi-turn part; expectations are the dataset\'s own, unchanged',
  counts: { simple: simple.length, complex: complex.length, multi_turn_turns: turns, ambiguous: ambiguous.length, actions: actions.length },
  only: [...simple, ...complex, ...ambiguous, ...actions].map((x) => x.id).concat(picked.map(([id]) => id)),
  ids: { simple: simple.map((x) => x.id), complex: complex.map((x) => x.id), multi_turn: picked.map(([id, t]) => ({ conversation: id, turns: t.map((x) => x.id) })), ambiguous: ambiguous.map((x) => x.id), actions: actions.map((x) => x.id) },
}
fs.writeFileSync('ai/eval/smoke20.ids.json', JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out.counts), out.only.join(','))
