#!/usr/bin/env node
// 整套记性考试：几种装法各过六天一样的日子，再考一样的四十八道题。
// 不给 --key-stdin 就用假模型，不花钱、不出网（装 DSH 和插件要连 npm）。用法见 README.md。
import { createHash } from 'node:crypto'
import { existsSync, fstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { grid, makeReport, table, validate } from '../speed/lib.mjs'
import { fake } from './lib/fake.mjs'
import { Gateway } from './lib/gateway.mjs'
import { Home, Kit, readJson } from './lib/host.mjs'
import { BLOCK, Meter, PRICES, cost } from './lib/meter.mjs'
import { MARK } from './lib/probe.mjs'
import { blind, tables } from './lib/score.mjs'
import { FROM, SETS } from './lib/sets.mjs'
import { Halt, runSet } from './lib/stand.mjs'
import { TYPES, makeWorld } from './lib/world.mjs'

const HERE = import.meta.dirname
const { values: o } = parseArgs({ options: {
  sets: { type: 'string', default: 'bare,fish,full,full-cjk' }, 'set-file': { type: 'string', multiple: true, default: [] }, from: { type: 'string', multiple: true, default: [] },
  half: { type: 'string', default: 'dev' }, seed: { type: 'string', default: '1' }, window: { type: 'string', default: '64000' }, batch: { type: 'string', default: '8' }, smoke: { type: 'boolean', default: false },
  api: { type: 'string', default: 'deepseek' }, 'base-url': { type: 'string' }, model: { type: 'string', default: 'deepseek-flash' }, 'key-stdin': { type: 'boolean', default: false },
  'max-usd': { type: 'string' }, 'max-requests': { type: 'string' }, 'price-hit': { type: 'string' }, 'price-miss': { type: 'string' }, 'price-out': { type: 'string' },
  out: { type: 'string' }, resume: { type: 'boolean', default: false }, estimate: { type: 'boolean', default: false }, dsh: { type: 'string', default: '0.4.0-rc.2' }, jobs: { type: 'string', default: '2' }, think: { type: 'string', default: '500' },
} })
const quit = (why) => { console.error(why); process.exit(2) }
if (process.platform !== 'linux') quit('只能在 Linux 上跑：收拾留下的进程要看 /proc')

const number = (name) => o[name] === undefined ? undefined : Number.isFinite(Number(o[name])) ? Number(o[name]) : quit(`--${name} 要是个数`)
const known = PRICES[o.model] ?? PRICES['deepseek-flash']
const price = { miss: number('price-miss') ?? known.miss, hit: number('price-hit') ?? known.hit, out: number('price-out') ?? known.out }
const real = o['key-stdin']
// 光 DSH 有终端，环境变量它从 /proc/*/environ 里翻得到，删了也还在；用 < 接进来的文件从 /proc/*/fd/0 又能从头读。管道读过就没了
if (real && (process.stdin.isTTY || fstatSync(0).isFile())) quit('密钥用管道递进来：cat 放密钥的文件 | node evals/whole-exam/run.mjs --key-stdin …')
const key = real ? readFileSync(0, 'utf8').trim() : undefined
if (real && !key) quit('管道里没有密钥')
if (real && !o.out) quit('接真模型要用 --out 写明结果放哪：录好的回答是花钱买的，别放在会被清掉的临时目录里')
if (real && (!o['max-usd'] || !o['max-requests'])) quit('接真模型要给 --max-usd 和 --max-requests，到了就停')
if (real && !PRICES[o.model] && price.miss === known.miss && !o['price-miss']) quit(`不知道 ${o.model} 的价，用 --price-miss、--price-hit、--price-out 写上，每百万 token 多少美元`)
if (real && o.estimate) quit('--estimate 是拿假模型算的，别和 --key-stdin 一起给')
if (!['deepseek', 'openai-completions'].includes(o.api)) quit('--api 只认 deepseek 和 openai-completions')
if (!['dev', 'held'].includes(o.half)) quit('--half 只认 dev 和 held')

const sets = { ...SETS }
for (const f of o['set-file']) Object.assign(sets, JSON.parse(readFileSync(f, 'utf8')))
const ids = o.smoke && !process.argv.some((a) => a.startsWith('--sets')) ? ['bare', 'full'] : o.sets.split(',')
for (const id of ids) if (!sets[id]) quit(`没有 ${id} 这种装法。有的：${Object.keys(sets).join('、')}`)
const from = { ...FROM }
for (const f of o.from) { const i = f.indexOf('='); const v = f.slice(i + 1); from[f.slice(0, i)] = existsSync(v) ? resolve(v) : v }

const world = makeWorld({ half: o.half, seed: number('seed'), tiny: o.smoke })
// 不放在仓库里：privacy-scan 会把整个目录树都扫一遍
const out = resolve(o.out ?? join(tmpdir(), 'whole-exam', o.smoke ? 'smoke' : 'dry'))
// 她住的家和装好的 DSH 另放，路径里看不出是考试：有终端的那种装法看得见自己在哪儿
const nest = (id) => join(tmpdir(), 'dsh-homes', createHash('sha256').update(out + '\n' + id).digest('hex').slice(0, 12))
mkdirSync(out, { recursive: true })
// 接着跑，得是同一份考卷、同一个模型
const paper = { half: o.half, seed: o.seed, smoke: o.smoke, window: number('window'), batch: number('batch'), api: o.api, model: real ? o.model : `假模型（当作 ${o.model}）`, dsh: o.dsh }
const before = readJson(join(out, 'paper.json'))
if (o.resume && before && JSON.stringify(before) !== JSON.stringify(paper)) quit(`${out} 里那次的条件不一样，不能接着跑：${JSON.stringify(before)}`)
if (!o.resume && real && existsSync(join(out, 'journal.jsonl'))) quit(`${out} 里已经有一次真跑。接着跑加 --resume，重新跑换个 --out`)
writeFileSync(join(out, 'paper.json'), JSON.stringify(paper))
if (!o.resume) writeFileSync(join(out, 'journal.jsonl'), '')

const meter = new Meter({ price, maxUsd: number('max-usd'), maxRequests: number('max-requests') })
const base = o['base-url'] ?? (o.api === 'deepseek' ? 'https://api.deepseek.com/anthropic' : 'https://api.deepseek.com/v1')
// 考卷、别的装法的回答、探针的记录：她的请求里出现这些字，就是翻到了不该看的
const forbid = [out, 'whole-exam', '"rubric":', '"proxied":', MARK]
const gateway = await new Gateway({ upstream: real ? { url: base, key } : { fake: (asked, tag) => fake(asked, tag, number('think')) }, meter, journal: join(out, 'journal.jsonl'), resume: o.resume, model: o.model, forbid }).listen()
for (const id of ids) gateway.homes.set(id, basename(nest(id)))
// 接着跑要用同一版插件：npm 上的 latest 可能已经换了
const pinned = o.resume ? readJson(join(out, 'versions.json')) ?? {} : {}
for (const [k, v] of Object.entries(from)) { const name = /^(@?[^@]+)@latest$/.exec(v)?.[1]; if (pinned[name]) from[k] = `${name}@${pinned[name]}` }
const kit = new Kit({ work: join(tmpdir(), 'dsh-kit'), dsh: o.dsh, from })
const leave = async (why, code) => { gateway.stopped ??= why; await Promise.allSettled([...Home.live].map((h) => h.stop())); console.log(`${why}。加 --resume 接着跑`); process.exit(code) }
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => leave('停了', 130))
for (const e of ['uncaughtException', 'unhandledRejection']) process.once(e, (err) => { console.error(err); leave('自己出错停了', 1) })
const say = (line) => console.log(`${new Date().toTimeString().slice(0, 8)} ${line}`)
const t0 = Date.now()
const done = {}
const failed = {}
let halt
try {
  await kit.ready()
  // 先把包一个一个打好，几种装法并着装时不会抢同一份
  for (const p of new Set(ids.flatMap((id) => sets[id].plugins))) await kit.spec(p)
  const moved = Object.entries(kit.versions).filter(([k, v]) => (pinned[k] ?? v) !== v)
  if (moved.length) quit(`版本和上次不一样，几种装法就比不了了：${moved.map(([k, v]) => `${k} ${pinned[k]} → ${v}`).join('，')}`)
  writeFileSync(join(out, 'versions.json'), JSON.stringify({ ...pinned, ...kit.versions }, null, 1))
  say(`DSH ${kit.versions.dsh}，Node ${process.version}，${world.messages.length} 句话，${world.questions.length} 道题，${ids.join('、')}`)
  const queue = [...ids]
  await Promise.all(Array.from({ length: Math.min(number('jobs'), 2) }, async () => {
    for (let id; !halt && (id = queue.shift());) {
      try {
        done[id] = await runSet({ kit, id, set: sets[id], dir: join(out, id), run: nest(id), gateway, world, model: { api: o.api, name: o.model }, window: number('window'), batch: number('batch'), resume: o.resume, say })
      } catch (err) {
        if (err instanceof Halt) halt = err.message
        failed[id] = String(err?.message ?? err).slice(0, 1500)
        say(`${id} 停了：${failed[id]}`)
      }
    }
  }))
} finally { gateway.close() }

