// The model can only order existing statements. It cannot supply figures or new claims.
export async function orderFacts(facts, role, signal) {
  const response = await fetch('/brief', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      facts,
      role
    }),
    signal
  })
  if (!response.ok) throw Error('Model unavailable')
  const {
    order,
    ...usage
  } = await response.json()
  if (!Array.isArray(order) || order.length !== facts.length || new Set(order).size !== facts.length ||
    !order.every(i => Number.isInteger(i) && i >= 0 && i < facts.length)) throw Error(
    'Invalid model result')
  return {
    facts: order.map(i => facts[i]),
    usage
  }
}
