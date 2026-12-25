// 桥第 67 条：dsh-fish 工具说明、参数说明里指主人的代称（{T}，注册时按 owner.pronoun 填成 他 / 她 / TA）换成主人的叫法；
// her_person 回给她的名单表头、第一行和三句回执写成 {T} 时也换。
// 用法：FISH_DIR=<dsh-fish 包目录> node case-tool-owner.mjs <桥副本> <临时目录>（平常经 test-bridge-suite.mjs 跑，主人叫「兔」那份假身份）
// 工具说明用钉的 dsh-fish 真注册出来的（_lib/dump-fish-tools.mjs，代称 她 / 他 / TA 各一个子进程）：三份逐字对齐，不同的位置就是 {T}。
// 预期不照桥里的表写：凡是 {T} 都该变成主人的叫法（her_leave 两处照第 42、51 条的句子），别的字一个不动，所以表漏了哪一处会在这里报出来。
// 只用合成数据，不出网、不调模型。
import { need } from './_lib/upstream.mjs'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const HERE = dirname(fileURLToPath(import.meta.url))
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-tool-owner.mjs <bridge copy> <tmp dir>')
const FISH_SRC = need('FISH_DIR')
const FISH_VER = JSON.parse(readFileSync(join(FISH_SRC, 'package.json'), 'utf8')).version
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && !f.endsWith('.mjs')) rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ owner: { pronoun: '她' } }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '')
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const skip = (msg) => console.log('SKIP ' + msg)
const info = (msg) => console.log('  ' + msg)
const J = JSON.stringify
const OWNER = '兔' // 套件那份假身份里主人的叫法
info(`dsh-fish ${FISH_VER}`)

// ---- dsh-fish 按三种代称注册出来的工具表 ----
const dump = (p) => {
  const tag = p === '他' ? 'he' : p === '她' ? 'she' : 'ta'
  const out = join(tmp, `tools-${tag}.json`)
  const r = spawnSync(process.execPath, [join(HERE, '_lib', 'dump-fish-tools.mjs'), FISH_SRC, join(tmp, `dump-root-${tag}`), p, out],
    { encoding: 'utf8', timeout: 60000, env: { ...process.env, DSH_FISH_HOMES: join(tmp, 'dump-homes.json') } })
  if (r.status !== 0 || !existsSync(out)) throw new Error(`dump-fish-tools（${p}）没过：${r.status}\n${r.stdout}${r.stderr}`)
  return JSON.parse(readFileSync(out, 'utf8'))
}
const SHE = dump('她'); const HE = dump('他'); const TA = dump('TA')
const names = (d) => d.tools.map((t) => t.name)
ok(SHE.tools.length > 0 && J(names(SHE)) === J(names(HE)) && J(names(SHE)) === J(names(TA)), `f1) 三种代称各注册出 ${SHE.tools.length} 个工具，名字一样`)
const strings = (v, path, out) => {
  if (typeof v === 'string') { out.push([path, v]); return out }
  if (Array.isArray(v)) { v.forEach((x, i) => strings(x, `${path}[${i}]`, out)); return out }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) strings(v[k], path === '' ? k : `${path}.${k}`, out)
  return out
}
const flat = (t) => strings({ description: t.description, parameters: t.parameters }, '', [])
const tpl = {} // 工具名 → 路径 → 带 {T} 的原文
let tplBad = 0
for (const t of TA.tools) {
  tpl[t.name] = {}
  const he = flat(HE.tools.find((x) => x.name === t.name)); const she = flat(SHE.tools.find((x) => x.name === t.name))
  flat(t).forEach(([p, ta], i) => {
    const h = he[i]?.[1]; const s = she[i]?.[1]
    const a = [...String(h)]; const b = [...String(s)]
    const x = he[i]?.[0] !== p || she[i]?.[0] !== p || a.length !== b.length ? null : a.map((c, k) => (c === b[k] ? c : c === '他' && b[k] === '她' ? '{T}' : '\u0000')).join('')
    if (x === null || x.includes('\u0000') || x.replaceAll('{T}', 'TA') !== ta) { tplBad += 1; tpl[t.name][p] = ta; return }
    tpl[t.name][p] = x
  })
}
const withT = Object.entries(tpl).flatMap(([n, ps]) => Object.entries(ps).filter(([, x]) => x.includes('{T}')).map(([p]) => `${n}:${p}`))
ok(tplBad === 0 && withT.length > 0, `f2) 三份对得上：每一处只差 {T}（带 {T} 的字段 ${withT.length} 个）`)
info(`带 {T} 的字段：${withT.join('、')}`)

