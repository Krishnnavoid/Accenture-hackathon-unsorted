import {
  validate,
  analyze,
  simulate
} from '../engine/deterministic_analytics.js'
import {
  fmt,
  money,
  amount,
  describe,
  recommend
} from '../engine/action_recommender.js'
import {
  orderFacts
} from '../engine/llm_synthesizer.js'
import {
  waterfall,
  trend
} from './chart_renderer.js'
const $ = id => document.getElementById(id)
const all = s => [...document.querySelectorAll(s)]
const esc = s => String(s ?? '—').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>',
  '&gt;').replaceAll('"', '&quot;')
const paragraphs = list => list.map(s => '<p>' + esc(s) + '</p>').join('')
const files = {
  contract: 'contracts/semantic_contract.json',
  pos: 'data/pos_sales_daily.json',
  erp: 'data/erp_inventory_weekly.json',
  crm: 'data/crm_marketing_monthly.json'
}
let data, datasetID, asOf, scenario = 1,
  persona = 'Executive',
  r, facts, actions, request, version = 0,
  context
const badge = document.querySelector('.ai-engine-badge')
const mode = () => scenario === 4 ? 'Regional_Manager' : persona
async function read(key, sample) {
  if (sample) return (await fetch(files[key])).json()
  const file = $('upload-' + key).files[0]
  if (!file) throw Error('Choose a file for ' + key)
  if (key === 'pos' && /\.(csv|xlsx)$/i.test(file.name)) {
    const res = await fetch('/sales/' + file.name.split('.').pop().toLowerCase(), {
      method: 'POST',
      body: file,
      headers: {
        'Content-Type': 'application/octet-stream'
      }
    })
    if (!res.ok) throw Error(
      'Check sales columns and start server.py with spreadsheet dependencies installed.')
    return res.json()
  }
  return JSON.parse(await file.text())
}
async function load(sample) {
  $('error').textContent = ''
  const buttons = all('.upload-actions button')
  buttons.forEach(b => b.disabled = true)
  try {
    const candidate = Object.fromEntries(await Promise.all(Object.keys(files).map(async k => [k,
      await read(k, sample)
    ])))
    if (sample && $('alternative').checked) {
      for (const region of Object.values(candidate.pos.regions)) {
        for (const row of region.daily_aggregates) row.cogs *= 0.9
      }
      candidate.erp.counts = structuredClone(candidate.pos.counts)
    }
    validate(candidate)
    data = candidate
    const bytes = new TextEncoder().encode(JSON.stringify(data))
    datasetID = globalThis.crypto?.subtle ? Array.from(new Uint8Array(await crypto.subtle.digest(
      'SHA-256', bytes))).join('-') : JSON.stringify(Object.values(data).map(x => x.dataset_metadata
      ?.last_sync))
    asOf = sample ? Date.parse(data.pos.dataset_metadata.last_sync) : Date.now()
    $('region').replaceChildren(...['ALL', ...Object.keys(data.pos.regions)].map(x => new Option(x,
      x)))
    const categories = new Set(Object.values(data.pos.regions).flatMap(x => (x.sku_movements ?? [])
      .map(y => y.category).filter(Boolean)))
    $('category').replaceChildren(new Option('All', ''), ...Array.from(categories, x => new Option(x,
      x)))
    const dates = Object.values(data.pos.regions).flatMap(x => x.daily_aggregates.map(y => y.date))
      .sort()
    $('start').value = dates[0] || ''
    $('end').value = dates.at(-1) || ''
    render()
    $('upload-overlay').style.display = 'none'
    $('main-app-layout').style.display = 'flex'
  } catch (err) {
    $('error').textContent = err.message
  } finally {
    buttons.forEach(b => b.disabled = false)
  }
}

function detail(k) {
  return [k.formula, k.lineage, ...(k.change ? ['Latest daily robust z-score ' + fmt(k.change.z) +
      ' · prior median ' + amount(k, k.change.baseline)
    ] : []), k.inputs.map(x => typeof x === 'number' ? fmt(x) : x ?? 'missing').join(
      ' '),
    'Evidence score ' + k.score + '/100 · ' + (k.source.fresh ? 'within refresh window' :
      'stale or unknown'),
    ...k.trend.map(([date, v]) => date + ' · ' + amount(k, v))
  ]
}

