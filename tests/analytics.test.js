import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readFileSync
} from 'node:fs'
import {
  validate,
  analyze,
  simulate
} from '../engine/deterministic_analytics.js'
import {
  recommend
} from '../engine/action_recommender.js'
import {
  orderFacts
} from '../engine/llm_synthesizer.js'
const read = name => JSON.parse(readFileSync(name + '.json'))
const sample = () => ({
  contract: read('contracts/semantic_contract'),
  pos: read('data/pos_sales_daily'),
  crm: read('data/crm_marketing_monthly'),
  erp: read('data/erp_inventory_weekly')
})
const run = (data, opts = {}) => {
  validate(data);
  return analyze(data, {
    asOf: Date.parse('2026-08-22'),
    ...opts
  })
}
const get = (r, key) => r.kpis.find(k => k.id === 'KPI_' + key)
test('all metrics respond to raw values', () => {
  const d = sample(),
    a = run(d)
  d.pos.regions.WEST.daily_aggregates[0].returns += 100
  d.crm.campaigns[0].new_customers += 10
  d.erp.logistics_and_cogs.regional_distribution_centers[0].unfulfilled_hours += 5
  const b = run(d)
  for (const k of a.kpis) assert.notEqual(b.kpis.find(x => x.id === k.id).value, k.value)
  assert.equal(b.t.revenue, a.t.revenue - 100)
  assert.equal(get(b, 'CAC').value, 104000 / 1825)
  assert.equal(get(b, 'STOCKOUT_RATE').value, 3.85)
})
test('no invented fallback values', () => {
  const d = sample()
  d.pos.regions = {}
  d.crm.campaigns = []
  d.erp.logistics_and_cogs.regional_distribution_centers = []
  delete d.pos.counts
  const r = run(d)
  assert(r.kpis.every(k => k.value === null))
  assert(!r.bridge && r.inventory.hold && !r.launches.length)
})
test('independent gross margin and updated target', () => {
  const d = sample()
  d.contract.governed_kpis[0].target = 50
  const r = run(d, {
    region: 'WEST',
    start: '2026-08-21'
  })
  assert.equal(r.bridge.target, 50)
  assert.equal(r.t.revenue, 166000)
  assert(r.bridge.verified)
  assert.equal(simulate(r.t, 50, 0).profit, 16900)
  assert.equal(simulate(r.t, 0, 100).profit, r.t.freight)
})
test('match stock state and location', () => {
  const d = sample()
  assert(run(d).inventory.conflict)
  d.erp.counts[0].units = 0
  assert(!run(d).inventory.hold)
  d.erp.counts[0].location = 'Warehouse'
  assert(!run(d).inventory.conflict && run(d).inventory.hold)
})
test('history, prior and abstention', () => {
  const d = sample()
  assert.equal(run(d).launches[0].mean, 340 / 12)
  d.pos.regions.WEST.sku_movements[2].days_active = 33
  assert.equal(run(d).launches[0].mean, undefined)
  const stale = run(d, {
    asOf: Date.parse('2027-01-01')
  })
  assert(stale.inventory.hold)
  assert(recommend(stale, 1).every(a => a.owner === 'Data steward'))
})
test('role and region filtering', () => {
  const r = run(sample(), {
    role: 'Regional_Manager',
    region: 'MIDWEST',
    start: '2026-08-21'
  })
  assert(!r.gm && !r.t && !r.bridge)
  assert.equal(r.kpis.length, 2)
  assert.equal(get(r, 'NET_REVENUE').value, 82000)
})
test('reject invalid records and duplicate dates', () => {
  const d = sample()
  const list = d.pos.regions.WEST.daily_aggregates
  list.push(list[0])
  assert.throws(() => run(d), /Duplicate/)
  list.pop()
  list[0].cogs = '7'
  assert.throws(() => run(d), /cogs/)
})
test('model cannot introduce claims', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    order: [1, 0]
  }))
  assert.deepEqual((await orderFacts(['a', 'b'], 'Executive')).facts, ['b', 'a'])
  globalThis.fetch.mock.mockImplementation(async () => Response.json({
    order: [0, 0]
  }))
  await assert.rejects(orderFacts(['a', 'b'], 'Executive'))
})
test('daily anomaly can trigger independently of plan', () => {
  const d = sample()
  d.contract.governed_kpis[1].target = 1000
  d.pos.regions.WEST.daily_aggregates.at(-1).gross_sales = 50000
  const k = get(run(d, {
    region: 'WEST'
  }), 'NET_REVENUE')
  assert(k.change.drop && k.alert && k.delta > 0)
})