// ---- 假宿主 ----
const l = {}; const effects = []
const visible = ['her_recall', 'growth_commit', 'her_leave', 'her_note', 'her_person', 'qq_history', 'im_send']
const viewOf = () => ({ visible: new Map(visible.map((n) => [n, {}])), restrictableNames: new Set(visible) })
const tools = { guard: () => () => {}, restrict: () => () => {}, view: viewOf, get: () => undefined, register: () => () => {} }
const on = (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) }
let llmHook = null
const ctx = {
  tools, on, get: () => undefined, effect: (fn) => effects.push(fn()), logger: { warn: () => {}, info: () => {} },
  inject: (deps, fn) => { if (deps.includes('llm')) fn({ on: (ev, f) => { if (ev === 'llm/stream') llmHook = f }, llm: { stream: (o) => ({ forwarded: o }) } }) },
}
const src = readFileSync(pluginPath, 'utf8')
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(150)
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools, on }
for (const fn of l['agent/created'] ?? []) fn({ agent: main })
await sleep(50)
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))
const runChain = (hooks, args, last) => { const go = (i) => (i < hooks.length ? hooks[i](...args, () => go(i + 1)) : Promise.resolve(last)); return go(0) }
// status 在 system-prompt/assemble 末尾（有改动时）落盘；定时器不跑，用一次空的组装把它刷出来
const flush = () => runChain((l['system-prompt/assemble'] ?? []).slice(), [null, { agent: main }], { sections: [], contexts: [], tools: [], variables: {} })
const postExec = (exec, result) => { const hs = (l['tools/post-execute'] ?? []).slice(); const go = (i) => (i < hs.length ? hs[i](exec, result, () => go(i + 1)) : Promise.resolve({ kind: 'accept' })); return go(0) }
ok(typeof llmHook === 'function', '00) 桥挂上了 llm/stream')
await flush()
ok(J(status().toolOwner) === J({ requests: 0, fixed: 0, missed: 0, lastMissed: [], personCalls: 0, personFixed: 0 }), `01) status.toolOwner 起来就在（${J(status().toolOwner)}）`)

// 桥里那张表（只用来算「这一版 dsh-fish 上该记哪几处 missed」；覆盖全不全由上面三份对出来的 {T} 核）
const tableAt = src.indexOf('const FISH_TOOL_OWNER = Object.freeze(')
const tableEnd = src.indexOf('\n})\n', tableAt)
ok(tableAt >= 0 && tableEnd > tableAt, '02) 桥里有 FISH_TOOL_OWNER')
const TABLE = new Function(`return ${src.slice(tableAt + 'const FISH_TOOL_OWNER = Object.freeze('.length, tableEnd + 2)}`)()
const expectMissed = () => {
  const out = []
  for (const t of SHE.tools) {
    const spec = TABLE[t.name]
    if (spec === undefined) continue
    for (const [key, snips] of Object.entries(spec)) {
      const x = tpl[t.name][key]
      if (typeof x !== 'string') { out.push(`${t.name}:${key}`); continue }
      snips.forEach((s, i) => { if (!x.includes(s)) out.push(`${t.name}:${key}#${i}`) })
    }
  }
  return out
}
const MISSED = expectMissed()
info(`这一版上认不出的（dsh-fish 没有这几段）：${MISSED.length === 0 ? '无' : MISSED.join('、')}`)

