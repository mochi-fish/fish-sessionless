#!/usr/bin/env node
// 翻旧话翻得准不准，用法见 README.md。自编的中文题随仓库带着；别人公开的题和别人的引擎，给了目录才跑。
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, compareTable, grid, makeReport, recorder, validate, verdict } from '../speed/lib.mjs'
import { SETS, available, dropGone, sampled } from './lib/datasets.mjs'
import { ENGINES } from './lib/engines.mjs'
import { FLOORS } from './lib/floors.mjs'
import { firstOfEach, scoreHits, tally } from './lib/score.mjs'
import { scoreState } from './lib/zh-state.mjs'

const HERE = import.meta.dirname
const BASELINE = join(HERE, 'baseline.json')
const fail = (why) => { console.error(why); process.exit(2) }

let o
try {
  ({ values: o } = parseArgs({ options: {
    json: { type: 'string' }, compare: { type: 'string' }, 'write-baseline': { type: 'boolean' }, only: { type: 'string', default: '' }, smoke: { type: 'boolean' },
    sets: { type: 'string' }, engines: { type: 'string' }, half: { type: 'string' }, every: { type: 'string', default: '1' }, data: { type: 'string' },
    'dsh-fish': { type: 'string' }, 'trillion-context': { type: 'string' }, memtle: { type: 'string' }, 'memtle-models': { type: 'string' },
  } }))
} catch (e) { fail(`${e.message}\n用法见 evals/memory-bench/README.md`) }
for (const k of ['data', 'dsh-fish', 'trillion-context', 'memtle', 'memtle-models']) if (o[k]) o[k] = resolve(o[k])

/** 点了名的必须跑得成；没点名就跑得成的都跑 */
function choose(named, all, ready, why) {
  if (!named) return Object.keys(all).filter(ready)
  return named.split(',').map((n) => (!all[n] ? fail(`不认识 ${n}。有的是：${Object.keys(all).join('、')}`) : ready(n) ? n : fail(why(n))))
}
const setNames = o.smoke ? ['zh-state'] : choose(o.sets, SETS, (n) => available(n, o.data), (n) => `没找到 ${n} 的题：--data 指的目录里要有 ${SETS[n].need.join(' 或 ')}`)
const engineNames = o.smoke ? ['ledger-core'] : choose(o.engines, ENGINES, (n) => !ENGINES[n].needs || o[ENGINES[n].needs], (n) => `${n} 要用 --${ENGINES[n].needs} 说放在哪`)
if (o.half !== undefined && !['dev', 'held'].includes(o.half)) fail('--half 只有 dev 和 held')
const every = Number(o.every)
if (!Number.isInteger(every) || every < 1) fail('--every 要是正整数')
if (o['write-baseline'] && (o.smoke || o.sets || o.engines || o.half || o.only || every > 1)) fail('基线要整份跑，别带 --smoke、--sets、--engines、--half、--only 或 --every')

let base
if (o.compare) {
  try { base = JSON.parse(readFileSync(o.compare, 'utf8')) } catch (e) { fail(`要比的那份读不了：${e.message}`) }
  const bad = validate(base)
  if (bad.length > 0) fail(`要比的那份不对：${bad.join('；')}`)
}

const TITLES = { any: '有一条翻到就算', frac: '该有的翻到几成', all: '该有的全翻到', history: '先后说过的都翻到几成', current: '最新的那句排第一', stale: '旧说法没排在前面', bare: '不写「现在」也排第一', negation: '说不的那句排第一', unsaid: '没说过的没当成翻到' }
const book = recorder({ mode: o.smoke ? 'smoke' : 'default', only: o.only })
const lines = []
const broken = []
const notes = []

