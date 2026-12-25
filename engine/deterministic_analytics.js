const ids = ['KPI_GROSS_MARGIN', 'KPI_NET_REVENUE', 'KPI_CAC', 'KPI_STOCKOUT_RATE']
const valid = n => Number.isFinite(n) && n >= 0
const object = x => x && typeof x === 'object' && !Array.isArray(x)
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const day = 86400000
const date = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(
  s)) && new Date(s).toISOString().startsWith(s)

function rows(list, keys, fields) {
  check(Array.isArray(list), 'Expected an array of records')
  const seen = new Set()
  for (const x of list) {
    check(object(x), 'Expected a record')
    for (const key of keys) check(typeof x[key] === 'string' && x[key].trim(), 'Missing ' + key)
    const id = JSON.stringify(keys.map(k => x[k]))
    check(!seen.has(id), 'Duplicate record ' + id)
    seen.add(id)
    for (const f of fields) check(x[f] == null || valid(x[f]), 'Invalid ' + f)
  }
}
const countKeys = ['region', 'location', 'sku', 'state', 'at']
export function validate({
  contract: c,
  pos: p,
  erp: e,
  crm: m
}) {
  check(object(c) && object(p?.regions) && object(e?.logistics_and_cogs) && object(m),
    'Check contract, POS, ERP and CRM file types')
  rows(c.governed_kpis, ['kpi_id'], ['target', 'alert_threshold_pct', 'alert_threshold_bps'])
  for (const [i, id] of ids.entries()) {
    const k = c.governed_kpis.find(x => x.kpi_id === id)
    check(k && typeof k.name === 'string' && typeof k.formula === 'string' && typeof k.lineage ===
      'string' && k.target > 0 && object(k.access_entitlements) && valid(k[[0, 3].includes(i) ?
        'alert_threshold_bps' : 'alert_threshold_pct']), 'Invalid definition for ' + id)
  }
  const a = c.policy
  check(a?.min_days > 0 && Number.isInteger(a.min_days) && valid(a.confidence_floor) && a
    .confidence_floor <= 100 && object(a.prior),
    'Use the v3 policy with history and confidence settings')
  for (const prior of Object.values(a.prior)) check(valid(prior?.mean) && valid(prior.days) && prior
    .days > 0, 'Invalid category prior')
  for (const [r, x] of Object.entries(p.regions)) {
    check(r.trim() && r !== 'ALL' && object(x), 'Invalid region')
    rows(x.daily_aggregates, ['date'], ['gross_sales', 'returns', 'discounts', 'cogs', 'freight',
      'budget_weight'
    ])
    for (const y of x.daily_aggregates) {
      check(date(y.date), 'Invalid sales date')
      check(!(y.freight > y.cogs) && !(y.budget_weight > 1), 'Check landed cost and budget allocation')
    }
    rows(x.sku_movements ?? [], ['sku'], ['days_active', 'units'])
  }
  rows(m.campaigns, ['campaign_id'], ['spend_to_date', 'new_customers'])
  rows(e.logistics_and_cogs.regional_distribution_centers, ['dc_id', 'region'], ['operating_hours',
    'unfulfilled_hours'
  ])
  for (const x of e.logistics_and_cogs.regional_distribution_centers) check(!(x.unfulfilled_hours > x
    .operating_hours), 'Unfulfilled hours exceed operating hours')
  for (const src of [p, e]) {
    rows(src.counts ?? [], countKeys, ['units'])
    for (const y of src.counts ?? []) check(valid(y.units) && Number.isFinite(Date.parse(y.at)),
      'Invalid inventory count')
  }
  return true
}

function sum(list, key) {
  return list.length && list.every(x => valid(x[key])) ? list.reduce((s, x) => s + x[key], 0) : null
}

