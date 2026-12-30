// 她的上下文：在 llm/stream 里藏起指定消息（工具调用成对去掉）+ 一次性上下文清单
// 用法：node case-hide.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, utimesSync } from 'node:fs'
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
const ticks = []
globalThis.setInterval = (fn) => { ticks.push(fn); return 0 }
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const l = {}; const effects = []
// 假 llm 服务：local-bridge 在 llm/stream 上挂钩子；sent 记下最后真正送出去的请求
let hook = null; const sent = []
const inner = { on: (ev, fn) => { if (ev === 'llm/stream') hook ??= fn }, llm: { stream: (o) => { sent.push(o); return 'streamed' } } }
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: () => undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {} }, inject: (_deps, fn) => fn(inner) }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const send = (messages, provider = 'deepseek-account') => { const o = Object.freeze({ provider, messages }); const r = hook(o, () => { sent.push(o); return 'next' }); return r }
const filler = Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: '旧话' + i }] }))
const msgs = [
  { id: 'u1', role: 'user', content: [{ type: 'text', text: '（QQ 私聊 · 他 · qq:private:111111111）\n早' }] },
  { id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'im_send', arguments: '{}' }] },
  { id: 't1', role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '已发到' }] },
  { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'I told him good morning.' }] },
  { id: 'u2', role: 'user', content: [{ type: 'text', text: '（QQ 群 9876543 · qq:group:9876543）\n群里那堆' }] },
  { id: 'a3', role: 'assistant', content: [{ type: 'tool-call', id: 'c3', name: 'im_send', arguments: '{}' }] },
  { id: 't3', role: 'tool', toolCallId: 'c3', content: [{ type: 'text', text: '已发到' }] },
  { id: 'u3', role: 'user', content: [{ type: 'text', text: '晚上好' }] },
  ...filler,
]
send(msgs)
ok(sent.at(-1).messages === msgs, 'a) 没有藏的清单：请求原样放行')
writeFileSync(join(PDIR, 'local-bridge.context-hide.json'), JSON.stringify({ ids: ['a2', 'u2', 't3'] }))
send(msgs)
ok(JSON.stringify(sent.at(-1).messages.slice(0, 4).map((m) => m.id)) === JSON.stringify(['u1', 'a1', 't1', 'u3']) && sent.at(-1).messages.length === 24, 'b) 历史里藏掉指定的；工具结果被藏，它的调用也一起去掉')
ok(Object.isFrozen(msgs) === false && msgs.length === 28, 'c) 原来的消息数组没被改动')
writeFileSync(join(PDIR, 'local-bridge.context-dump'), '')
send(filler.concat([{ id: 'x', role: 'user', content: [{ type: 'text', text: '别的会话' }] }]))
ok(existsSync(join(PDIR, 'local-bridge.context-dump')), 'd) 不是她的请求不拍清单')
send(msgs)
const dump = JSON.parse(readFileSync(join(PDIR, 'local-bridge.context-dump.json'), 'utf8'))
ok(dump.count === 24 && dump.rows[1].head.startsWith('[调用 im_send]') && !existsSync(join(PDIR, 'local-bridge.context-dump')), 'e) 她的请求：清单写出来了（藏后的样子），标记用掉')
rmSync(join(PDIR, 'local-bridge.context-hide.json'), { force: true })
const sysMsg = (id) => ({ id, role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: '提示 ' + id }] })
send([sysMsg('s1'), ...msgs.slice(0, 4), sysMsg('s2'), ...msgs.slice(4), sysMsg('s3')])
const sysLeft = sent.at(-1).messages.filter((m) => m.role === 'system').map((m) => m.id)
ok(JSON.stringify(sysLeft) === '["s3"]' && sent.at(-1).messages.length === 29, 'f) 她的请求只留最新一份系统提示')
send([sysMsg('s1'), ...filler, sysMsg('s2')])
ok(sent.at(-1).messages.filter((m) => m.role === 'system').length === 2, 'g) 别人的请求不动')
// DSH 0.2.3 起：每段一个文字块，记在 source.sections；平常只追加改动的那几段，换整份才带 reset。会话开头第一份也不带 reset
const part = (id, reset, ...names) => ({ id, role: 'system', source: { kind: 'system-prompt', sections: names.map((name, contentIndex) => ({ name, state: 'active', contentIndex })), ...(reset ? { reset: true } : {}) }, content: names.map((name) => ({ type: 'text', text: name + ' @' + id })) })
const kept = (list) => { send(list); return JSON.stringify(sent.at(-1).messages.filter((m) => m.role === 'system').map((m) => m.id)) }
ok(kept([part('p1', false, 'fish:identity', 'fish:notes'), ...msgs.slice(0, 4), part('p2', false, 'fish:notes'), ...msgs.slice(4), part('p3', false, 'fish:notes')]) === '["p1","p2","p3"]', 'h) 开头那份不带 reset、后面只追加改动：一条都不扔，身份段还在')
ok(kept([part('p1', true, 'fish:identity', 'fish:notes'), ...msgs.slice(0, 4), part('p2', false, 'fish:notes'), ...msgs.slice(4), part('p3', false, 'fish:notes')]) === '["p1","p2","p3"]', 'i) 压缩后重建的整份（带 reset）在最前：它和后面的改动都留')
ok(kept([part('p1', false, 'fish:identity'), ...msgs.slice(0, 4), part('p2', false, 'fish:notes'), ...msgs.slice(4, 9), part('p3', true, 'fish:identity', 'fish:notes'), ...msgs.slice(9), part('p4', false, 'fish:notes')]) === '["p3","p4"]', 'j) 中途换过整份：更早的才扔')
// 藏掉的来信后面正好是一条系统提示改动：整句拿掉，改动前面就没有来信了，DeepSeek 的适配器会拒绝整个请求
{
  const turn = (n) => [{ id: 'u' + n, role: 'user', content: [{ type: 'text', text: '（QQ 私聊 · 他 · qq:private:111111111）\n第 ' + n + ' 句' }] }, { id: 'a' + n, role: 'assistant', content: [{ type: 'text', text: '嗯 ' + n }] }]
  const list = [part('p1', false, 'fish:identity'), ...turn('一'), part('p2', false, 'fish:notes'), ...turn('二'), ...turn('三'), ...filler]
  writeFileSync(join(PDIR, 'local-bridge.context-hide.json'), JSON.stringify({ ids: ['u二', 'u三'] }))
  send(list)
  const out = sent.at(-1).messages
  const at = out.findIndex((m) => m.id === 'p2')
  ok(out[at + 1]?.id === 'u二' && out[at + 1].role === 'user' && out[at + 1].content[0].text === '（这句收起来了）' && out[at + 2].id === 'a二', 'k) 只剩系统提示改动的空档留一句占位')
  ok(!out.some((m) => m.id === 'u三') && !JSON.stringify(out).includes('第 二 句'), 'l) 别处照旧整条去掉，藏掉的原话也不在了')
  // 修改时间定成桥的钟的现在：测试的钟从中午起走，上午跑时文件看着都是几小时前写的、早稳了，同一拍里换进等长的名单桥就不重读（Windows 上一拍有十几毫秒）
  const hideOnly = (ids, messages) => {
    const file = join(PDIR, 'local-bridge.context-hide.json')
    writeFileSync(file, JSON.stringify({ ids })); const now = new Date(); utimesSync(file, now, now)
    send(messages)
    return sent.at(-1).messages
  }
  const text = (m) => m?.content.map((b) => b.text).join('')
  const one = hideOnly(['u二'], list)
  ok(one.length === list.length && text(one.find((m) => m.id === 'u二')) === '（这句收起来了）' && !JSON.stringify(one).includes('第 二 句'), 'm) 只藏一句、正好换成占位：条数没变也要换上')
  for (const tick of ticks) { try { tick() } catch { /* 别的定时活儿在这里跑不起来，不管 */ } }
  ok(JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).contextHidden === 1, 'm2) 换成占位的那句也算进状态里的「藏了几条」')
  const tail = [...filler, ...turn('一'), part('p8', false, 'fish:notes'), turn('四')[0]]
  ok(text(hideOnly(['u四'], [part('p1', false, 'fish:identity'), ...tail]).at(-1)) === '（这句收起来了）', 'n) 藏的是最末尾那句：也留占位')
  const time = { id: 'time', role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: '几点了' }] }
  const crowd = hideOnly(['u二'], [part('p1', false, 'fish:identity'), ...turn('一'), part('p2', false, 'fish:notes'), time, ...turn('二'), ...filler, ...turn('三')])
  ok(!crowd.some((m) => m.id === 'u二') && crowd.some((m) => m.id === 'time'), 'o) 空档里还有别的来信：不用占位')
  // 「失败后继续」是一条空的 user 消息，适配器会跳过它，不算来信
  const retry = { id: 'retry', role: 'user', source: { kind: 'retry' }, content: [] }
  const again = hideOnly(['u二'], [part('p1', false, 'fish:identity'), ...turn('一'), part('p2', false, 'fish:notes'), turn('二')[0], retry, turn('二')[1], ...filler, ...turn('三')])
  ok(text(again.find((m) => m.id === 'u二')) === '（这句收起来了）', 'p) 空档里只剩「继续」那条空消息：留占位')
  // 一步里并行调两个工具、只藏一个结果：另一个结果也要跟着去掉，不然它找不到自己的调用
  const pair = [
    { id: 'a9', role: 'assistant', content: [{ type: 'tool-call', id: 'c8', name: 'x', arguments: '{}' }, { type: 'tool-call', id: 'c9', name: 'y', arguments: '{}' }] },
    { id: 't8', role: 'tool', toolCallId: 'c8', content: [{ type: 'text', text: '甲' }] }, { id: 't9', role: 'tool', toolCallId: 'c9', content: [{ type: 'text', text: '乙' }] },
  ]
  for (const id of ['t8', 't9']) ok(!hideOnly([id], [...msgs, ...pair, ...turn('五')]).some((m) => ['a9', 't8', 't9'].includes(m.id)), `q) 并行的两个工具只藏 ${id}：调用和两个结果一起去掉`)
}
for (const f of ['local-bridge.context-hide.json', 'local-bridge.context-dump.json']) rmSync(join(PDIR, f), { force: true })
process.exit()
