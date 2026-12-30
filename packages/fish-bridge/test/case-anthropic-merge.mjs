// local-bridge 第 9 条：走 Anthropic 时把同一空档里的 system / developer 消息合成一条
// 用法：node case-anthropic-merge.mjs <桥副本> <临时目录>
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish')
mkdirSync(join(FISHROOT, 'home'), { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

// 假宿主：llm/stream 瀑布（prepend 插最前，next() 不带参数），最内层记下真正送到适配器的请求
const streamHooks = []
const sent = []
const runStream = (options) => {
  const chain = [...streamHooks]
  const next = () => { const h = chain.shift(); return h ? h(options, next) : (sent.push(options), 'stream') }
  return next()
}
const llm = { stream: (options) => runStream(options) }
const ctx = {
  tools: { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} },
  get: () => undefined,
  on: () => {},
  effect: () => {},
  inject: (deps, cb) => { if (deps.includes('llm')) cb({ llm, on: (ev, fn, opts) => { if (ev === 'llm/stream') { if (opts?.prepend) streamHooks.unshift(fn); else streamHooks.push(fn) } } }) },
  logger: { warn: () => {} },
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
// 再挂一个普通监听者（像 trillion-context），确认它照常被调用
let otherCalls = 0
streamHooks.push((options, next) => { otherCalls += 1; return next() })

const S = (text) => Object.freeze({ role: 'system', content: [{ type: 'text', text }] })
const U = (text) => Object.freeze({ role: 'user', content: [{ type: 'text', text }] })
const A = (text) => Object.freeze({ role: 'assistant', content: [{ type: 'text', text }] })
const D = (id, ...blocks) => Object.freeze({ role: 'developer', id, content: blocks })
const req = (provider, messages) => Object.freeze({ provider, model: 'm', messages: Object.freeze(messages), sessionId: 's1' })

// pi-ai 的放法：中途的 system / developer 压到下一条 assistant 前（或末尾）一起放；数一数有几处连着两条以上
const piViolations = (messages) => {
  let i = 0; while (i < messages.length && messages[i].role === 'system') i += 1
  let pending = 0; let bad = 0
  for (const m of messages.slice(i)) {
    if ((m.role === 'system' && m.content.some((b) => b.type === 'text' && b.text)) || (m.role === 'developer' && m.content.length > 0)) pending += 1
    else if (m.role === 'assistant') { if (pending > 1) bad += 1; pending = 0 }
  }
  if (pending > 1) bad += 1
  return bad
}

// a) 非 Anthropic 原样放行
sent.length = 0
const r0 = req('deepseek-account', [S('p0'), U('u'), S('p1'), D('d1', { type: 'tool-removal', toolName: 'x' }), A('a')])
runStream(r0)
ok(sent.length === 1 && sent[0] === r0, 'a) 不是 Anthropic 的请求原样放行，不重发')

// b) Anthropic，空档里 S + D：合成一条，保留 D 的 id，文字是最新的系统提示，工具增减照留
sent.length = 0; otherCalls = 0
const r1 = req('anthropic', [S('p0'), U('u1'), A('a1'), S('p1'), U('u2'), U('time'), D('d1', { type: 'tool-removal', toolName: 'x' }), A('a2'), U('u3'), S('p2'), U('u4')])
ok(piViolations(r1.messages) === 1, 'b0) 合并前按 pi-ai 的放法有 1 处 [system, system, assistant]')
runStream(r1)
const m1 = sent[0]?.messages ?? []
const merged = m1.find((m) => m.role === 'developer')
ok(sent.length === 1 && sent[0] !== r1 && piViolations(m1) === 0, 'b) 合成后没有连着的 system，请求只送出去一次')
ok(merged?.id === 'd1' && merged.content[0].text === 'p1' && merged.content[1].type === 'tool-removal' && !m1.some((m) => m.role === 'system' && m.content[0].text === 'p1'), 'b2) 并进工具增减那条，保留它的 id；单独那条系统提示去掉')
ok(m1.filter((m) => m.role === 'user').length === 5 && m1.filter((m) => m.role === 'assistant').length === 2 && m1.some((m) => m.role === 'system' && m.content[0].text === 'p2'), 'b3) 用户消息、回复、末尾单独那条更新都在')
ok(otherCalls === 1 && sent[0].sessionId === 's1', 'b4) 别的监听者只被调用一次，sessionId 带着')

// c) 同一段历史再发一次，合出来的一模一样（缓存不受影响）
sent.length = 0
runStream(req('anthropic', [...r1.messages]))
ok(JSON.stringify(sent[0].messages) === JSON.stringify(m1), 'c) 同一段历史每次合出来都一样')

// d) 空档里两份系统提示、没有工具增减：只留最新那份
sent.length = 0
runStream(req('anthropic', [S('p0'), U('u1'), S('p1'), U('u2'), S('p2'), U('u3'), A('a1')]))
const m2 = sent[0].messages
ok(piViolations(m2) === 0 && m2.filter((m) => m.role === 'system').map((m) => m.content[0].text).join(',') === 'p0,p2', 'd) 两份系统提示只留最新的')

// d2) DSH 0.2.3 起平常只追加改动的那几段（有 sections、没有 reset），每段一个文字块：同一空档里的改动合成一条，段和块都不丢
const P = (id, reset, ...texts) => Object.freeze({ id, role: 'system', content: texts.map((text) => ({ type: 'text', text })), source: { kind: 'system-prompt', sections: texts.map((name, contentIndex) => ({ name, state: 'active', contentIndex })), ...(reset ? { reset: true } : {}) } })
const mergeGap = (...gap) => { sent.length = 0; runStream(req('anthropic', [P('p0', false, '身份', '便条'), U('u1'), ...gap, U('u2'), A('a1')])); return sent[0].messages }
const texts = (m) => m?.content.filter((b) => b.type === 'text').map((b) => b.text).join('|')
const m3 = mergeGap(P('p1', false, '改甲', '改乙'), P('p2', false, '改丙'))
ok(piViolations(m3) === 0 && m3.filter((m) => m.role === 'system').map(texts).join(' / ') === '身份|便条 / 改甲|改乙|改丙', 'd2) 空档里两条都只有改动：合成一条，每段都在、各占一块')
const m4 = mergeGap(P('p1', false, '改甲'), P('p2', true, '新身份', '新便条'), P('p3', false, '改丙'), D('d9', { type: 'tool-removal', toolName: 'x' }))
const d9 = m4.find((m) => m.role === 'developer')
ok(piViolations(m4) === 0 && d9?.id === 'd9' && texts(d9) === '新身份|新便条|改丙' && d9.content.at(-1).type === 'tool-removal', 'd3) 空档里换过整份：从整份留起，并进工具增减那条')

// d4) 合成一条的 source 要写清并进来的每一段：后面的监听者（trillion-context）按 sections 判哪条改动已被盖掉，少写一段那段就可能被折掉
const N = (id, extra, ...pairs) => Object.freeze({ id, role: 'system', content: pairs.flatMap(([name, text]) => [{ type: 'text', text: '换掉 ' + name }, { type: 'text', text }]), source: { kind: 'system-prompt', sections: pairs.map(([name], i) => ({ name, state: 'active', contentIndex: 2 * i + 1, noticeIndex: [2 * i] })), ...extra } })
const only = (list) => list.filter((m) => m.role === 'system').at(-1)
const named = (m) => m.source.sections.map((s) => `${s.name}=${m.content[s.contentIndex]?.text}<${s.noticeIndex.map((i) => m.content[i]?.text)}>`).join('|')
const m5 = only(mergeGap(N('p1', {}, ['乙', 'B2']), N('p2', {}, ['甲', 'A2'], ['丙', 'C2'])))
ok(named(m5) === '乙=B2<换掉 乙>|甲=A2<换掉 甲>|丙=C2<换掉 丙>' && m5.source.kind === 'system-prompt' && !('reset' in m5.source), 'd4) 合成一条：sections 写全，contentIndex、noticeIndex 指着合并后的块，没换整份就不带 reset')
const m6 = only(mergeGap(N('p1', {}, ['丁', 'D1']), N('p2', { reset: true, complete: true }, ['甲', 'A2']), N('p3', {}, ['乙', 'B2'])))
ok(named(m6) === '甲=A2<换掉 甲>|乙=B2<换掉 乙>' && m6.source.reset === true && m6.source.complete === true, 'd5) 里面有整份：reset、complete 留着')
const m7 = only(mergeGap(S('旧宿主整份'), N('p2', {}, ['甲', 'A2'])))
ok(texts(m7) === '旧宿主整份|换掉 甲|A2' && !Array.isArray(m7.source.sections), 'd6) 里面有旧宿主的整份（没有 sections）：合出来的也不写 sections，照样算整份')

// d7) 她的工具增减已经并进基线，那几条 developer 消息宿主对不上账会整条扔掉：系统提示的改动不能并进去，不然跟着一起没了
sent.length = 0
runStream(Object.freeze({ ...req('anthropic', [P('p0', false, '身份'), U('u1'), A('a1'), P('p1', false, '改甲'), U('u2'), D('dh', { type: 'tool-addition', toolName: 'new_tool' }), A('a2'), U('u3')]),
  sessionId: 'session-main', tools: [{ name: 'new_tool' }], toolHistory: { tools: [], updates: [{ messageId: 'dh', additions: [{ name: 'new_tool' }] }] } }))
const known = new Set(sent[0].toolHistory.updates.map((u) => u.messageId))
ok(sent[0].messages.filter((m) => m.role !== 'developer' || known.has(m.id)).some((m) => texts(m) === '改甲'), 'd7) 她的请求里系统提示改动和工具增减在同一空档：改动还在')

// e) 没有要合的 Anthropic 请求原样放行
sent.length = 0
const r3 = req('anthropic', [S('p0'), U('u1'), S('p1'), U('u2'), A('a1'), U('u3'), D('d2', { type: 'tool-addition', toolName: 'y' }), A('a2')])
runStream(r3)
ok(sent[0] === r3, 'e) 每个空档最多一条时原样放行（不重发、缓存前缀不变）')

// f) 一段编的长历史（照会话日志的样子：工具结果、中途的系统提示更新、工具增减；4 处空档里连着两条以上）：合并前后各数一遍
//    以前拿她真的会话日志还原；那份不能公开，这里照同样的形状编一段
const hist = [S('p0')]
let k = 0
const turn = () => { k += 1; hist.push(U(`u${k}`), A(`a${k}`), { role: 'tool', content: [] }, A(`a${k}b`)) }
for (let i = 0; i < 6; i++) turn()
hist.push(S('p1'), D('dv1', { type: 'tool-addition', toolName: 't1' })); turn() // 空档 1：系统提示 + 工具增减
hist.push(S('p2')); turn() // 只有一条：不算
hist.push(S('p3'), S('p4')); turn() // 空档 2：两份系统提示
hist.push(D('dv2', { type: 'tool-removal', toolName: 't1' }), S('p5')); turn() // 空档 3：工具增减在前、系统提示在后（两条以上工具增减的空档桥照设计不动，这里不编）
for (let i = 0; i < 4; i++) turn()
hist.push(S('p6'), U('time'), D('dv4', { type: 'tool-addition', toolName: 't2' })); turn() // 空档 4：中间夹一条时间旁白
for (let i = 0; i < 3; i++) turn()
const before = piViolations(hist)
sent.length = 0
runStream(req('anthropic', hist))
const after = piViolations(sent[0]?.messages ?? hist)
ok(before === 4 && after === 0, `f) 编的长历史：合并前 ${before} 处（就是那 4 个空档），合并后 ${after} 处`)
process.exit()