function totals(list) {
  const [gross, returns, discount, cost, freight, weight] = ['gross_sales', 'returns', 'discounts',
    'cogs', 'freight', 'budget_weight'
  ].map(k => sum(list, k))
  const revenue = [gross, returns, discount].includes(null) ? null : gross - returns - discount
  const margin = revenue > 0 && cost !== null ? 100 * (revenue - cost) / revenue : null
  return {
    gross,
    returns,
    discount,
    cost,
    freight,
    weight,
    revenue,
    margin
  }
}
export function bridge(t, target) {
  if (t.margin === null || t.freight === null || !Number.isFinite(target)) return null
  const base = t.gross - t.returns,
    core = t.cost - t.freight
  // Sequential counterfactuals. First remove freight and discounts, then restore each.
  const parts = [
    ['Base cost vs plan', 100 * (1 - core / base) - target],
    ['Freight', -100 * t.freight / base],
    ['Discounts', -100 * t.cost * t.discount / (base * t.revenue)]
  ]
  const end = parts.reduce((v, [, d]) => v + d, target)
  return {
    parts,
    target,
    current: t.margin,
    verified: Math.abs(end - t.margin) < 1e-7
  }
}
export function simulate(t, discount, freight) {
  if (t.margin === null || t.freight === null || ![discount, freight].every(n => valid(n) && n <= 100))
    return null
  const added = t.discount * discount / 100,
    saved = t.freight * freight / 100
  return {
    profit: added + saved,
    margin: 100 * (1 - (t.cost - saved) / (t.revenue + added))
  }
}
// Compare the latest complete day to earlier days in the same scope.
function movement(trend, policy) {
  if (!(policy.history_min >= 3 && policy.robust_z > 0) ||
    trend.length <= policy.history_min || trend.some(([, v]) => !Number.isFinite(v))) return null
  const median = list => {
    const sorted = list.slice().sort((a, b) => a - b)
    return (sorted[Math.floor((list.length - 1) / 2)] + sorted[Math.floor(list.length / 2)]) / 2
  }
  const earlier = trend.slice(0, -1).map(([, v]) => v)
  const baseline = median(earlier)
  const mad = median(earlier.map(v => Math.abs(v - baseline)))
  if (!mad) return null
  const z = (trend.at(-1)[1] - baseline) / (1.4826 * mad)
  return {
    baseline,
    z,
    drop: z <= -policy.robust_z
  }
}