// ---------------------------------------------------------------- 结果

const rows = Object.values(done).flatMap((d) => d.answers)
const of = (id) => gateway.rows.filter((r) => r.tag.startsWith(id + '.') && r.status === 200)
/** 假模型话少，说的字按两倍算；想的字它每次照 --think 写，原样算 */
const spend = (id) => {
  const mine = of(id)
  const sum = (k) => mine.reduce((n, r) => n + r.usage[k], 0)
  return { requests: mine.length, hit: sum('hit'), miss: sum('miss'), out: real ? sum('out') : sum('out') * 2 - mine.reduce((n, r) => n + (r.think ?? 0), 0) }
}
/** 真花的按每一问当时的价加起来，忙时翻的倍算在里面 */
const paid = (id) => real ? of(id).reduce((n, r) => n + r.usd, 0) : cost(spend(id), price)
const finished = ids.filter((id) => done[id])
if (finished.length) {
  const results = []
  const quality = (id, title, value, n, set, unit = '%') => { if (n) results.push({ id: `whole-exam.${id}`, title, kind: 'quality', unit, better: 'higher', value: Math.round(value * 1000) / 1000, n, floor: 0, params: { set, half: o.half } }) }
  for (const id of finished) {
    const mine = done[id].answers
    const share = (list, f) => list.filter(f).length / Math.max(1, list.length) * 100
    quality('right', '答对几成（机器判的）', share(mine, (x) => x.auto), mine.length, id)
    for (const t of Object.keys(TYPES)) { const some = mine.filter((x) => x.type === t); quality(`right-${t}`, TYPES[t], share(some, (x) => x.auto), some.length, id) }
    const told = mine.filter((x) => x.visible !== null)
    quality('visible', '问的时候原话还在眼前几成', told.reduce((n, x) => n + x.visible, 0) / Math.max(1, told.length) * 100, told.length, id)
    const gone = told.filter((x) => !x.answerVisible)
    quality('right-gone', '不在眼前的，答对几成', share(gone, (x) => x.auto), gone.length, id)
    const n = (nid, title, value, unit) => results.push({ id: `whole-exam.${nid}`, title, kind: 'speed', unit, better: 'lower', n: 1, value: Math.round(value * 10000) / 10000, params: { set: id, half: o.half } })
    const s = spend(id)
    n('folds', '六天里折了几次', done[id].state.folds.times, '次')
    n('requests', '问了模型几次', s.requests, '次')
    n('usd', real ? '花了多少' : '真跑估计要花多少', paid(id), '美元')
    n('answer-seconds', '每题平均几秒', mine.reduce((a, x) => a + x.seconds, 0) / Math.max(1, mine.length), '秒')
  }
  const report = { ...makeReport(results, { repo: 'fish-sessionless', cwd: HERE, mode: o.smoke ? 'smoke' : 'default' }), paper, versions: kit.versions }
  const wrong = validate(report)
  if (wrong.length) quit('结果的样子不对：' + wrong.join('；'))
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1) + '\n')
  writeFileSync(join(out, 'answers.jsonl'), rows.map((x) => JSON.stringify(x)).join('\n') + '\n')
  const { papers, key: who } = blind(rows, number('seed'))
  writeFileSync(join(out, 'blind.jsonl'), papers.map((x) => JSON.stringify(x)).join('\n') + '\n')
  writeFileSync(join(out, 'blind-key.json'), JSON.stringify(who, null, 1) + '\n')

  const t = tables(rows, TYPES)
  console.log(`\n机器判的，没经评卷人看过${real ? '' : '。模型是假的，对几成没有意义，只看路通不通'}\n`)
  console.log(grid(t.main[0], t.main.slice(1).map((r) => r.map(String))) + '\n\n' + grid(t.kinds[0], t.kinds.slice(1)) + '\n')
  console.log(grid(['装法', 'DSH 自己压', '她用 compress 折', '压缩代理替她折', '夜里写了日记', '做了梦', '没说完整的轮次', '写到上限被截的', '问的话被折掉的', '从头再来的次数'], finished.map((id) => { const s = done[id].state; return [id, `${s.folds.dsh}`, `${s.folds.compress}`, `${s.folds.proxy}`, `${s.nights.filter((n) => n.diary).length}/${s.nights.length}`, `${s.nights.filter((n) => n.dream).length}/${s.nights.length}`, `${s.failures.length}`, `${of(id).filter((r) => r.cut).length}`, `${done[id].answers.filter((x) => x.lost).length}`, `${s.again ?? 0}`] })))
  const signs = finished.flatMap((id) => Object.entries(done[id].state.signs).map(([name, x]) => [id, name, x.tools ?? '—', x.via === undefined ? '—' : `${x.via} 次都经过它`, x.lines === undefined ? '—' : `${x.lines} 行`]))
  if (signs.length) console.log('\n装上的在不在干活（有一个不在，那种装法就不出成绩）\n' + grid(['装法', '插件', '工具在她手上', '问模型时', '它自己的账'], signs))
  const doubt = rows.filter((x) => x.doubt)
  if (doubt.length) console.log(`\n机器拿不准的有 ${doubt.length} 道，answers.jsonl 里 doubt 是 true：${doubt.map((x) => `${x.set}/${x.qid}`).slice(0, 40).join('、')}`)
  const used = {}
  for (const x of rows) for (const n of x.tools) (used[x.set] ??= {})[n] = (used[x.set]?.[n] ?? 0) + 1
  console.log('\n答题时用的工具：' + finished.map((id) => `${id} ${Object.entries(used[id] ?? {}).map(([k, v]) => `${k}×${v}`).join(' ') || '没用'}`).join('；'))

  const money = (n) => '$' + n.toFixed(3)
  const cells = finished.map((id) => { const s = spend(id); return [id, s.requests, s.hit, s.miss, s.out, Math.round(s.out / Math.max(1, s.requests)), ...real ? [money(paid(id))] : [money(cost(s, PRICES['deepseek-flash'])), money(cost(s, PRICES['deepseek-v4-pro']))]].map(String) })
  console.log(`\n${real ? '花了多少' : '真跑估计要花多少'}\n` + grid(['装法', '问几次', '命中缓存', '没命中', '输出', '平均每问输出', ...real ? ['美元'] : ['flash', 'v4-pro']], cells, [1, 2, 3, 4, 5, 6, 7]))
  if (real) console.log(`一共花了 ${money(meter.usd)}，问了 ${meter.requests} 次，断了重来的也算在里面`)
  else console.log(`按这次真的发出去的请求算：中文一个字 0.6 token，别的 0.3；缓存 = 和前面 12 次请求比，最长的相同开头，按 ${BLOCK} token 一块取整；输出 = 假模型写的字两倍，加上它每次想的 ${o.think} 个字；想过的字 DSH 以后每次都带上，也算在输入里。\n真模型想多少、翻几次都说不准，按 0.6 到 3 倍留余地；世界时工作日 1–4 点、6–10 点再翻一倍。`)
}
// 想过的字也占窗口。想得长的话，64000 里装着压缩代理的那几种会一直在折，折得把刚问的话都折掉，考的就是窗口不是记性了
if (finished.length) {
  const wordy = finished.map((id) => [id, Math.round(spend(id).out / Math.max(1, spend(id).requests))]).filter(([, n]) => n > 600)
  if (wordy.length && number('window') <= 64_000) console.log(`\n${wordy.map(([id]) => id).join('、')} 平均每问输出超过 600 token，64000 的窗口嫌小，换 --window 128000 再跑更像真用`)
}
if (kit.versions && Object.keys(kit.versions).length) console.log('\n版本：' + Object.entries(kit.versions).map(([k, v]) => `${k} ${v}`).join('，'))
for (const id of ids.filter((x) => failed[x])) console.log(`${id} 没有成绩：${failed[id].split('\n')[0]}`)
console.log(`一共 ${Math.round((Date.now() - t0) / 60_000)} 分钟，东西在 ${out}`)
if (halt) console.log(`停在半路：${halt}。加 --resume 接着跑，过完的不再花钱`)
process.exit(Object.keys(failed).length ? (halt ? 3 : 1) : 0)
