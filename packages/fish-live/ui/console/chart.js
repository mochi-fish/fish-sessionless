import { h, num } from './lib.js'

// 小柱图。一张图一种数，几张叠着看时共用一条横轴，不画两条竖轴。

const NS = 'http://www.w3.org/2000/svg'
const s = (tag, props, ...kids) => {
  const el = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v)
  el.append(...kids)
  return el
}
/** 比最大值大一点的整数刻度 */
function ceiling(max) {
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, max)))
  return [1, 2, 5, 10].map(m => m * unit).find(v => v >= max)
}

const tip = h('div.tip', { hidden: true })
document.body.append(tip)
function show(x, y, rows, head) {
  tip.replaceChildren(h('small', {}, head), ...rows.map(([tone, name, value]) => h('div', {}, h('i', { class: tone }), h('b', {}, value), name)))
  tip.hidden = false
  const { width, height } = tip.getBoundingClientRect()
  tip.style.left = Math.min(innerWidth - width - 8, Math.max(8, x + 12)) + 'px'
  tip.style.top = Math.max(8, y - height - 12) + 'px'
}
const hide = () => { tip.hidden = true }

/**
 * points：[{ label, values: [每一段], head, onclick }]；series：[{ name, tone }]，两段以上就叠起来。
 * format 是数怎么写，every 是隔几根写一个横轴标签。
 */
export function bars({ title, points, series, format = num, every = Math.ceil(points.length / 8), height = 110 }) {
  const W = 1000
  const left = 0
  const top = 8
  const bottom = 18
  const inner = height - top - bottom
  const peak = Math.max(0, ...points.map(p => p.values.reduce((a, b) => a + b, 0)))
  const max = ceiling(peak)
  const slot = (W - left) / Math.max(1, points.length)
  const wide = Math.min(24, Math.max(1.5, slot - 2))
  const y = v => top + inner - v / max * inner
  const svg = s('svg', { viewBox: `0 0 ${W} ${height}`, preserveAspectRatio: 'none', class: 'plot', role: 'img', 'aria-label': `${title}，最多 ${format(peak)}` })
  for (const v of [max, max / 2, 0]) svg.append(s('line', { x1: left, x2: W, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis', 'vector-effect': 'non-scaling-stroke' }))
  points.forEach((p, i) => {
    const x = left + slot * i + (slot - wide) / 2
    let at = 0
    const g = s('g', { class: 'bar' })
    p.values.forEach((v, k) => {
      if (!v) return
      const gap = at ? Math.min(2, y(at) - y(at + v) - 0.5) : 0
      g.append(s('rect', { x, width: wide, y: y(at + v), height: Math.max(0.5, y(at) - y(at + v) - Math.max(0, gap)), class: series[k].tone }))
      at += v
    })
    const hit = s('rect', { x: left + slot * i, width: slot, y: 0, height, class: 'hit' })
    hit.addEventListener('pointermove', e => show(e.clientX, e.clientY, series.map((x, k) => [x.tone, x.name, format(p.values[k])]), p.head ?? p.label))
    hit.addEventListener('pointerleave', hide)
    if (p.onclick) { hit.addEventListener('click', () => { hide(); p.onclick() }); hit.classList.add('can') }
    g.append(hit)
    svg.append(g)
  })
  return h('figure.chart', {}, h('figcaption', {}, h('b', {}, title), series.length > 1 && series.map(x => h('span.key', {}, h('i', { class: x.tone }), x.name)), h('span.grow'), h('small', {}, peak ? '最多 ' + format(peak) : '没有')),
    h('div.frame', { style: `--h:${height}px` }, h('div.ticks', { 'aria-hidden': 'true' }, h('span', {}, format(max)), h('span', {}, format(max / 2)), h('span', {}, '0')), svg),
    h('div.labels', { 'aria-hidden': 'true' }, points.map((p, i) => i % every === 0 && h('span', { style: `left:${(i + 0.5) / points.length * 100}%` }, p.label))))
}
