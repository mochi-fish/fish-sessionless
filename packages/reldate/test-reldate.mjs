// test-reldate.mjs — reldate.mjs 的测试：共用用例表 + 性质 + 纯 + 进程时区无关 + 病态输入的速度。
//
// 用法：
//   node test-reldate.mjs
// 选项：--no-children（不起子进程查进程时区）、--no-perf（不跑速度）。
// 环境变量：RELDATE_PERF_MS（50 万字的上限，默认 1000）、RELDATE_PERF50K_MS（5 万字的上限，默认 50；目标 20）。
// 看 PASS / FAIL 行；有失败退出码 1。只用合成文字。
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import {
  RELDATE_VERSION, RELDATE_LEGEND, RELDATE_SKIP_KEYS, localParts, resolveAnchor, findRelDates, annotateText,
  annotateWindow, stripRelDates, pinClock,
} from './reldate.mjs'
import { anchorFromRow } from './anchor-from-row.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
for (const live of ['.dsh', '.dsh-fish', '.dsh-fish-ledger', 'onebot-archive']) {
  const lp = resolve(homedir(), live)
  if (HERE === lp || HERE.startsWith(lp + '/') || HERE.startsWith(lp + '\\')) {
    throw new Error(`refusing to run inside live directory: ${lp}`)
  }
}
const args = new Set(process.argv.slice(2))
const CHILD = args.has('--emit-digest')
const CASES = JSON.parse(readFileSync(join(HERE, 'reldate-cases.json'), 'utf8'))
const LOCAL_CASES = CASES.localParts ?? CASES['local']
const TZ0 = CASES.tzOffsetMin

let pass = 0
let fail = 0
const say = (...a) => { if (!CHILD) console.log(...a) }
const ok = (id, cond, detail = '') => {
  if (cond) { pass++; say('PASS', id) } else { fail++; console.log('FAIL', id, detail) }
  return cond
}
const J = (x) => JSON.stringify(x)

// 'YYYY-MM-DD HH:MM'（当地墙钟）→ 毫秒
function localMs (str, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(str)
  if (!m) throw new Error('bad local time ' + str)
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - tz * 60000
}
const fmtLocal = (ms, tz) => { const p = localParts(ms, tz); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')} ${String(p.hh).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}` }
// 行用例里的 {ms:YYYY-MM-DD HH:MM} 占位
function subMs (v) {
  if (typeof v === 'string') {
    const whole = /^\{ms:([^}]+)\}$/.exec(v)
    if (whole) return localMs(whole[1], TZ0)
    return v.replace(/\{ms:([^}]+)\}/g, (_, t) => String(localMs(t, TZ0)))
  }
  if (Array.isArray(v)) return v.map(subMs)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, subMs(x)]))
  return v
}
function anchorOf (c) {
  const tz = c.tz ?? TZ0
  if ('anchor' in c) return c.anchor
  if ('atMs' in c) return { at: c.atMs }
  if (c.lo) return { lo: localMs(c.lo, tz), hi: localMs(c.hi, tz) }
  return { at: localMs(c.at ?? CASES.defaultAt, tz) }
}
const optsOf = (c) => ({ ...(c.opts ?? {}), tzOffsetMin: c.tz ?? TZ0 })
const skipKeys = (c) => (c.skip === undefined ? [] : Array.isArray(c.skip) ? c.skip : [c.skip])

function checkResult (id, c, r) {
  const errs = []
  if (r.text !== c.want) errs.push(`want ${J(c.want)} got ${J(r.text)}`)
  for (const k of skipKeys(c)) if (!(r.skips[k] >= 1)) errs.push(`skip ${k} missing, skips ${J(r.skips)}`)
  if (c.none && (r.hits.length || Object.keys(r.skips).length)) errs.push(`expected no candidate, got hits ${r.hits.length} skips ${J(r.skips)}`)
  if (c.hits !== undefined && r.hits.length !== c.hits) errs.push(`hits ${r.hits.length} != ${c.hits}`)
  for (const k of Object.keys(r.skips)) if (!RELDATE_SKIP_KEYS.includes(k)) errs.push(`unknown skip key ${k}`)
  return ok(id, !errs.length, errs.join('; '))
}