function inventory() {
  const {
    pairs,
    score,
    hold,
    conflict
  } = r.inventory
  return [(hold ? 'Hold orders. ' : 'Counts agree. ') + (conflict ? 'Conflicting records. ' : pairs
      .length ? '' : 'No comparable counts. ') + 'Agreement score ' + score + '/100 · minimum ' + r
    .policy.confidence_floor,
    ...pairs.map(x => [x.sku, x.location, x.state, x.at, 'physical ' + x.units, 'ledger ' + x.ledger]
      .join(' · '))
  ]
}

function launches() {
  return r.launches.length ? r.launches.map(x => x.region + ' · ' + x.sku + ' · ' + fmt(x.days_active) +
    ' days · ' + fmt(x.obs) + ' units/day. ' +
    (x.mean != null ? 'Gamma–Poisson estimate ' + fmt(x.mean) +
      ' units/day. Approximate 95% interval ' + fmt(x.low) + '–' + fmt(x.high) + '. Prior ' + x.prior
      .mean + ' units/day over ' + x.prior.days + ' equivalent days.' :
      x.days_active >= r.policy.min_days ? 'Standard history threshold met.' :
      'Missing category prior or observations.')) : ['No launch records in this scope.']
}

function briefing() {
  if (scenario === 2) return inventory()
  if (scenario === 3) return launches()
  const intro = {
    Executive: 'Business priorities',
    Regional_Manager: 'Regional operations · ' + r.region,
    Financial_Analyst: 'Variance review'
  } [r.role]
  return [intro + ' · ' + r.kpis.filter(k => k.alert).length +
    ' adverse alerts, ranked by multiples of threshold.',
    ...r.kpis.map(k => describe(k) + (k.change?.drop ? ' · unusual daily drop' : '') + (r.role ===
      'Financial_Analyst' ? ' · ' + k.lineage : '')),
    ...(r.bridge ? r.bridge.parts.map(([name, d]) => name + ' · ' + fmt(d * 100) + ' bps') : [])
  ]
}

function simulator() {
  const el = $('sim')
  el.hidden = !r.bridge?.verified || scenario !== 1
  el.replaceChildren()
  if (el.hidden) return
  el.innerHTML =
    '<h3>What if costs change?</h3><p>Fixed sales volume and returns. Changes apply to existing discount and freight dollars.</p>' +
    ['Discount', 'Freight'].map((x, i) => '<label>' + x + ' reduction <output id="v' + i +
      '"></output><input type="range" min="0" max="100" value="0" id="slider' + i + '"></label>').join(
      '') + '<p id="prediction"></p>'
  el.oninput = () => {
    const d = Number($('slider0').value),
      f = Number($('slider1').value)
    $('v0').value = d + '%'
    $('v1').value = f + '%'
    const result = simulate(r.t, d, f)
    $('prediction').textContent = 'Projected margin ' + fmt(result.margin) +
      '% · gross profit change ' + money(result.profit)
  }
  el.oninput()
}

function historyRows() {
  return JSON.parse(localStorage.getItem('bi-decisions-v3') || '[]').filter(x => x.context === context)
}

function actionCards() {
  $('actions-container').innerHTML = actions.map((a, i) => '<article class="sheet"><b>' + esc(a.owner) +
      '</b>' + paragraphs([a.text, 'Monitor ' + a.metric + (a.expected === null ? '' :
        ' · target or estimate ' + fmt(a.expected))]) +
      '<div class="decision"><select aria-label="Decision"><option>Approved</option><option>Rejected</option><option>Modified</option><option>Reviewed</option></select><input aria-label="Assigned owner" value="' +
      esc(a.owner) +
      '"><input placeholder="Reason or change" aria-label="Reason"><input type="number" step="any" placeholder="Actual value" aria-label="Actual value"><button data-save="' +
      i + '">Save decision</button></div></article>').join('') ||
    'No action required for the available evidence.'
  all('[data-save]').forEach(b => b.onclick = () => {
    const [owner, note, actual] = b.parentElement.querySelectorAll('input')
    const a = actions[b.dataset.save]
    const log = JSON.parse(localStorage.getItem('bi-decisions-v3') || '[]')
    log.unshift({
      context,
      time: new Date().toISOString(),
      action: a.text,
      decision: b.parentElement.querySelector('select').value,
      owner: owner.value,
      note: note.value,
      metric: a.metric,
      expected: a.expected,
      actual: actual.value === '' ? null : Number(actual.value)
    })
    try {
      localStorage.setItem('bi-decisions-v3', JSON.stringify(log));
      b.textContent = 'Saved'
    } catch {
      b.textContent = 'Storage unavailable'
    }
  })
}

