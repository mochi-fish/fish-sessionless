// 第 29 条：她的工具表不走增量。假的只有宿主；投影用宿主真的 toolDeclarations / projectToolUpdates 原文。
// 用法：DSH_LLM_LIB=<@deepseek-ai/dsh-llm 的 lib 目录> node case-toolflat.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { need } from './_lib/upstream.mjs'
const [pluginPath, tmp] = process.argv.slice(2)
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
rmSync(tmp, { recursive: true, force: true })
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(FISHROOT, 'config.json'), JSON.stringify({ chat: { rotateAfter: 0 } }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0

const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
let llmHook = null
const ctx = {
  tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: () => {}, logger: { warn: () => {} },
  inject: (_deps, fn) => fn({ on: (ev, f) => { if (ev === 'llm/stream') llmHook = f }, llm: { stream: (o) => ({ forwarded: o }) } }),
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await new Promise((r) => setTimeout(r, 40))
ok(typeof llmHook === 'function', '0) 钩子挂上了')

const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze) } return o }
const talk = Array.from({ length: 24 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', source: { kind: 'user' }, content: [{ type: 'text', text: i === 0 ? '（QQ 群 1 · qq:group:1）你好' : 'x' }] }))
const dev = (id, name) => ({ role: 'developer', id, content: [{ type: 'tool-addition', toolName: name }] })
const withDev = [...talk.slice(0, 5), dev('d1', 'her_dream'), ...talk.slice(5, 10), dev('d2', 'qzone_read'), ...talk.slice(10)]
const def = (name) => ({ name, description: name + ' 说明', parameters: {} })
const baseline = ['read', 'im_send', 'her_leave', 'send_meme'].map(def)
const late = ['her_dream', 'qzone_read'].map(def)
const active = [...baseline, ...late]
const history = deepFreeze({ tools: baseline, updates: [{ messageId: 'd1', additions: [late[0]], removals: [] }, { messageId: 'd2', additions: [late[1]], removals: [] }] })
const opts = deepFreeze({ provider: 'deepseek-account', messages: withDev, tools: active, toolHistory: history })
const sent = llmHook(opts, () => ({ passed: true }))?.forwarded
ok(sent !== undefined, 'a) 她的请求重新发了一份')
ok(sent.toolHistory.updates.length === 0, 'a2) updates 并没了')
ok(JSON.stringify(sent.toolHistory.tools.map((t) => t.name)) === JSON.stringify(active.map((t) => t.name)), 'a3) 工具顺序：基线在前，后加的跟着，和原来发的一样')
ok(sent.toolHistory.tools.every((t) => t.deferLoading === undefined), 'a4) 一个都不延迟')
ok(sent.toolHistory.tools.find((t) => t.name === 'send_meme').description.includes('不发出去'), 'a5) 第 24 条换的说明还在')
ok(history.updates.length === 2 && Object.isFrozen(history), 'a6) 没动宿主冻住的原对象')

// 宿主真的投影：从 app.asar 里取原文，没有就退回测试里写死的（跑测试的 node 读不了 asar 时）
const asar = join(need('DSH_LLM_LIB'), 'index.js') // 宿主 @deepseek-ai/dsh-llm 的 lib 目录（从安装包的 app.asar 里拷出来，或者照 DSH 仓库的标签自己构建）
let host = null
try { host = readFileSync(asar, 'utf8') } catch {}
if (host === null) {
  console.log('SKIP 读不了 DSH_LLM_LIB 里的 index.js，宿主投影这几条没核')
} else {
  const fnText = (name) => {
    const start = host.indexOf(`function ${name}(`)
    let i = host.indexOf('{', host.indexOf(')', start))
    let d = 0
    for (let j = i; j < host.length; j++) { if (host[j] === '{') d++; else if (host[j] === '}') { d--; if (d === 0) return host.slice(start, j + 1) } }
    throw new Error(name)
  }
  const assertNever = 'function assertNever(x){throw new Error(String(x))}'
  const without = host.includes('function withoutDeveloperMessages(') ? fnText('withoutDeveloperMessages') : 'function withoutDeveloperMessages(m){return m.filter((x)=>x.role!=="developer")}'
  const fns = new Map()
  const want = ['toolDeclarations', 'projectToolUpdates']
  while (want.length > 0) {
    const n = want.pop()
    if (fns.has(n)) continue
    const t = fnText(n)
    fns.set(n, t)
    for (const m of t.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) if (m[1] !== n && !fns.has(m[1]) && host.includes(`function ${m[1]}(`)) want.push(m[1])
  }
  if (!fns.has('assertNever')) fns.set('assertNever', assertNever)
  if (!fns.has('withoutDeveloperMessages')) fns.set('withoutDeveloperMessages', without)
  const api = new Function(`${[...fns.values()].join('\n')}\nreturn { projectToolUpdates }`)()
  // 修之前：真的是延迟加载，激活靠 developer 那两条
  const before = api.projectToolUpdates(withDev, active, 'addition-only', history)
  ok(before.tools.filter((t) => t.deferLoading === true).map((t) => t.name).join() === 'her_dream,qzone_read', 'b) 对照：不并的话这两个是延迟加载')
  ok(before.messages.filter((m) => m.role === 'developer').length === 2, 'b2) 对照：不并的话激活记录在历史里')
  const after = api.projectToolUpdates(sent.messages, sent.tools, 'addition-only', sent.toolHistory)
  ok(after.tools.every((t) => t.deferLoading === undefined), 'c) 真投影之后：没有延迟加载的工具')
  ok(after.tools.map((t) => t.name).join() === active.map((t) => t.name).join(), 'c2) 真投影之后：工具全在，顺序不变')
  ok(after.messages.every((m) => m.role !== 'developer'), 'c3) 真投影之后：历史里没有激活记录了（没东西可被删）')
  ok(after.messages.length === talk.length, 'c4) 别的消息一条没少')
  // 工具卸掉了：addition-only 的语义不变
  const gone = llmHook(deepFreeze({ provider: 'deepseek-account', messages: withDev, tools: active.filter((t) => t.name !== 'her_dream'), toolHistory: history }), () => ({ passed: true }))?.forwarded
  const goneP = api.projectToolUpdates(gone.messages, gone.tools, 'addition-only', gone.toolHistory)
  ok(!goneP.tools.some((t) => t.name === 'her_dream') && goneP.tools.some((t) => t.name === 'qzone_read'), 'd) 卸掉的工具不会留在表里')
  const goneIH = api.projectToolUpdates(gone.messages, gone.tools, 'in-history', gone.toolHistory)
  ok(!goneIH.tools.some((t) => t.name === 'her_dream'), 'd2) in-history 路由也不留')
}

// 基线里本来就延迟、后来才激活的
const deferredBase = deepFreeze({ tools: [{ ...def('read') }, { ...def('search'), deferLoading: true }, { ...def('other'), deferLoading: true }], updates: [{ messageId: 'd1', additions: [{ ...def('search'), deferLoading: true }], removals: [] }] })
const dbSent = llmHook(deepFreeze({ provider: 'deepseek-account', messages: withDev, tools: [def('read'), def('search'), def('other')], toolHistory: deferredBase }), () => ({ passed: true }))?.forwarded
const dbT = (n) => dbSent.toolHistory.tools.find((t) => t.name === n)
ok(dbT('search').deferLoading === undefined, 'e) 基线里延迟、已激活的：放开')
ok(dbT('other').deferLoading === true, 'e2) 基线里延迟、从没激活的：不动')
ok(dbSent.toolHistory.tools.filter((t) => t.name === 'search').length === 1, 'e3) 不重复')

// 什么都不用并
const noUpd = deepFreeze({ tools: baseline, updates: [] })
const nu = llmHook(deepFreeze({ provider: 'deepseek-account', messages: talk, tools: baseline, toolHistory: noUpd }), () => ({ passed: true }))?.forwarded
ok(nu.toolHistory.updates.length === 0 && nu.toolHistory.tools.length === baseline.length, 'f) 没有 updates：照旧')
const noHist = llmHook(deepFreeze({ provider: 'deepseek-account', messages: talk, tools: baseline }), () => ({ passed: true }))?.forwarded
ok(noHist.toolHistory === undefined && noHist.tools.length === baseline.length, 'f2) 没有 toolHistory：不造一个')
const weird = llmHook(deepFreeze({ provider: 'deepseek-account', messages: talk, tools: baseline, toolHistory: { tools: baseline, updates: [{ messageId: 'x' }, { messageId: 'y', additions: [null, {}] }] } }), () => ({ passed: true }))?.forwarded
ok(weird.toolHistory.tools.length === baseline.length && weird.toolHistory.updates.length === 0, 'f3) updates 形状不对：不崩')
// 别的会话
const other = llmHook(deepFreeze({ provider: 'x', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }], tools: active, toolHistory: history }), () => ({ passed: true }))
ok(other?.passed === true, 'g) 别的会话不动，仍走增量')