// 跑完全部用例，回每条的输出（子进程用它出摘要）
function runAll ({ check }) {
  const outs = []
  for (const c of CASES.annotate) {
    const r = annotateText(c.text, anchorOf(c), optsOf(c))
    outs.push(c.id, r.text, J(r.skips), J(r.hits))
    if (check) checkResult(c.id, c, r)
  }
  for (const c of CASES.window) {
    const r = annotateWindow(c.text, c.win[0], c.win[1], anchorOf(c), optsOf(c))
    outs.push(c.id, r.text, J(r.skips))
    if (check) checkResult(c.id, c, r)
  }
  for (const c of CASES.pin) {
    const got = pinClock(localMs(c.ref, TZ0), c.hh, c.mm, TZ0, c.maxBackMin ?? 360)
    outs.push(c.id, String(got))
    if (check) {
      const want = c.want === null ? null : localMs(c.want, TZ0)
      ok(c.id, got === want, `want ${c.want} got ${got === null ? null : fmtLocal(got, TZ0)}`)
    }
  }
  for (const c0 of CASES.row) {
    const c = subMs(c0)
    const anchor = anchorFromRow(c.row, { text: c.text, pairedDshRow: c.paired, tzOffsetMin: c.noTz ? undefined : TZ0 })
    const r = annotateText(c.text, anchor, { tzOffsetMin: TZ0 })
    outs.push(c.id, J(anchor), r.text)
    if (check) {
      const wantAt = c.wantAt === null ? null : localMs(c.wantAt, TZ0)
      const gotAt = anchor ? anchor.at : null
      ok(`${c.id}:anchor`, gotAt === wantAt, `want ${c.wantAt} got ${gotAt === null ? null : fmtLocal(gotAt, TZ0)}`)
      ok(`${c.id}:text`, r.text === c.want, `want ${J(c.want)} got ${J(r.text)}`)
    }
  }
  for (const c of LOCAL_CASES) {
    const tz = c.tz ?? TZ0
    const p = localParts(localMs(c.at, tz), tz)
    outs.push(c.id, J(p))
    if (check) ok(c.id, Object.entries(c.want).every(([k, v]) => p[k] === v), `want ${J(c.want)} got ${J(p)}`)
  }
  for (const c of CASES.resolve) {
    const r = resolveAnchor(anchorOf(c), TZ0)
    outs.push(c.id, J(r))
    if (check) ok(c.id, c.want === null ? r === null : (r !== null && Object.entries(c.want).every(([k, v]) => r[k] === v)), `want ${J(c.want)} got ${J(r)}`)
  }
  for (const c of CASES.strip) {
    const got = stripRelDates(c.text)
    outs.push(c.id, got)
    if (check) ok(c.id, got === c.want, `want ${J(c.want)} got ${J(got)}`)
  }
  return outs
}
const digestOf = (outs) => createHash('sha256').update(outs.join('\u0000'), 'utf8').digest('hex')

if (CHILD) {
  // 子进程：只出摘要（父进程比不同进程时区、语言环境下是否逐字节相同）
  process.stdout.write(digestOf(runAll({ check: false })) + '\n')
  process.exit(0)
}

console.log(`reldate ${RELDATE_VERSION} · ${CASES.annotate.length} annotate + ${CASES.window.length} window + ${CASES.pin.length} pin + ${CASES.row.length} row + ${LOCAL_CASES.length} local + ${CASES.resolve.length} resolve + ${CASES.strip.length} strip`)

// ── 0. sha：桥和 fork 的拷贝靠它核
{
  const sha = createHash('sha256').update(readFileSync(join(HERE, 'reldate.mjs'))).digest('hex')
  let rec = ''
  try { rec = readFileSync(join(HERE, 'reldate.sha256'), 'utf8').trim().split(/\s+/)[0] } catch { /* 没有 */ }
  ok('sha256-record', rec === sha, `reldate.sha256 记的是 ${rec || '（没有）'}，文件是 ${sha}`)
  ok('legend-no-he', !/他/.test(RELDATE_LEGEND), '图例里不能有「他」')
}

