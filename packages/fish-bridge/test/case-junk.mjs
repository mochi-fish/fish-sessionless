// 第 21 条：收尾假调用（acp tokens=、空的 compress）从她的请求历史里藏掉
// 用法：node case-junk.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.context-hide.json', 'local-bridge.context-dump', 'local-bridge.context-dump.json', 'local-bridge.status.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
let hook = null; const sent = []
const inner = { on: (ev, fn) => { if (ev === 'llm/stream') hook ??= fn }, llm: { stream: (o) => { sent.push(o); return 'streamed' } } }
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: () => {}, effect: (fn) => fn(), logger: { warn: () => {} }, inject: (_deps, fn) => fn(inner) }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const send = (messages) => { const o = Object.freeze({ provider: 'deepseek-account', messages }); hook(o, () => { sent.push(o); return 'next' }); return sent.at(-1).messages }
const ids = (ms) => ms.map((m) => m.id).join(' ')
const filler = Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: '旧话' + i }] }))
const R = (id) => ({ type: 'reasoning', text: 'End. Minimal. Wait.', id })
const call = (id, name, args = '{}') => ({ type: 'tool-call', id, name, arguments: args })
const res = (id, callId, isError = true) => ({ id, role: 'tool', toolCallId: callId, isError, content: [{ type: 'text', text: isError ? 'Error' : 'ok' }] })
const user = (id, text = '（QQ 私聊 · 他 · qq:private:111111111）\n早') => ({ id, role: 'user', content: [{ type: 'text', text }] })
const asst = (id, ...content) => ({ id, role: 'assistant', content })
// 一轮：发 QQ → 收尾假调用 → 报错 → 补一句
const turn = (p, junkBlocks, results = [res(p + 'jr', p + 'jc')]) => [
  user(p + 'u'),
  asst(p + 'a1', R(), call(p + 'c1', 'im_send', '{"text":"早"}')),
  res(p + 'r1', p + 'c1', false),
  asst(p + 'aj', ...junkBlocks),
  ...results,
  asst(p + 'a3', { type: 'text', text: '发了。' }),
]

const base = [...filler, ...turn('A', [R(), call('Ajc', 'acp tokens=')])]
const out1 = send(base)
ok(ids(out1) === ids(base.filter((m) => m.id !== 'Aaj' && m.id !== 'Ajr')), 'a) 已经收尾的那轮：acp tokens= 那步和报错结果一起藏掉，其余原样、顺序不变')
ok(base.length === 26 && !Object.isFrozen(base), 'b) 原来的消息数组没被改动')

const inflight = [...filler, user('Bu'), asst('Ba1', R(), call('Bc1', 'im_send', '{}')), res('Br1', 'Bc1', false), asst('Baj', R(), call('Bjc', 'acp tokens=')), res('Bjr', 'Bjc')]
ok(send(inflight) === inflight, 'c) 假调用是最后一条 assistant 消息（这一轮还没完）：不藏，她得先看到报错')

const mixed = [...filler, ...turn('C', [R(), { type: 'text', text: '发了。' }, call('Cjc', 'compress')])]
ok(send(mixed) === mixed, 'd) 有正文的那步不动（重放信息按块序号对）')

const blank = [...filler, ...turn('D', [R(), { type: 'text', text: ' \n' }, call('Djc', 'compress', '')])]
ok(!ids(send(blank)).includes('Daj') && !ids(sent.at(-1).messages).includes('Djr'), 'e) 只有空白正文 + 空的 compress（报错）：藏掉')

const okCompress = [...filler, ...turn('E', [R(), call('Ejc', 'compress')], [res('Ejr', 'Ejc', false)])]
ok(send(okCompress) === okCompress, 'f) 空的 compress 没报错：不动')
const realCompress = [...filler, ...turn('F', [R(), call('Fjc', 'compress', '{"ranges":["m00012"]}')])]
ok(send(realCompress) === realCompress, 'g) 带内容的 compress 报错：不动（那是她真想压缩）')

const longEcho = [...filler, ...turn('G', [R(), call('Gjc', '<acp type="assistant"', '{"x":"m00175</acp>"}')])]
ok(!ids(send(longEcho)).includes('Gaj'), 'h) 名字是 <acp …、参数不空的回声：藏掉')

const noResult = [...filler, ...turn('H', [R(), call('Hjc', 'acp tokens=')], [])]
ok(send(noResult) === noResult, 'i) 找不到结果的不动')

const withReal = [...filler, ...turn('I', [R(), call('Ijc', 'acp tokens='), call('Ijc2', 'im_send', '{}')], [res('Ijr', 'Ijc'), res('Ijr2', 'Ijc2', false)])]
ok(send(withReal) === withReal, 'j) 跟真调用在同一步：不动')

const status = [...filler, ...turn('J', [R(), call('Jjc', 'acp_status')])]
ok(send(status) === status, 'k) acp_status 之类的真工具名报错：不动')

const notHers = [...filler.map((m) => m.role === 'user' ? { ...m, content: [{ type: 'text', text: '别的会话' }] } : m), asst('Kaj', R(), call('Kjc', 'acp tokens=')), res('Kjr', 'Kjc'), asst('Ka3', { type: 'text', text: 'x' })]
ok(send(notHers) === notHers, 'l) 不是她的请求：不动')

const two = [...filler, ...turn('L', [R(), call('Ljc', 'acp tokens=')]), ...turn('M', [call('Mjc', 'compress', {})])]
const out2 = send(two)
ok(two.length - out2.length === 4 && ids(out2).includes('La3') && ids(out2).includes('Mr1') && ids(out2).endsWith('Ma3'), 'm) 两轮各一个：都藏，arguments 是对象 {} 也算空')

writeFileSync(join(PDIR, 'local-bridge.context-hide.json'), JSON.stringify({ ids: ['f3'] }))
const out3 = send(base)
ok(!ids(out3).includes('f3') && !ids(out3).includes('Aaj') && out3.length === 23, 'n) 和他让藏的清单一起用：两边都生效')
rmSync(join(PDIR, 'local-bridge.context-hide.json'), { force: true })

const out4 = send(base)
const roles = out4.map((m) => m.role)
ok(roles.every((r, i) => i === 0 || !(r === 'assistant' && roles[i - 1] === 'assistant') || out4[i - 1].id.startsWith('f')), 'o) 藏完以后假调用前后不会出现两条 assistant 挨着')

// 旧历史归档以后：请求变短、带抬头的来信都收进了总结。主会话按编号认
const short = [{ id: 'cp', role: 'user', content: [{ type: 'text', text: '（自动生成的总结）' }] }, user('Pu', '还在吗'), ...turn('P', [R(), call('Pjc', 'acp tokens=')]).slice(1), user('Pw', '在')]
const sendAs = (extra) => { const o = Object.freeze({ provider: 'deepseek-account', messages: short, ...extra }); hook(o, () => { sent.push(o); return 'next' }); return sent.at(-1).messages }
ok(!ids(sendAs({ sessionId: 'session-main' })).includes('Paj'), 'p) 主会话归档以后很短、没有带抬头的来信：照样认得出是她')
ok(sendAs({ sessionId: 'session-other' }) === short, 'q) 别的会话一样的内容：不动')
ok(sendAs({ sessionId: 'session-main', purpose: 'session.title_v2' }) === short, 'r) 主会话起标题的旁路请求：不动')
ok(sendAs({}) === short, 's) 没有会话编号：还是看历史')
process.exit()
