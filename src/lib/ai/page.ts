// Which agent a screen belongs to, so George can offer suggestions that fit what the person is doing and can understand a short question in context
// ("how did we do?" on Sales). It is only a hint: the server checks the name, clear keywords in the question still win, and a person never gets an
// agent they could not already use.
const BY_SCREEN: Record<string, string> = {
  new: 'quotes', docs: 'quotes', reports: 'quotes', tansel: 'quotes',
  order: 'orders', orders: 'orders', price: 'orders', count: 'orders', counts: 'orders', closures: 'orders', holds: 'orders', transfers: 'orders',
  sales: 'sales', analytics: 'analytics', labels: 'labels', multi: 'labels', home: 'planner', // the start screen is where "what should I do today" belongs
}
export const agentForPage = (screen: string | undefined): string | undefined => (screen ? BY_SCREEN[screen] : undefined)
