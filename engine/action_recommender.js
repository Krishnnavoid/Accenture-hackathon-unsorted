export const fmt = n => Number.isFinite(n) ? n.toLocaleString('en-US', {
  maximumFractionDigits: 2
}) : 'unavailable'
export const money = n => Number.isFinite(n) ? '$' + fmt(n) : 'unavailable'
export const amount = (k, v) => k.rate ? Number.isFinite(v) ? fmt(v) + '%' : 'unavailable' : money(v)
export function describe(k) {
  return k.name + ' · ' + amount(k, k.value) + ' vs ' + amount(k, k.target) + ' target' + (k.delta ===
    null ? '' : ' · ' + fmt(k.delta) + (k.rate ? ' bps' : '%') + ' vs plan')
}
export function recommend(r, scenario) {
  const result = []
  const add = (key, owner, text, metric, expected = null) => result.push({
    key,
    owner,
    text,
    metric,
    expected
  })
  if (scenario === 2) {
    for (const x of r.inventory.pairs.filter(x => x.gap)) add(JSON.stringify([x.region, x.location, x
        .sku, x.at
      ]), 'Inventory controller', 'Recount ' + x.sku + ' at ' + x.location +
      ' before ordering. Resolve the ' + fmt(x.gap) + ' unit gap.', 'Unit gap', 0)
    if (!r.inventory.pairs.length) add('counts', 'Operations',
      'Request matching ledger and physical observations.', 'Matched observations')
  } else if (scenario === 3) {
    for (const x of r.launches)
      if (!(x.days_active >= r.policy.min_days)) add(x.region + x.sku, 'Category manager', x.sku +
        ' · Collect ' + fmt(r.policy.min_days - (x.days_active || 0)) +
        ' more days of sales before a long-term commitment.', 'Daily units', x.mean ?? null)
  } else
    for (const k of r.kpis) {
      if (!k.alert && k.delta !== null) continue
      const name = k.name + ' · '
      if (!k.score || k.score < r.policy.confidence_floor) {
        add(k.id, 'Data steward', name +
          'Hold decision. Check missing fields, target allocation, dates and refresh ' + k.source.id +
          '.', 'Evidence score', 100)
        continue
      }
      if (k.change?.drop) {
        add(k.id, 'Analyst', name + 'Investigate the latest day against the prior daily median of ' +
          amount(k, k.change.baseline) + '. Check day-of-week and reporting changes.', k.name +
          ' (daily)', k.change.baseline)
        continue
      }
      const [owner, action] = {
        KPI_GROSS_MARGIN: ['Commercial lead', r.bridge?.verified ? 'Review ' + r.bridge.parts.slice()
          .sort((a, b) => a[1] - b[1])[0][0] +
          ' first. Test savings in the simulator before approval.' :
          'Verify cost detail before proposing a pricing change.'
        ],
        KPI_NET_REVENUE: ['Sales lead', 'Investigate the ' + money(k.target - k.value) +
          ' gap by day and store.'
        ],
        KPI_CAC: ['Marketing lead',
          'Review channel spend. At unchanged acquisition volume, reduce average cost by ' + money(k
            .value - k.target) + '.'
        ],
        KPI_STOCKOUT_RATE: ['Operations lead', r.inventory.hold ? 'Verify counts before replenishment.' :
          'Review replenishment timing and supplier lead times.'
        ]
      } [k.id]
      add(k.id, owner, name + action, k.name, k.target)
    }
  return result
}
