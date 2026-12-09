// 第 61 条 growth_commit 那句：dsh-fish 身份段（toolBrief）里有一句说什么能记，指主人的那个字是 {T}，出口按代称填成他 / 她 / TA；
// 代称正好是「她」时，「看着她老那样」读不出说的是主人还是她自己。桥把这个字换成主人的叫法。
// 1.0.9–1.2.x 写「——对某人的一句准话、你看着{T}老那样的地方、」，1.3.0 起改写成「——对某人的准话、看着{T}老那样、」，两种都认；
// 认得出开头、又有「老那样」却对不上哪一种的，原样留着、记 missed。
// 用法：FISH_DIR=<dsh-fish 包目录> node case-know-growth.mjs <桥副本> <临时目录>（平常经 test-bridge-suite.mjs 跑，主人叫「兔」那份假身份）
// a 组的句子照两种上游写法合成，钉的 dsh-fish 是哪一版都能跑；d 组拿这一版 dsh-fish 真的 toolBrief + fillOwner 拼出来的再核一遍。只用合成数据，不出网。
import { need } from './_lib/upstream.mjs'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-know-growth.mjs <bridge copy> <tmp dir>')
const FISH_SRC = need('FISH_DIR')
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && !f.endsWith('.mjs')) rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
const fishPkg = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-fish')
cpSync(join(FISH_SRC, 'lib'), join(fishPkg, 'lib'), { recursive: true })
cpSync(join(FISH_SRC, 'package.json'), join(fishPkg, 'package.json'))
const FISH_VER = JSON.parse(readFileSync(join(fishPkg, 'package.json'), 'utf8')).version
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ owner: { pronoun: '她' } }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '')
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const OWNER = '兔' // 套件那份假身份里主人的叫法
const FL = (f) => pathToFileURL(join(fishPkg, 'lib', f)).href

// ---- 假宿主 ----
const l = {}; const effects = []
const visible = ['her_recall', 'her_note', 'growth_commit']
const viewOf = () => ({ visible: new Map(visible.map((n) => [n, {}])), restrictableNames: new Set(visible) })
const tools = { guard: () => () => {}, restrict: () => () => {}, view: viewOf, get: () => undefined, register: () => () => {} }
const on = (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) }
const ctx = { tools, on, get: () => undefined, effect: (fn) => effects.push(fn()), inject: () => {}, logger: { warn: () => {}, info: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(150)
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools, on }
for (const fn of l['agent/created'] ?? []) fn({ agent: main })
await sleep(50)
const runChain = (hooks, args, last) => { const go = (i) => (i < hooks.length ? hooks[i](...args, () => go(i + 1)) : Promise.resolve(last)); return go(0) }
const fishIdentity = async (text) => { const a = { sections: [{ name: 'fish:identity', order: 100, text }], contexts: [], tools: [], variables: {} }; await runChain((l['system-prompt/assemble'] ?? []).slice(), [null, { agent: main }], a); return String(a.sections.find((s) => s.name === 'fish:identity')?.text ?? '') }
const knowFix = async () => { await fishIdentity('# 身份'); return JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).knowFix } // 组装一次，桥把攒着的计数落盘
const growthOf = (text) => String(text).split('\n').find((x) => x.startsWith('你有一个工具 growth_commit：')) ?? ''

// 两种上游写法（照 dsh-fish persona.js toolBrief 的原句合成，{T} 由调用方填）
const OLD = (t) => `你有一个工具 growth_commit：不是每轮都要记——心里咯噔一下、想说「我喜欢」或「我不想」，就记。别的想留也能留——对某人的一句准话、你看着${t}老那样的地方、没把握只是猜的，都算，topic 填那个人的名字；只回一句「好」、把事情做完，不记。`
const NEW = (t) => `你有一个工具 growth_commit：不是每轮都要记，回完话顺手一句也行——心里咯噔一下、想说「我喜欢」或「我不想」，就记。别的想留也能留——对某人的准话、看着${t}老那样、没把握的猜，topic 填那个人；只回一句「好」、事情做完、随口聊过，不记。`
const body = (line) => ['## 我手上有什么', '你手上有 her_recall。', line, '有人问你某个工具叫什么名字，先看你手上有没有。'].join('\n')

// ---- a. 合成的两种写法 × 三种代称和没填的 {T} ----
{
  const k0 = await knowFix()
  let n = 0
  for (const [name, make] of [['1.0.9–1.2.x', OLD], ['1.3.0', NEW]]) {
    for (const p of ['他', '她', 'TA', '{T}']) {
      const got = await fishIdentity(body(make(p)))
      ok(got === body(make(OWNER)), `a) ${name}「${p}」：那个字换成「${OWNER}」，别的一字不动（${growthOf(got).slice(0, 80)}…）`)
      n += 1
    }
  }
  const k1 = await knowFix()
  ok(k1.growthFixed - k0.growthFixed === n && k1.missed === k0.missed, `a9) 计数：growthFixed +${n}、missed 不涨（+${k1.growthFixed - k0.growthFixed} / +${k1.missed - k0.missed}）`)
}
// ---- b. 已经是主人的叫法、认不出的写法、不是那一句 ----
{
  const k0 = await knowFix()
  ok(await fishIdentity(body(NEW(OWNER))) === body(NEW(OWNER)), `b1) 1.3.0 写法、上游已经填成「${OWNER}」（配了称呼）：原样，不算换过`)
  ok(await fishIdentity(body(OLD(OWNER))) === body(OLD(OWNER)), `b2) 老写法、已经是「${OWNER}」：原样，不算换过`)
  const odd = '你有一个工具 growth_commit：别的想留也能留——看见她老那样就记，topic 填那个人。'
  ok(await fishIdentity(body(odd)) === body(odd), 'b3) 开头认得、有「老那样」、两种写法都对不上：原样留着')
  const other = '她老那样、看着就烦（不是 growth_commit 那句）'
  ok(await fishIdentity(body(other)) === body(other), 'b4) 不是 growth_commit 开头的行：不碰')
  const k1 = await knowFix()
  ok(k1.growthFixed === k0.growthFixed && k1.missed - k0.missed === 1, `b5) 计数：growthFixed 不涨、missed 只为 b3 涨一次（+${k1.growthFixed - k0.growthFixed} / +${k1.missed - k0.missed}）`)
}
// ---- d. 这一版 dsh-fish 真的 toolBrief：按三种代称填出来的那句，桥都换成主人的叫法 ----
{
  const persona = await import(FL('persona.js'))
  const pron = await import(FL('pronoun.js'))
  const raw = persona.toolBrief([])
  const line = growthOf(raw)
  ok(line.includes('{T}老那样'), `d0) dsh-fish ${FISH_VER} 的 toolBrief 里有 growth_commit 那句，指主人的是 {T}`)
  const shape = line.includes('你看着{T}老那样的地方、') ? 'old' : line.includes('看着{T}老那样、') ? 'new' : 'unknown'
  ok(shape !== 'unknown', `d1) 那句是两种认得的写法之一（${shape}）`)
  for (const p of ['他', '她', 'TA']) {
    const filled = pron.fillOwner(raw, p)
    const got = await fishIdentity(filled)
    ok(growthOf(got) === line.replaceAll('{T}', OWNER), `d2) 代称「${p}」：growth_commit 那句换成「${OWNER}」（${growthOf(got).slice(0, 90)}…）`)
    ok(growthOf(got).includes(`看着${OWNER}老那样`) && !growthOf(got).includes(`看着${p}老那样`), `d3) 代称「${p}」：「看着${p}老那样」不在了`)
  }
}

for (const dispose of effects) if (typeof dispose === 'function') dispose()