// ── 1. 用例
const outs1 = runAll({ check: true })

// ── 2. 性质：幂等、能去掉、findRelDates 和 annotateText 一致、注记只插在匹配末尾
let propBad = 0
const propCheck = (label, text, anchor, opts) => {
  const once = annotateText(text, anchor, opts)
  const twice = annotateText(once.text, anchor, opts)
  const errs = []
  if (twice.text !== once.text) errs.push('not idempotent')
  if (stripRelDates(once.text) !== stripRelDates(text)) errs.push('strip mismatch')
  const f = findRelDates(text, anchor, opts)
  if (J(f.hits) !== J(once.hits) || J(f.skips) !== J(once.skips)) errs.push('findRelDates != annotateText')
  let rebuilt = ''
  let last = 0
  for (const h of once.hits) {
    if (!(h.start >= last && h.end > h.start && h.end <= text.length)) { errs.push('hit out of order'); break }
    const hc = text.charCodeAt(h.end - 1)
    const nc = text.charCodeAt(h.end)
    if (hc >= 0xd800 && hc <= 0xdbff && nc >= 0xdc00 && nc <= 0xdfff) errs.push('splits a surrogate pair')
    if (!/^[㐀-鿿\d]$/.test(text[h.end - 1])) errs.push('hit does not end on a CJK char or digit')
    rebuilt += text.slice(last, h.end) + h.note
    last = h.end
  }
  rebuilt += text.slice(last)
  if (rebuilt !== once.text) errs.push('text is not input + notes')
  if (errs.length) { propBad++; if (propBad <= 20) console.log('FAIL', label, errs.join(', '), J(text).slice(0, 160)) }
}
for (const c of CASES.annotate) propCheck(`prop:${c.id}`, c.text, anchorOf(c), optsOf(c))
ok('properties-on-cases', propBad === 0, `${propBad} violations`)

// ── 3. 随机正文（带 emoji、代理对、单个代理、全角半角混排、各种屏蔽区）
{
  let seed = 0x5eed0001
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const FR = ['明天', '后天', '大后天', '昨天', '今晚', '下周三', '上周日', '这周末', '下周', '上个月', '下个月初', '月底', '去年', '明年3月15号', '今年年底', '三天后', '两周前', '120天前', '一个月后', '他说', '我说', '如果', '的话', '每', '平时', '大概', '左右', '20号', '（11-20）', '（周五）',
    '「', '」', '“', '”', '"', '`', '《', '》', '『', '』', '，', '。', '？', '\n', '\n\n', '…', '：', ' ', '（=2026-11-20 周五）', '（=', '）', '(=', ')', '🐟', '😀', '\uD83D', '\uDE00', 'abc', '１２', '12', '十', '两', '个', '天', '前', '后', '年', '月', '号', '周', '星期', '下', '上', '这', '本',
    '[14:00] ', '[09:10 某甲(10000002)·成员][@我] ', '<user_message qq="10000001" nickname="明天">', '</user_message>', '<acp id="m1">今天</acp>', 'https://a.b/明天 ', 'C:\\x\\明天 ', '~/明天 ', '```', '[图片:明天.png]', '（QQ 私聊 · 主人 · qq:private:10000001）\n', '没有明天', '明天会更好', '聪明', '第', '几', '三四']
  const TZS = [540, 0, -480, 330, 345, 840, -720]
  let bad0 = propBad
  let loneOk = true
  const lone = (s) => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c >= 0xd800 && c <= 0xdbff) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d <= 0xdfff) { i++; continue } n++ } else if (c >= 0xdc00 && c <= 0xdfff) n++ } return n }
  for (let k = 0; k < 3000; k++) {
    let text = ''
    const len = 1 + Math.floor(rnd() * 40)
    for (let j = 0; j < len; j++) text += pick(FR)
    const tz = pick(TZS)
    const base = Date.UTC(2026, 0, 1) + Math.floor(rnd() * 3 * 365) * 86400000 + Math.floor(rnd() * 1440) * 60000
    const anchor = rnd() < 0.15 ? { lo: base, hi: base + Math.floor(rnd() * 600) * 60000 } : { at: base }
    const opts = { tzOffsetMin: tz, nightEndHour: pick([5, 5, 5, 4, 0]), maxHits: pick([64, 64, 3, 1, 0]) }
    propCheck(`fuzz:${k}`, text, anchor, opts)
    const out = annotateText(text, anchor, opts).text
    if (lone(out) !== lone(text)) loneOk = false
    // 窗口：随机窗口的结果 = 原文那一段 + 窗口里的注记；去掉注记等于原文那一段
    const ws = Math.floor(rnd() * (text.length + 1))
    const we = ws + Math.floor(rnd() * (text.length - ws + 1))
    const w = annotateWindow(text, ws, we, anchor, opts)
    if (stripRelDates(w.text) !== stripRelDates(text.slice(ws, we))) { propBad++; if (propBad <= 20) console.log('FAIL', `fuzzwin:${k}`, J(text).slice(0, 120), ws, we) }
    if (w.hits.some((h) => h.start < ws || h.end > we)) { propBad++; console.log('FAIL', `fuzzwin-range:${k}`) }
  }
  ok('fuzz-3000', propBad === bad0, `${propBad - bad0} violations`)
  ok('fuzz-no-lone-surrogate-introduced', loneOk)
}