async function measure(name, worlds, engine, build) {
  const set = SETS[name]
  const halves = new Map()
  const samples = []
  let empty = 0
  let left = 0
  const t0 = performance.now()
  for (const [wi, world] of worlds.entries()) {
    const groupOf = set.bySession ? ((m) => (id) => m.get(id))(new Map(world.docs.map((d) => [d.id, d.sess]))) : undefined
    const index = await build(world)
    left += index.left ?? 0
    try {
      for (const q of world.qs) {
        const unsaid = q.type === 'unsaid'
        if ((q.gold.length === 0 && !unsaid) || !sampled(q.id, every)) continue
        const add = (scores) => {
          for (const h of [world.half, 'both']) {
            if (!halves.has(h)) halves.set(h, tally())
            halves.get(h).add(scores)
          }
        }
        if (unsaid) {
          if (index.sure) add({ unsaid: await index.sure(q.q) ? 0 : 1 })
          continue
        }
        const t = performance.now()
        // 按段算分的要多要几条：前几条常常是同一段里的
        const found = await index.search(q.q, name === 'zh-state' ? 8 : groupOf ? 30 : set.k)
        samples.push(performance.now() - t)
        if (found.length === 0) empty++
        add(name === 'zh-state' ? scoreState(q, found) : scoreHits(q.gold, groupOf ? firstOfEach(found, groupOf) : found, set.k))
      }
    } finally { index.close() }
    if (performance.now() - t0 > 20_000) console.error(`${name} ${engine} ${wi + 1}/${worlds.length}，${((performance.now() - t0) / 1000).toFixed(0)} 秒`)
  }
  if (samples.length === 0) throw new Error('一道题都没量到')
  if (empty > 0) notes.push(`${engine} 在 ${name} 上有 ${empty} / ${samples.length} 题一条都没给`)
  if (left > 0) notes.push(`${engine} 有 ${left} 条不收`)
  for (const h of ['dev', 'held', 'both']) {
    if (!halves.has(h) || (h === 'both' && halves.size < 3)) continue
    const done = halves.get(h).done()
    const params = { engine, half: h, ...(name === 'zh-state' ? {} : { k: set.k }), ...(every > 1 ? { every } : {}) }
    for (const s of done) book.quality(`${name}.${s.name}`, TITLES[s.name], { value: s.value, n: s.n, floor: every > 1 ? 0 : FLOORS[engine]?.[name]?.[h]?.[s.name] ?? 0 }, params)
    lines.push({ name, engine, h, done })
  }
  book.speed(`${name}.search`, '翻一次', samples, { engine, ...(every > 1 ? { every } : {}) })
}

for (const name of setNames) {
  if (!`${name}.`.startsWith(o.only) && !o.only.startsWith(`${name}.`)) continue
  let worlds
  try { worlds = SETS[name].load(o.data) } catch (e) { broken.push(`${name} 的题读不了：${e.message}`); continue }
  const gone = dropGone(worlds, SETS[name].bySession)
  if (gone > 0) notes.push(`${name} 有 ${gone} 处答案指到库里没有的条目，没算`)
  worlds = worlds.filter((w) => !o.half || w.half === o.half)
  for (const engine of engineNames) {
    // 一个引擎跑坏了，别的照跑，跑完的照样给
    try { await measure(name, worlds, engine, await ENGINES[engine].open(o)) } catch (e) { broken.push(`${engine} 跑 ${name}：${e.stack ?? e}`) }
  }
}
if (book.results.length === 0) fail(broken.length > 0 ? broken.join('\n') : `没有一条跑到。--only 认的开头：${Object.keys(SETS).join('、')}`)

const report = makeReport(book.results, { repo: 'fish-sessionless', cwd: HERE, mode: book.mode })
const bad = validate(report)
if (bad.length > 0) fail(`结果的样子不对：${bad.join('；')}`)

const HALF = { dev: '调参那半', held: '留着的那半', both: '合起来' }
for (const name of new Set(lines.map((l) => l.name))) {
  const mine = lines.filter((l) => l.name === name)
  const cols = Object.keys(TITLES).filter((c) => mine.some((l) => l.done.some((d) => d.name === c)))
  const ms = (e) => { const r = book.results.find((x) => x.id === `${name}.search` && x.params.engine === e); return r ? String(r.p50) : '' }
  console.log(`\n${SETS[name].title}${name === 'zh-state' ? '' : `，看头 ${SETS[name].k} 条`}`)
  console.log(grid(['引擎', '哪一半', '题数', ...cols.map((c) => TITLES[c]), '翻一次（毫秒）'],
    mine.map((l) => [l.engine, HALF[l.h], String(Math.max(...l.done.map((d) => d.n))), ...cols.map((c) => l.done.find((d) => d.name === c)?.value.toFixed(1) ?? ''), ms(l.engine)]), [2, ...cols.map((_, i) => i + 3), cols.length + 3]))
}
if (notes.length > 0) console.log(`\n${notes.join('\n')}`)

const save = (file) => { writeFileSync(file, JSON.stringify(report, null, 1) + '\n'); console.error(`存到 ${file}`) }
if (o.json) save(o.json)
let diff
if (base) {
  // 只和这次跑了的题、引擎、那一半比
  const ran = new Set(book.results.map((r) => `${r.id.split('.')[0]} ${r.params.engine} ${r.params.half ?? ''}`))
  diff = compare({ ...base, results: base.results.filter((r) => r.id.startsWith(o.only) && ran.has(`${r.id.split('.')[0]} ${r.params.engine} ${r.params.half ?? ''}`)) }, report)
  console.log('\n' + compareTable(diff, base))
}
if (o['write-baseline'] && broken.length === 0) save(BASELINE)
const { wrong, slow } = verdict(report, diff)
if (slow.length > 0) console.log(`\n留意（不算失败）：${slow.join('、')}`)
if (wrong.length > 0) { console.log(`\n不行：${wrong.join('、')}`); process.exitCode = 1 }
if (broken.length > 0) { console.error(`\n没跑成：\n${broken.join('\n')}`); process.exitCode = 2 }