function render() {
  if (!data) return
  version++
  request?.abort()
  $('brief').disabled = false
  badge.textContent = 'Local briefing'
  $('stat-cost').textContent = '$0'
  $('stat-tokens').textContent = '0 calls'
  const t = performance.now(),
    role = mode()
  const regional = role === 'Regional_Manager'
  $('region').options[0].disabled = regional
  if (regional && $('region').value === 'ALL') $('region').selectedIndex = 1
  const region = $('region').value
  const start = $('start').value,
    end = $('end').value
  context = JSON.stringify([data.contract.enterprise_id, role, region, start, end, scenario, scenario ===
    3 ? $('category').value : '', datasetID
  ])
  r = analyze(data, {
    role,
    region,
    start,
    end,
    asOf
  })
  $('category-label').hidden = scenario !== 3
  if (scenario === 3 && $('category').value) r.launches = r.launches.filter(x => x.category === $(
    'category').value)
  all('.persona-btn').forEach(b => {
    b.disabled = scenario === 4;
    b.classList.toggle('active', b.dataset.persona === role)
  })
  all('.scenario-chip').forEach((b, i) => b.classList.toggle('active', i + 1 === scenario))
  $('scope').textContent = (start && end && start > end ? 'Invalid range. ' : '') + 'Sales coverage ' +
    fmt(100 * r.coverage) + '% · ' + r.rows +
    ' region-days. Sales dates apply to POS only. Inventory and launches use snapshots. CAC is company-wide. Freshness as of ' +
    new Date(asOf).toISOString() + '. Persona preview only.'
  $('kpi-grid').innerHTML = r.kpis.map(k => '<article class="sheet ' + (k.alert ? 'warn' : '') + '">' +
      esc(k.name) + '<strong>' + amount(k, k.value) + '</strong>' + esc(k.delta === null ?
        'Insufficient data' : (k.alert ? 'Alert' : 'Within tolerance') + ' · ' + fmt(k.delta) + (k.rate ?
          ' bps' : '%')) + '<br>Plan ' + amount(k, k.target) + trend(k) +
      '<details><summary>Show calculation</summary>' + paragraphs(detail(k)) + '</details></article>')
    .join('')
  facts = briefing()
  $('narrative-content').innerHTML = paragraphs(facts)
  actions = recommend(r, scenario)
  actionCards()
  $('waterfall-chart-container').innerHTML = scenario === 2 ? paragraphs(inventory()) : scenario === 3 ?
    paragraphs(launches()) : waterfall(r.bridge)
  $('evidence-container').innerHTML = '<div class="sheet"><h3>Evidence & refresh</h3>' + paragraphs(r
      .sources.map(s => s.id + ' · ' + (s.sync || 'unknown') + ' · ' + (s.fresh ? 'current' :
        'stale or unknown'))) + paragraphs(r.kpis.map(k => k.name + ' · ' + k.lineage + ' · score ' + k
      .score + '/100')) +
    '<small>Heuristic score = coverage × freshness gate. Inventory uses agreement across all count keys. Scores are not probabilities.</small></div>'
  simulator()
  $('chatbot-messages').textContent =
    'Ask about sales, margin, CAC, stockouts, counts, launches or actions.'
  $('stat-tot-lat').textContent = fmt(performance.now() - t) + ' ms'
}
$('brief').onclick = async () => {
  const token = version
  request = new AbortController()
  $('brief').disabled = true
  badge.textContent = 'Requesting order…'
  try {
    const result = await orderFacts(facts, r.role, request.signal)
    if (token !== version) return
    $('narrative-content').innerHTML = paragraphs(result.facts)
    const u = result.usage
    badge.textContent = u.model + ' · ' + u.ms + ' ms'
    $('stat-tokens').textContent = '1 call · ' + fmt(u.tokens)
    $('stat-cost').textContent = u.cost == null ? 'unpriced' : '$' + u.cost.toFixed(6)
  } catch {
    if (token === version) {
      badge.textContent = 'Local fallback · model unavailable'
      $('narrative-content').innerHTML = paragraphs(facts)
      $('stat-tokens').textContent = 'usage unknown'
      $('stat-cost').textContent = '—'
    }
  } finally {
    if (token === version) $('brief').disabled = false
  }
}
$('btn-open-feedback').onclick = () => {
  if (!r) return
  $('records').innerHTML = paragraphs(historyRows().map(x => [x.time, x.decision, x.action, x.owner, x
    .note, x.metric, 'expected ' + fmt(x.expected), 'actual ' + fmt(x.actual), 'gap ' + (x
      .actual !== null && x.expected !== null ? fmt(x.actual - x.expected) : '—')
  ].join(' · '))) || 'No decisions saved for this view.'
  $('history').showModal()
}
$('export').onclick = () => {
  const report = [$('scope').textContent, ...facts, ...r.kpis.flatMap(detail), ...actions.map(a => a
    .text), $('sim').innerText, $('evidence-container').innerText, JSON.stringify(historyRows(),
    null, 2)]
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([report.join('\n')], {
    type: 'text/plain'
  }))
  link.download = 'business-report.txt'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
