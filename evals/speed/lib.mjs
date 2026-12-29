// 跑分用的小工具：计时、分位数、结果的样子（mochi-bench/1）、存、比、画表。只用 Node 自带的模块。
import { execFileSync } from 'node:child_process'
import { cpus, platform, release } from 'node:os'

export const SCHEMA = 'mochi-bench/1'
export const MODES = ['smoke', 'default', 'full']

/** 分位数取排好以后的那一个，不插值：次数少的时候 p95 就是最慢的那次 */
const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]
const round = (x) => (Math.abs(x) >= 100 ? Math.round(x * 10) / 10 : Math.round(x * 1000) / 1000)

export function summarize(samples) {
  const s = [...samples].sort((a, b) => a - b)
  return { n: s.length, p50: round(at(s, 0.5)), p95: round(at(s, 0.95)), min: round(s[0]) }
}

/** 先白跑 warm 次再计 n 次。before 每次都在计时外面跑，它的结果交给 fn */
export async function time(n, fn, { warm = 1, before } = {}) {
  const samples = []
  for (let i = -warm; i < n; i++) {
    const given = await before?.(i)
    const t0 = performance.now()
    await fn(given, i)
    const ms = performance.now() - t0
    if (i >= 0) samples.push(ms)
  }
  return samples
}

/** 一个区的记分本：wants 看 --only 要不要跑，speed / quality 记一条 */
export function recorder({ mode, only = '' }) {
  const results = []
  const add = (r) => { if (r.id.startsWith(only)) results.push(r) }
  return {
    mode,
    results,
    wants: (...ids) => ids.some((id) => id.startsWith(only)),
    /** 三档各取一个值 */
    size: (smoke, normal, full = normal) => ({ smoke, default: normal, full })[mode],
    /** samples 是一串毫秒；只有一个数的写 { value } */
    speed(id, title, samples, params = {}, { unit = 'ms', better = 'lower' } = {}) {
      const nums = Array.isArray(samples) ? summarize(samples) : { n: 1, value: round(samples.value) }
      add({ id, title, kind: 'speed', unit, better, ...nums, params })
    },
    quality(id, title, { value, n, floor, unit = '%', better = 'higher' }, params = {}) {
      add({ id, title, kind: 'quality', unit, better, value: round(value), n, floor, params })
    },
  }
}

// ---------------------------------------------------------------- 结果的样子

const git = (args, cwd) => {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return '' }
}

export function makeReport(results, { repo, cwd, mode }) {
  return {
    schema: SCHEMA, repo, commit: git(['rev-parse', 'HEAD'], cwd), dirty: git(['status', '--porcelain'], cwd) !== '', date: new Date().toISOString(),
    env: { runtime: `node ${process.version}`, cpu: cpus()[0]?.model.trim() ?? '', cores: cpus().length, os: `${platform()} ${release()}` },
    mode, results,
  }
}

const num = (x) => typeof x === 'number' && Number.isFinite(x)
const str = (x) => typeof x === 'string' && x !== ''
const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
/** 同一条：id 和 params 都一样 */
export const keyOf = (r) => r.id + ' ' + JSON.stringify(Object.entries(r.params).sort(([a], [b]) => (a < b ? -1 : 1)))

/** 回不对的地方；空的就是对的 */
export function validate(report) {
  const bad = []
  const must = (ok, what) => { if (!ok) bad.push(what) }
  if (!obj(report)) return ['不是对象']
  must(report.schema === SCHEMA, `schema 要是 ${SCHEMA}`)
  for (const k of ['repo', 'date']) must(str(report[k]), `${k} 要有字`)
  must(typeof report.commit === 'string', 'commit 要是字')
  must(typeof report.dirty === 'boolean', 'dirty 要是 true / false')
  must(MODES.includes(report.mode), 'mode 不认识')
  must(obj(report.env) && ['runtime', 'cpu', 'os'].every((k) => typeof report.env[k] === 'string') && num(report.env.cores), 'env 不全')
  must(Array.isArray(report.results) && report.results.length > 0, 'results 是空的')
  const seen = new Set()
  for (const r of Array.isArray(report.results) ? report.results : []) {
    const id = r?.id ?? '（没有 id）'
    must(/^[a-z0-9-]+\.[a-z0-9-]+$/.test(id), `${id}: id 要写成 区.名字`)
    must(str(r.title), `${id}: 没有 title`)
    must(r.kind === 'speed' || r.kind === 'quality', `${id}: kind 不认识`)
    must(str(r.unit), `${id}: 没有 unit`)
    must(r.better === 'lower' || r.better === 'higher', `${id}: better 不认识`)
    must(Number.isInteger(r.n) && r.n > 0, `${id}: n 要是正整数`)
    must(obj(r.params), `${id}: 没有 params`)
    must(num(r.value) || (r.kind === 'speed' && ['p50', 'p95', 'min'].every((k) => num(r[k]))), `${id}: 没有数`)
    must(r.kind !== 'quality' || num(r.floor), `${id}: 没有 floor`)
    if (!obj(r.params)) continue
    must(!seen.has(keyOf(r)), `${id}: 同一条记了两次`)
    seen.add(keyOf(r))
  }
  return bad
}