// ── 4. 纯：把 Date.now、Date 构造、Math.random、Intl、toLocale* 都换成会抛的，再跑一遍，摘要要和上面相同
{
  const saved = { now: Date.now, D: globalThis.Date, random: Math.random, Intl: globalThis.Intl, tlu: String.prototype.toLocaleUpperCase, tll: String.prototype.toLocaleLowerCase, lc: String.prototype.localeCompare, nls: Number.prototype.toLocaleString }
  const boom = (what) => () => { throw new Error('impure: ' + what) }
  let err = null
  let outs2 = null
  try {
    globalThis.Date = new Proxy(saved.D, { construct: boom('new Date'), apply: boom('Date()'), get (t, p) { if (p === 'now') return boom('Date.now'); if (p === 'UTC') return t.UTC; return boom('Date.' + String(p)) } })
    Math.random = boom('Math.random')
    globalThis.Intl = new Proxy({}, { get: boom('Intl') })
    String.prototype.toLocaleUpperCase = boom('toLocaleUpperCase')
    String.prototype.toLocaleLowerCase = boom('toLocaleLowerCase')
    String.prototype.localeCompare = boom('localeCompare')
    Number.prototype.toLocaleString = boom('toLocaleString')
    outs2 = []
    // anchor-from-row 用 Date.parse 解 ISO（只在行用例里），这里只跑 reldate.mjs 自己的部分
    for (const c of CASES.annotate) { const r = annotateText(c.text, anchorOf(c), optsOf(c)); outs2.push(c.id, r.text, J(r.skips), J(r.hits)) }
    for (const c of CASES.window) { const r = annotateWindow(c.text, c.win[0], c.win[1], anchorOf(c), optsOf(c)); outs2.push(c.id, r.text, J(r.skips)) }
    for (const c of CASES.pin) outs2.push(c.id, String(pinClock(localMs(c.ref, TZ0), c.hh, c.mm, TZ0, c.maxBackMin ?? 360)))
    for (const c of CASES.strip) outs2.push(c.id, stripRelDates(c.text))
  } catch (e) { err = e } finally {
    Date.now = saved.now; globalThis.Date = saved.D; Math.random = saved.random; globalThis.Intl = saved.Intl
    String.prototype.toLocaleUpperCase = saved.tlu; String.prototype.toLocaleLowerCase = saved.tll; String.prototype.localeCompare = saved.lc; Number.prototype.toLocaleString = saved.nls
  }
  ok('pure-no-clock-random-locale', err === null, String(err?.message))
  const ref = []
  for (const c of CASES.annotate) { const r = annotateText(c.text, anchorOf(c), optsOf(c)); ref.push(c.id, r.text, J(r.skips), J(r.hits)) }
  for (const c of CASES.window) { const r = annotateWindow(c.text, c.win[0], c.win[1], anchorOf(c), optsOf(c)); ref.push(c.id, r.text, J(r.skips)) }
  for (const c of CASES.pin) ref.push(c.id, String(pinClock(localMs(c.ref, TZ0), c.hh, c.mm, TZ0, c.maxBackMin ?? 360)))
  for (const c of CASES.strip) ref.push(c.id, stripRelDates(c.text))
  ok('pure-same-bytes', outs2 !== null && digestOf(outs2) === digestOf(ref))
}