export function analyze(data, {
  role = 'Executive',
  region = 'ALL',
  start = '',
  end = '',
  asOf = Date.now()
} = {}) {
  const {
    contract: c,
    pos: p,
    erp: e,
    crm: m
  } = data
  const regional = role === 'Regional_Manager'
  const inScope = r => region === r || (!regional && region === 'ALL')
  const regions = Object.entries(p.regions).filter(([r]) => inScope(r))
  const sales = regions.flatMap(([r, x]) => x.daily_aggregates.filter(y => (!start || y.date >= start) &&
    (!end || y.date <= end)).map(y => ({
    ...y,
    region: r
  })))
  const dc = e.logistics_and_cogs.regional_distribution_centers.filter(x => inScope(x.region))
  const t = totals(sales),
    spend = sum(m.campaigns, 'spend_to_date'),
    customers = sum(m.campaigns, 'new_customers')
  const hours = sum(dc, 'operating_hours'),
    lost = sum(dc, 'unfulfilled_hours')
  const sources = [p, e, m].map((x, i) => {
    const id = ['POS_DAILY', 'ERP_SUPPLY_WEEKLY', 'CRM_MARKETING_MONTHLY'][i]
    const sync = x.dataset_metadata?.last_sync
    const age = (asOf - Date.parse(sync)) / 3600000
    const limit = c.data_source_cadences?.[id]?.expected_refresh_hours
    return {
      id,
      sync,
      fresh: age >= 0 && limit > 0 && age <= limit
    }
  })
  const values = [t.margin, t.revenue, customers > 0 && spend !== null ? spend / customers : null,
    hours > 0 && lost !== null ? lost * 100 / hours : null
  ]
  const evidence = [
    ['Landed COGS', t.cost, 'net sales', t.revenue],
    ['Gross', t.gross, 'returns', t.returns, 'discounts', t.discount, 'budget share', t.weight],
    ['Campaign spend', spend, 'acquisitions', customers],
    ['Unfulfilled hours', lost, 'operating hours', hours]
  ]
  const grouped = new Map()
  for (const row of sales) {
    if (!grouped.has(row.date)) grouped.set(row.date, [])
    grouped.get(row.date).push(row)
  }
  const scopeDays = [...grouped.keys()].sort()
  const days = scopeDays.length ? 1 + (Date.parse(end || scopeDays.at(-1)) - Date.parse(start ||
    scopeDays[0])) / day : 0
  const coverage = days ? sales.length / (days * regions.length) : 0
  const kpis = []
  for (const [i, id] of ids.entries()) {
    const k = c.governed_kpis.find(x => x.kpi_id === id)
    if (!['FULL_ACCESS', 'FULL_ACCESS_AUDIT', 'REGION_ROW_FILTER'].includes(k.access_entitlements[
        role]) || regional && (i === 0 || i === 2)) continue
    const target = i === 1 ? t.weight > 0 ? k.target * t.weight : null : k.target
    const value = values[i],
      rate = i === 0 || i === 3
    const delta = value === null || target === null ? null : (value - target) * 100 / (rate ? 1 : target)
    const limit = rate ? k.alert_threshold_bps : k.alert_threshold_pct
    const adverse = delta === null ? null : delta * (i < 2 ? -1 : 1)
    const source = sources[[0, 0, 2, 1][i]]
    const score = Math.round(100 * (i < 2 ? coverage : 1) * Number(source.fresh && delta !== null))
    const trend = i < 2 ? scopeDays.map(d => [d, totals(grouped.get(d))[i ? 'revenue' : 'margin']]) : []
    const change = coverage === 1 ? movement(trend, c.policy) : null
    kpis.push({
      change,
      ...k,
      id,
      value,
      target,
      delta,
      rate,
      source,
      score,
      trend,
      inputs: evidence[i],
      alert: Boolean(change?.drop || (adverse > 0 && adverse >= limit)),
      priority: Math.max(change?.drop ? -change.z / c.policy.robust_z : 0, adverse > 0 ? adverse /
        Math.max(limit, 0.0001) : 0)
    })
  }
  kpis.sort((a, b) => b.priority - a.priority)
  const find = id => kpis.find(k => k.id === id)
  const gm = find(ids[0])
  const pairs = []
  for (const x of (p.counts ?? []).filter(x => inScope(x.region))) {
    const y = e.counts?.find(y => countKeys.every(k => x[k] === y[k]))
    if (y) pairs.push({
      ...x,
      ledger: y.units,
      gap: Math.abs(x.units - y.units)
    })
  }
  const observed = (p.counts ?? []).filter(x => inScope(x.region)).length
  const ledger = (e.counts ?? []).filter(x => inScope(x.region)).length
  const union = observed + ledger - pairs.length
  const score = pairs.length && sources[0].fresh && sources[1].fresh ? Math.round(100 * pairs.filter(x =>
    !x.gap).length / union) : 0
  const conflict = pairs.some(x => x.gap)
  const launches = regions.flatMap(([region, r]) => (r.sku_movements ?? []).filter(x => x
    .sparse_history || x.days_active != null).map(x => {
    const n = x.days_active,
      prior = c.policy.prior[x.category]
    const obs = n > 0 && valid(x.units) ? x.units / n : null
    if (obs === null || !prior?.days || n >= c.policy.min_days) return {
      region,
      ...x,
      obs
    }
    // Gamma-Poisson posterior with prior exposure expressed in days.
    const mean = (prior.mean * prior.days + x.units) / (prior.days + n)
    const radius = 1.96 * Math.sqrt(mean / (prior.days + n))
    return {
      region,
      ...x,
      obs,
      prior,
      mean,
      low: Math.max(0, mean - radius),
      high: mean + radius
    }
  }))
  return {
    role,
    region,
    kpis,
    gm,
    t: gm ? t : null,
    bridge: gm ? bridge(t, gm.target) : null,
    coverage,
    days,
    rows: sales.length,
    sources: regional ? sources.slice(0, 2) : sources,
    inventory: {
      pairs,
      score,
      conflict,
      hold: !pairs.length || conflict || !score || score < c.policy.confidence_floor
    },
    launches,
    policy: c.policy
  }
}