$('chatbot-fab').onclick = () => {
  if (r) $('chatbot-panel').style.display = 'flex'
}
$('chatbot-close').onclick = () => $('chatbot-panel').style.display = 'none'
$('chatbot-send').onclick = () => {
  const q = $('chatbot-input').value.trim()
  if (!q || !r) return
  const id = /margin|profit|discount|freight/i.test(q) ? 'KPI_GROSS_MARGIN' : /sales|revenue/i.test(
      q) ? 'KPI_NET_REVENUE' : /acquisition|cac/i.test(q) ? 'KPI_CAC' : /stockout/i.test(q) ?
    'KPI_STOCKOUT_RATE' : null
  const k = r.kpis.find(x => x.id === id)
  const answer = id ? k ? [describe(k), ...detail(k), ...(k === r.gm && r.bridge ? r.bridge.parts.map((
      [n, v]) => n + ' ' + fmt(v * 100) + ' bps') : [])] : ['Unavailable for this role.'] :
    /inventory|count/i.test(q) ? inventory() : /launch|sparse/i.test(q) ? launches() :
    /action|recommend/i.test(q) ? actions.map(a => a.text) : facts
  const el = $('chatbot-messages')
  el.insertAdjacentHTML('beforeend', paragraphs([q, answer.join('\n') || 'No actions.']))
  el.scrollTop = el.scrollHeight
  $('chatbot-input').value = ''
}
$('chatbot-input').onkeydown = e => {
  if (e.key === 'Enter') $('chatbot-send').click()
}
$('btn-use-sample').onclick = () => load(true)
$('btn-ingest-data').onclick = () => load(false)
$('reset').onclick = () => location.reload()
for (const key of ['region', 'start', 'end', 'category']) $(key).onchange = render
all('.persona-btn').forEach(b => b.onclick = () => {
  persona = b.dataset.persona;
  render()
})
let previousRegion
all('.scenario-chip').forEach((b, i) => b.onclick = () => {
  if (scenario === i + 1) return
  if (i === 3) previousRegion = $('region').value
  if (scenario === 4) $('region').value = previousRegion
  scenario = i + 1
  render()
})
const theme = v => {
  document.documentElement.dataset.theme = v;
  localStorage.setItem('theme', v)
}
theme(localStorage.getItem('theme') || 'light')
$('theme-toggle').onclick = () => theme(document.documentElement.dataset.theme === 'dark' ? 'light' :
  'dark')