// ── 5. 进程时区、语言环境无关：几种 TZ / LANG 下子进程的摘要逐字节相同
if (!args.has('--no-children')) {
  const mine = digestOf(outs1)
  const envs = [{ TZ: 'UTC' }, { TZ: 'PST8PDT' }, { TZ: 'Asia/Tokyo' }, { TZ: 'PRC' }, { TZ: 'CET' }, { TZ: 'Pacific/Kiritimati', LANG: 'C', LC_ALL: 'C' }, { TZ: 'America/St_Johns', LANG: 'zh_CN.UTF-8', LC_ALL: 'zh_CN.UTF-8' }]
  for (const e of envs) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--emit-digest'], { env: { ...process.env, ...e }, encoding: 'utf8', timeout: 120000, windowsHide: true })
    const d = String(r.stdout ?? '').trim()
    // 子进程里 Date 是真的：先确认这个 TZ 真的生效了（偏移和东京不同的那几个）
    ok(`tz-independent:${e.TZ}${e.LANG ? '/' + e.LANG : ''}`, r.status === 0 && d === mine, `status ${r.status} digest ${d.slice(0, 12)} vs ${mine.slice(0, 12)} ${String(r.stderr ?? '').slice(0, 200)}`)
  }
  const probe = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(new Date(0).getTimezoneOffset()))'], { env: { ...process.env, TZ: 'PST8PDT' }, encoding: 'utf8', windowsHide: true })
  ok('tz-child-really-differs', String(probe.stdout).trim() === '480', `PST8PDT 子进程的 getTimezoneOffset 是 ${probe.stdout}（不是 480 的话，上面几条没测到东西）`)
}

