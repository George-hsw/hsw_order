// Spending a purchase budget on promotional buys. Money is whole CENTS throughout (no floating-point dollars): a budget of $1,000.00 is 100000. Pure and tested on its own.
// Lines are taken best saving-per-dollar first; a line that does not fit whole is cut back to the largest whole number of boxes that does; a line that cannot be priced is never
// guessed at: it is named as left out.
export interface BuyLine { item_code: string; qty: number; box: number; unit_cost_cents: number | null; saving_each_cents: number | null }
export interface Chosen { item_code: string; qty: number; cost_cents: number; saving_cents: number; cut_back: boolean }
export interface BudgetPlan { budget_cents: number; spent_cents: number; saving_cents: number; chosen: Chosen[]; left_out: { item_code: string; reason: 'no_cost' | 'no_room' | 'no_saving' }[] }

export const toCents = (dollars: number): number => Math.round(dollars * 100)

export function fitBudget(lines: BuyLine[], budgetCents: number): BudgetPlan {
  const budget = Number.isFinite(budgetCents) && budgetCents > 0 ? Math.floor(budgetCents) : 0
  const left_out: BudgetPlan['left_out'] = []
  const usable: (BuyLine & { unit: number; save: number })[] = []
  for (const l of lines) {
    if (l.unit_cost_cents == null || !Number.isInteger(l.unit_cost_cents) || l.unit_cost_cents <= 0) { left_out.push({ item_code: l.item_code, reason: 'no_cost' }); continue }
    if (l.saving_each_cents == null || l.saving_each_cents <= 0) { left_out.push({ item_code: l.item_code, reason: 'no_saving' }); continue }
    usable.push({ ...l, unit: l.unit_cost_cents, save: l.saving_each_cents })
  }
  usable.sort((a, b) => b.save / b.unit - a.save / a.unit || b.save * b.qty - a.save * a.qty || a.item_code.localeCompare(b.item_code))
  let left = budget; const chosen: Chosen[] = []
  for (const l of usable) {
    const box = Math.max(1, Math.trunc(l.box) || 1)
    let qty = Math.max(0, Math.trunc(l.qty))
    qty -= qty % box
    const affordable = Math.floor(left / (l.unit * box)) * box
    const take = Math.min(qty, affordable)
    if (take <= 0) { left_out.push({ item_code: l.item_code, reason: 'no_room' }); continue }
    chosen.push({ item_code: l.item_code, qty: take, cost_cents: take * l.unit, saving_cents: take * l.save, cut_back: take < qty })
    left -= take * l.unit
  }
  const spent = chosen.reduce((t, c) => t + c.cost_cents, 0)
  return { budget_cents: budget, spent_cents: spent, saving_cents: chosen.reduce((t, c) => t + c.saving_cents, 0), chosen, left_out }
}

// A budget for a plain restock (no promotion, so no saving to rank by): the lines come in the order the caller wants them served (most urgent first), each takes what it needs
// in whole boxes while the money lasts, and a line that does not fit whole is cut back to the largest whole number of boxes that does. A line that cannot be priced is never guessed at.
export interface RestockLine { item_code: string; qty: number; box: number; unit_cost_cents: number | null }
export interface RestockPlan { budget_cents: number; spent_cents: number; chosen: { item_code: string; qty: number; cost_cents: number; cut_back: boolean }[]; left_out: { item_code: string; reason: 'no_cost' | 'no_room' }[] }
export function fitRestock(lines: RestockLine[], budgetCents: number): RestockPlan {
  const budget = Number.isFinite(budgetCents) && budgetCents > 0 ? Math.floor(budgetCents) : 0
  let left = budget; const chosen: RestockPlan['chosen'] = []; const left_out: RestockPlan['left_out'] = []
  for (const l of lines) {
    if (l.unit_cost_cents == null || !Number.isInteger(l.unit_cost_cents) || l.unit_cost_cents <= 0) { left_out.push({ item_code: l.item_code, reason: 'no_cost' }); continue }
    const box = Math.max(1, Math.trunc(l.box) || 1)
    let qty = Math.max(0, Math.trunc(l.qty)); qty -= qty % box
    const take = Math.min(qty, Math.floor(left / (l.unit_cost_cents * box)) * box)
    if (take <= 0) { left_out.push({ item_code: l.item_code, reason: 'no_room' }); continue }
    chosen.push({ item_code: l.item_code, qty: take, cost_cents: take * l.unit_cost_cents, cut_back: take < qty })
    left -= take * l.unit_cost_cents
  }
  return { budget_cents: budget, spent_cents: chosen.reduce((t, c) => t + c.cost_cents, 0), chosen, left_out }
}
