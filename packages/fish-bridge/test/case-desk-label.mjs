// 第 23 条：他在桌面上直接打的字，发给模型时带来源；别的消息不动
// 用法：node test-desk-label.mjs <local-bridge 副本> <临时目录>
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
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined }
const ctx = { tools, get: () => undefined, on: () => {}, effect: (fn) => fn(), logger: { warn: () => {} }, inject: (_deps, fn) => fn(inner) }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
const send = (messages) => { const o = Object.freeze({ provider: 'deepseek-account', messages }); hook(o, () => { sent.push(o); return 'next' }); return sent.at(-1).messages }
const LABEL = '（桌面 · 兔直接打的，写在这里兔看得到）'
const filler = Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: '（QQ 私聊 · 他 · qq:private:111111111）\n旧' + i }] }))
const desk = (id, text) => ({ id, role: 'user', source: { kind: 'user', rpcId: 'uuid-' + id, clientTimeZone: 'Asia/Tokyo' }, content: [{ type: 'text', text }] })
const qq = { id: 'q1', role: 'user', source: { kind: 'user', rpcId: 'im-qq-1' }, content: [{ type: 'text', text: '（QQ 私聊 · 他 · qq:private:111111111）\n早' }] }
const wake = { id: 'w1', role: 'user', source: { kind: 'fish-wake' }, content: [{ type: 'text', text: ' ' }] }
const time = { id: 't1', role: 'user', source: { kind: 'time-context', form: 'snapshot', sections: [] }, content: [{ type: 'text', text: 'Time sampled' }] }

const d1 = desk('d1', '我早打完了')
const messages = [...filler, d1, qq, wake, time]
const out = send(messages)
const by = (id) => out.find((m) => m.id === id)
ok(by('d1').content[0].text === LABEL + '\n我早打完了', 'a) 桌面打字开头带来源，原话一字不动')
ok(d1.content[0].text === '我早打完了' && messages.at(-1) === time, 'b) 原来的消息对象和数组没被改，DSH 的记录不受影响')
ok(by('q1') === qq && by('w1') === wake && by('t1') === time, 'c) QQ、叫醒、时间快照不动（它们要么有自己的标注，要么不是人说的）')
ok(by('d1').source === d1.source, 'd) source 留着，后面的钩子照样认')
const again = send(messages)
ok(JSON.stringify(again) === JSON.stringify(out), 'e) 同样的历史两次请求逐字相同，缓存不受影响')

const img = { id: 'd2', role: 'user', source: d1.source, content: [{ type: 'image', data: 'x' }, { type: 'text', text: '看这个' }] }
const out2 = send([...filler, img]).find((m) => m.id === 'd2')
ok(out2.content[0].type === 'image' && out2.content[1].text === LABEL + '\n看这个', 'f) 带图的那条：标在文字块上，图不动')
const onlyImg = { id: 'd3', role: 'user', source: d1.source, content: [{ type: 'image', data: 'x' }] }
const out3 = send([...filler, onlyImg]).find((m) => m.id === 'd3')
ok(out3.content[0].text === LABEL && out3.content[1].type === 'image', 'g) 只发图的那条：补一块来源文字')

const plain = [...filler, qq]
ok(send(plain) === plain, 'h) 没有桌面打字时请求原样过去')
process.exit()