// ── 6. 速度：病态输入
if (!args.has('--no-perf')) {
  const LIMIT = Number(process.env.RELDATE_PERF_MS) || 1000
  const LIMIT50K = Number(process.env.RELDATE_PERF50K_MS) || 50
  const A = { at: Date.UTC(2026, 10, 19, 14, 0) - 540 * 60000 }
  const opt = { tzOffsetMin: 540 }
  const best = (fn, n = 2) => { let t = Infinity; let r = null; for (let i = 0; i < n; i++) { const t0 = performance.now(); r = fn(); t = Math.min(t, performance.now() - t0) } return { t, r } }
  const perf = (id, text, check) => {
    const { t, r } = best(() => annotateText(text, A, opt))
    const extra = check ? check(r) : ''
    ok(`perf:${id}`, t <= LIMIT && !extra, `${text.length} 字 ${t.toFixed(0)} ms（上限 ${LIMIT}）${extra}`)
    console.log(`  perf ${id}: ${text.length} chars ${t.toFixed(1)} ms hits ${r.hits.length} skips ${J(r.skips)}`)
  }
  perf('pathological-500k', '明天'.repeat(200000) + '，他说后天'.repeat(20000), (r) => (r.hits.length === 64 && r.skips.cap === 199936 && r.skips.reported === 20000 ? '' : ` 计数不对 ${J(r.skips)}`))
  perf('no-punct-500k', '说明天的后天下周三我们大后天'.repeat(35715).slice(0, 500000))
  perf('header-line-500k', '（' + ' · a:'.repeat(99999) + '明天）\n明天')
  perf('open-tags-500k', '<a '.repeat(166666) + '明天')
  perf('open-brackets-500k', '[1:00 '.repeat(83333) + '明天')
  perf('open-quotes-500k', '「明天'.repeat(166666))
  perf('notes-500k', '明天（=2026-11-20 周五）'.repeat(27777))
  perf('code-fences-500k', '```明天'.repeat(100000))
  perf('urls-500k', 'http://a/明天 '.repeat(45454))
  // 只开不关的方括号标签（单遍线性扫描，防未闭合标签回溯）
  perf('open-image-tags-500k', '[图片:'.repeat(125 * 1000) + '明天')
  perf('open-cq-500k', '[CQ:'.repeat(125 * 1000) + '明天')
  perf('open-reply-500k', '[[reply:'.repeat(62500) + '明天')
  perf('open-image-tags-fullwidth-500k', '[表情包：'.repeat(83333) + '明天')
  perf('reply-single-bracket-500k', ('[[reply:' + 'x'.repeat(40) + ']').repeat(10000) + '明天')
  // 抬头行里 [a-z0-9] 那一段原来不限长
  perf('header-long-kind-500k', '（' + ' · a'.repeat(75) + 'a'.repeat(499000) + '\n明天')
  perf('header-many-lines-500k', ('（' + ' · a:'.repeat(120) + '\n').repeat(830))
  // 结构扫描：很长的群里近况、满是「[引用]」行、满是「[合并转发 id=」、很多信封
  perf('group-recent-500k', '<group_recent>\n' + '13:50 小王：明天见\n'.repeat(41 * 1000 + 666) + '</group_recent>\n明天', (r) => (r.hits.length === 64 ? '' : ` hits ${r.hits.length}`))
  perf('group-recent-unclosed-500k', '<group_recent>\n' + '23:50 小王（回某某某某某某）明天'.repeat(25000))
  perf('quote-lines-500k', '<user_message qq="10000001" nickname="x">\n' + '[引用]小王: 明天见\n'.repeat(41 * 1000 + 666) + '</user_message>')
  perf('forward-heads-500k', '[合并转发 id=10000003]\n明天\n'.repeat(35714))
  perf('envelopes-500k', '<user_message qq="10000001" nickname="x">\n[引用]a: 明天\n[引用]明天\n</user_message>\n'.repeat(7000))
  perf('open-envelopes-500k', '<user_message '.repeat(35714) + '明天')
  // 长卡片（onebot 的卡片标签最长约 560 字）也要整段算屏蔽区：只认卡片后面那一个
  {
    const card = '[卡片:' + '明天'.repeat(180) + ' · 说明 https://example.com/' + 'a'.repeat(150) + ']'
    const r = annotateText(card + '明天', A, opt)
    ok('long-card-shielded', card.length > 500 && r.hits.length === 1 && r.hits[0].start === card.length, `card ${card.length} 字，hits ${J(r.hits.map((h) => h.start))}`)
  }
  // 5 万字的普通混排：目标 20 毫秒以内
  let seed = 7
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const W = ['今天', '明天', '下周三', '吃饭', '他说', '，', '。', '我们', '去', '「好」', '[14:00] ', '\n', '哈哈哈', '三天后', '上个月', '没事', '🐟', '月底']
  let mixed = ''
  while (mixed.length < 50000) mixed += W[Math.floor(rnd() * W.length)]
  const { t: t50 } = best(() => annotateText(mixed, A, opt), 5)
  ok('perf:mixed-50k', t50 <= LIMIT50K, `${mixed.length} 字 ${t50.toFixed(1)} ms（上限 ${LIMIT50K}，目标 20）`)
  console.log(`  perf mixed-50k: ${mixed.length} chars ${t50.toFixed(1)} ms (target 20 ms: ${t50 <= 20 ? 'met' : 'not met'})`)
}

console.log(`\nreldate tests: pass ${pass} fail ${fail}`)
process.exitCode = fail ? 1 : 0