// 她的请求：24 条、带路由标签
const talk = Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', source: { kind: 'user' }, content: [{ type: 'text', text: i === 0 ? '（QQ 群 1 · qq:group:1）你好' : `合成第 ${i} 条` }] }))
const run = async (toolsIn, { history = talk, toolHistory, sessionId = 'session-main' } = {}) => {
  const opts = { sessionId, messages: structuredClone(history), tools: structuredClone(toolsIn), ...(toolHistory === undefined ? {} : { toolHistory: structuredClone(toolHistory) }) }
  const r = await llmHook(opts, () => ({ passed: true }))
  await flush()
  return r?.forwarded ?? opts
}
const get = (obj, p) => p.split('.').reduce((o, k) => (o === null || typeof o !== 'object' ? undefined : o[k]), obj)
const LEAVE = {
  description: (x) => x.replace('{T}不在的时候也留着，{T}回来会看到', `${OWNER}不在的时候也留着，${OWNER}偶尔会看`),
  'parameters.properties.text.description': (x) => x.replace('要说给{T}听的那一句。', `要说给${OWNER}听的那一句。`),
}
/** 逐字段核：带 {T} 的变成主人的叫法（her_leave 照第 42、51 条），别的原样。返回不对的字段 */
const check = (outTools, inp) => {
  const bad = []
  for (const t of outTools) {
    for (const [p, x] of Object.entries(tpl[t.name] ?? {})) {
      if (/\[\d+\]/.test(p)) continue // required[0] 这类不是说明
      const got = get(t, p)
      const before = get(inp.find((y) => y.name === t.name), p)
      const want = !x.includes('{T}') ? before : t.name === 'her_leave' && LEAVE[p] ? LEAVE[p](x) : x.replaceAll('{T}', OWNER)
      if (got !== want) bad.push(`${t.name}:${p}`)
    }
  }
  return bad
}
const FIXED = withT.filter((x) => !x.startsWith('her_leave:')).length

// ---- a. 她的请求：每一处 {T} 都换成主人的叫法，别的字一个不动 ----
for (const [tag, d] of [['她', SHE], ['他', HE], ['TA', TA]]) {
  const s0 = status().toolOwner
  const out = await run(d.tools)
  const s1 = status().toolOwner
  const bad = check(out.tools, d.tools)
  ok(bad.length === 0, `a-${tag}1) 代称「${tag}」：${withT.length} 个带 {T} 的字段都换成「${OWNER}」（her_leave 照旧句子），别的字段逐字不变${bad.length ? `；不对的：${bad.join('、')}` : ''}`)
  ok(J(out.messages) === J(talk), `a-${tag}2) 历史消息逐字节不变`)
  ok(J(out.tools.map((t) => t.name)) === J(d.tools.map((t) => t.name)), `a-${tag}3) 工具个数、顺序不变`)
  ok(s1.requests - s0.requests === 1 && s1.fixed - s0.fixed === FIXED && s1.missed - s0.missed === MISSED.length && J(s1.lastMissed) === J(MISSED.length > 0 ? MISSED.slice(0, 16) : s0.lastMissed),
    `a-${tag}4) status.toolOwner：requests +1、fixed +${s1.fixed - s0.fixed}（应 ${FIXED}）、missed +${s1.missed - s0.missed}（应 ${MISSED.length}）`)
}

// ---- b. 换过的再过一遍：不变、不算 fixed ----
{
  const once = (await run(SHE.tools)).tools
  const s0 = status().toolOwner
  const twice = (await run(once)).tools
  const s1 = status().toolOwner
  ok(J(twice) === J(once) && s1.fixed === s0.fixed && s1.missed - s0.missed === MISSED.length, 'b1) 已经是主人叫法的说明再过一遍：一字不变，fixed 不涨')
}

