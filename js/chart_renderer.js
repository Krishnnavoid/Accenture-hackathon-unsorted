import {
  fmt
} from '../engine/action_recommender.js'
export function waterfall(b) {
  if (!b) return 'Margin breakdown unavailable for this role or missing cost detail.'
  let v = b.target
  const rows = b.parts.map(([name, d]) => [name, v, v += d])
  const low = Math.min(...rows.flat().filter(Number.isFinite))
  const span = Math.max(...rows.flat().filter(Number.isFinite)) - low || 1
  return '<strong>Plan ' + fmt(b.target) + '% → actual ' + fmt(b.current) + '%</strong>' + rows.map(([
        title, a, z
      ]) =>
      '<p>' + title + ' · ' + fmt((z - a) * 100) + ' bps → ' + fmt(z) +
      '%</p><div class="track"><div style="background:var(--accent-' + (z < a ? 'rose' : 'emerald') +
      ');margin-left:' + 100 * (Math.min(a, z) - low) / span + '%;width:' + 100 * Math.abs(z - a) /
      span + '%"></div></div>').join('') +
    '<p>' + (b.verified ? 'Reconciled to reported landed cost and net sales.' :
      'Mismatch — check input records.') + ' Sequential accounting effects, not causal estimates.</p>'
}
export function trend(k) {
  const values = k.trend.map(x => x[1]).filter(Number.isFinite)
  if (values.length < 2) return ''
  const min = Math.min(...values),
    span = Math.max(...values) - min || 1
  return '<svg viewBox="0 0 200 36" width="100%" height="36" aria-label="Daily trend"><polyline fill="none" stroke="currentColor" stroke-width="2" points="' +
    values.map((x, i) => [198 * i / (values.length - 1) + 1, 34 - 32 * (x - min) / span].join(',')).join(
      ' ') + '"/></svg>'
}