/** 质量过没过底线。better 是 lower 的（漏了几条这种），floor 就是最多许几条 */
export const belowFloor = (r) => r.kind === 'quality' && (r.better === 'lower' ? r.value > r.floor : r.value < r.floor)

// ---------------------------------------------------------------- 比

const REL = 0.3
/** 绝对值差这么点不算慢：机器一忙，几毫秒的数就会跳 */
const NOISE = { ms: 1, 次: 2 }
export const main = (r) => r.value ?? r.p50

/** 和存着的那份比。quality 低一点就算变差；speed 要相对、绝对两样都超了才算 */
export function compare(base, now, { margin = REL } = {}) {
  const envDiff = Object.keys(now.env).filter((k) => now.env[k] !== base.env?.[k])
  const old = new Map(base.results.map((r) => [keyOf(r), r]))
  const rows = []
  for (const r of now.results) {
    const b = old.get(keyOf(r))
    old.delete(keyOf(r))
    if (!b) { rows.push({ r, state: 'new' }); continue }
    const moved = (was, is) => {
      const worse = r.better === 'lower' ? is - was : was - is
      const far = r.kind === 'quality' ? worse !== 0 : Math.abs(worse) > margin * Math.abs(was) && Math.abs(worse) > (NOISE[r.unit] ?? 0)
      return !far ? 'same' : worse > 0 ? 'worse' : 'better'
    }
    let state = moved(main(b), main(r))
    // 别的活抢 CPU 时，中间那次会慢，最快那次不大动；代码真慢了，两个都动
    if (r.min !== undefined && b.min !== undefined && moved(b.min, r.min) !== state) state = 'same'
    rows.push({ r, b, state })
  }
  return { envDiff, rows, gone: [...old.values()] }
}

/** wrong 里有东西就不算过。快慢平时只提一句；要严的话，也得是同一台机器，换了机器没法比 */
export function verdict(now, diff, strictSpeed = false) {
  // 同一个 id 几种条件都差了，只说一次；细的看表
  const names = (rows, why) => [...new Set(rows.map((r) => `${r.id} ${why}`))]
  const worse = (kind) => (diff?.rows ?? []).filter((x) => x.state === 'worse' && x.r.kind === kind).map((x) => x.r)
  const wrong = [...names(now.results.filter(belowFloor), '没过底线'), ...names(worse('quality'), '比以前差')]
  const slow = names(worse('speed'), '比以前慢')
  return strictSpeed && diff?.envDiff.length === 0 ? { wrong: [...wrong, ...slow], slow: [] } : { wrong, slow }
}

// ---------------------------------------------------------------- 画表

/** 中文字占两格 */
const width = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 2 : 1), 0)
const pad = (s, w, right) => (right ? ' '.repeat(Math.max(0, w - width(s))) + s : s + ' '.repeat(Math.max(0, w - width(s))))
const show = (x) => (x === undefined ? '' : String(x))
const paramText = (p) => Object.entries(p).map(([k, v]) => `${k}=${v}`).join(' ')

export function grid(head, rows, right = []) {
  const w = head.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i]))))
  const line = (cells) => cells.map((c, i) => pad(c, w[i], right.includes(i))).join('  ').trimEnd()
  return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n')
}

export function table(results) {
  const speed = results.filter((r) => r.kind === 'speed')
  const quality = results.filter((r) => r.kind === 'quality')
  const out = []
  if (speed.length > 0) {
    out.push('快慢和大小', grid(['id', '测什么', '条件', 'p50', 'p95', '最快', '单位', '次数'],
      speed.map((r) => [r.id, r.title, paramText(r.params), show(main(r)), show(r.p95), show(r.min), r.unit, show(r.n)]), [3, 4, 5, 7]), '')
  }
  if (quality.length > 0) {
    out.push('对不对', grid(['id', '测什么', '条件', '结果', '底线', '单位', '题数', ''],
      quality.map((r) => [r.id, r.title, paramText(r.params), show(r.value), show(r.floor), r.unit, show(r.n), belowFloor(r) ? '没过' : '']), [3, 4, 6]), '')
  }
  return out.join('\n')
}

export function compareTable({ envDiff, rows, gone }, base) {
  const out = []
  if (envDiff.length > 0) out.push(`注意：和存着的那份不是同一个环境（${envDiff.join('、')} 不一样），快慢只能当参考。`, '')
  const word = { worse: '变差', better: '变好', same: '', new: '新的' }
  out.push(`和 ${base.date.slice(0, 10)} 的 ${base.commit.slice(0, 7)} 比`, grid(['id', '条件', '以前', '现在', '单位', '变化', ''],
    rows.map(({ r, b, state }) => [r.id, paramText(r.params), show(b && main(b)), show(main(r)), r.unit,
      b && main(b) !== 0 ? `${main(r) >= main(b) ? '+' : ''}${Math.round((main(r) / main(b) - 1) * 100)}%` : '', word[state]]), [2, 3, 5]))
  if (gone.length > 0) out.push(`这次没跑：${gone.map((r) => r.id + (Object.keys(r.params).length ? `（${paramText(r.params)}）` : '')).join('、')}`)
  return out.join('\n')
}