// ---- c. 不是她的请求：不动 ----
{
  const s0 = status().toolOwner
  const out = await run(SHE.tools, { history: talk.slice(0, 5), sessionId: 'session-other' })
  ok(J(out.tools) === J(SHE.tools) && status().toolOwner.requests === s0.requests, 'c1) 不是她的请求（别的会话，不到 20 条）：工具表原样，不计数')
}

// ---- d. 上游改了字：那一段不动、记 missed ----
{
  const changed = structuredClone(SHE.tools)
  const note = changed.find((t) => t.name === 'her_note')
  const w = note?.parameters?.properties?.waiting
  if (typeof w?.description === 'string' && w.description.includes('等她回话')) {
    w.description = w.description.replace('等她回话', '等她回个话')
    const s0 = status().toolOwner
    const out = await run(changed)
    const s1 = status().toolOwner
    ok(get(out.tools.find((t) => t.name === 'her_note'), 'parameters.properties.waiting.description').includes('等她回个话') && s1.missed - s0.missed === MISSED.length + 1 &&
      s1.lastMissed.includes('her_note:parameters.properties.waiting.description#0'), `d1) 认不出的那一段原样留着，missed 多记一处、写着是哪一段（${J(s1.lastMissed)}）`)
  } else skip('d1) 这一版 her_note 没有「等她回话」')
}

// ---- e. addition-only 路由：toolHistory 里的基线和中途加的也换 ----
{
  const gc = SHE.tools.find((t) => t.name === 'growth_commit'); const hn = SHE.tools.find((t) => t.name === 'her_note')
  const out = await run(SHE.tools, { toolHistory: { tools: [gc], updates: [{ additions: [hn] }] } })
  const all = J(out.toolHistory)
  ok(all.includes(`如果是回${OWNER}的某句话`) && all.includes(`等${OWNER}回话`) && !all.includes('如果是回她的某句话') && !all.includes('等她回话'), 'e1) toolHistory 的基线工具和中途加的工具也换成主人的叫法')
}

// ---- p. her_person 的回执 ----
const fix = async (value, agent = main, extra = {}) => { const d = await postExec({ name: 'her_person', arguments: {}, agent }, { value, ...extra }); await flush(); return d }
{
  // p0–p6：照 {T} 写法按「她」填出来的样子合成（上游 1.1.7 写的是「你本人」，这几句是那处改动以后的写法）
  const head = '除了她，你现在还记着 1 个人（实名 1/80、没名字的 0/20）：'
  const row = '- 阿蓝（她本人）3 条判断，最近一条：「她说她不在乎」'
  const zhou = '- 小周（p_zhou001，朋友）她的朋友，嘴硬'
  const list = { ok: true, id: 'owner', note: [head, row, zhou].join('\n') }
  const bare = { ok: true, id: 'owner', note: ['除了她，你现在还没单独记过别人。哪天有人被你从「大家」里分出来，用 her_person add 记一下：叫什么、是哪一种人、一句话说清这是谁。', '- 她（她本人）还没有判断'].join('\n') }
  const drop = { ok: false, id: '', note: '这一行说的是她本人，不能从名单里放掉。' }
  const alias = { ok: false, id: '', note: '这一行说的是她本人，不用再起别的叫法；你想怎么叫她，下次直接叫就行。' }
  const s0 = status().toolOwner
  const dL = await fix(list)
  const lines = String(dL.value?.note ?? '').split('\n')
  ok(lines[0] === head.replace('除了她，', `除了${OWNER}，`) && lines[1] === `- 阿蓝（这一行就是${OWNER}）3 条判断，最近一条：「她说她不在乎」` && lines[2] === zhou,
    `p0) 名单：表头的「她」换成「${OWNER}」、第一行的括号换成「这一行就是${OWNER}」，第一行里引的那条判断、别人那几行一个字不动（${lines[1]}）`)
  ok(dL.value?.ok === true && dL.value?.id === 'owner', 'p1) 回执的 ok、id 不变，只换 note')
  const dB = await fix(bare)
  ok(String(dB.value?.note ?? '').startsWith(`除了${OWNER}，你现在还没单独记过别人。`) && dB.value.note.split('\n')[1] === `- ${OWNER}（这一行就是${OWNER}）还没有判断`, `p2) 没起称呼：「- 她（她本人）」换成「- ${OWNER}（这一行就是${OWNER}）」，不写成「${OWNER}（${OWNER}本人）」`)
  const dD = await fix(drop); const dA = await fix(alias)
  ok(dD.value?.note === `这一行说的是${OWNER}本人，不能从名单里放掉。` && dA.value?.note === `这一行说的是${OWNER}本人，不用再起别的叫法；你想怎么叫${OWNER}，下次直接叫就行。`, `p3) 放掉 / 加叫法主人那一行的回执换成「${OWNER}」`)
  const dAdd = await fix({ ok: true, id: 'p_ming001', note: '记下了：阿明（p_ming001）。她群里的人' })
  ok(!Object.hasOwn(dAdd, 'value'), 'p4) 别的回执（add）不动')
  const dO = await fix(list, { session: { id: 'session-other', header: { cwd: tmp } } })
  ok(!Object.hasOwn(dO, 'value'), 'p5) 她工作区外的 her_person：不动')
  const dE = await fix(list, main, { isError: true })
  ok(!Object.hasOwn(dE, 'value'), 'p6) 出错的结果：不动')
  const dT = await fix(dL.value)
  ok(!Object.hasOwn(dT, 'value'), 'p7) 已经换过的再过一遍：不动')
  const s1 = status().toolOwner
  ok(s1.personCalls - s0.personCalls === 6 && s1.personFixed - s0.personFixed === 4, `p8) status.toolOwner：personCalls +6、personFixed +4（${J(s1)}）`)
}
// p9：钉的 dsh-fish 真的 her_person（1.1.3 起有）按「她」填出来的名单，过一遍桥
if (existsSync(join(FISH_SRC, 'lib', 'herperson.js')) && existsSync(join(FISH_SRC, 'lib', 'use.js'))) {
  const hpLib = await import(pathToFileURL(join(FISH_SRC, 'lib', 'herperson.js')).href)
  const useLib = await import(pathToFileURL(join(FISH_SRC, 'lib', 'use.js')).href)
  const r = join(tmp, 'hp'); mkdirSync(r, { recursive: true })
  writeFileSync(join(r, 'events.jsonl'), '')
  writeFileSync(join(r, 'config.json'), JSON.stringify({ owner: { pronoun: '她' } }))
  let def = null
  hpLib.registerHerPerson({ tools: { register: (d) => ((def = d), d) } }, { root: r })
  const t = typeof useLib.withUse === 'function' && def !== null ? useLib.withUse(def, { root: r, tool: 'her_person' }) : def
  const out = await t.execute({ action: 'list' })
  const first = String(out?.note ?? '').split('\n')
  info(`dsh-fish 出的名单前两行：${J(first.slice(0, 2))}`)
  const s0 = status().toolOwner
  const d = await fix(out)
  const s1 = status().toolOwner
  if (/^除了(?:他|她|TA)，/.test(first[0] ?? '')) {
    ok(String(d.value?.note ?? '').startsWith(`除了${OWNER}，`) && s1.personFixed - s0.personFixed === 1, `p9) 这一版按 {T} 写：表头换成「${OWNER}」`)
  } else {
    ok(!Object.hasOwn(d, 'value') && s1.personCalls - s0.personCalls === 1 && s1.personFixed === s0.personFixed, `p9) 这一版不是 {T} 的写法（${J((first[0] ?? '').slice(0, 6))}…）：桥认不出、原样留着，只记 personCalls`)
  }
} else skip('p9) 这一版 dsh-fish 没有 her_person')

for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit(process.exitCode ?? 0)
