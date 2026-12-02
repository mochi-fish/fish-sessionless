// 第 35 条 × 夜里那一轮：「今天你在 QQ 上说过话的地方」按真发出去的校正
// 用法：node case-teach-night.mjs <local-bridge 副本> <临时目录>   （只拿副本跑）
import { mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.night.json', 'local-bridge.reach.json', 'local-bridge.after.json']) rmSync(join(PDIR, f), { force: true })
const clearTeach = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.teach.json')) rmSync(join(PDIR, f), { force: true }) }
clearTeach()
process.on('exit', () => { try { clearTeach() } catch { /* 尽力 */ } })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const day0 = new Date(); day0.setHours(0, 0, 0, 0)
const at = (clock, plusDays = 0) => { const [h, m] = clock.split(':').map(Number); const d = new Date(day0); d.setDate(d.getDate() + plusDays); d.setHours(h, m, 0, 0); return d.getTime() }
const G = 'qq:group:987654321', O = 'qq:private:111111111'
// 会话日志里的 im_send 调用（第 6 条只数原样写着 qq: 的）
const call = (time, chat) => ({ type: 'tool/call', seq: 1, time, data: { name: 'im_send', arguments: JSON.stringify({ chat, text_zh_cn: 'x' }) } })
const lines = [
  call(at('12:00'), G), // X：兔没让发
  call(at('13:00'), G), // Y：兔放行了
  call(at('14:00'), 'group:987654321'), // Z：不带 qq: 写的，兔放行了（日志这边没数到）
  call(at('15:00'), O), // V：还排着
  call(at('16:00'), O), // 教学模式关着时直接发的
].map((e) => JSON.stringify(e)).join('\n') + '\n'
const logDir = join(DSH, 'sessions', '--home--', 'session-main')
mkdirSync(logDir, { recursive: true })
writeFileSync(join(logDir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(lines)))
const item = (id, atClock, address, rawQq, state, extra = {}, plusDays = 0, session = 'session-main') =>
  ({ id, at: at(atClock, plusDays), session, address, rawQq, ja: 'x', text: id, role: 'admin', context: [], state, ...extra })
writeFileSync(join(PDIR, 'local-bridge.teach.json'), JSON.stringify({
  on: true,
  notes: [],
  items: [
    item('t-x', '12:00', G, true, 'dropped', { decidedAt: at('12:30') }),
    item('t-y', '13:00', G, true, 'sent', { decidedAt: at('13:10'), sentAt: at('13:10'), sentText: 'y' }),
    item('t-z', '14:00', G, false, 'sent', { decidedAt: at('14:10'), sentAt: at('14:10'), sentText: 'z' }),
    item('t-w', '22:00', G, true, 'done', { pick: 'cat', pickedAt: at('10:00'), sentAt: at('10:00'), sentText: 'w' }, -1), // 昨天交的，今天才发
    item('t-v', '15:00', O, true, 'pending'),
    item('t-old', '11:00', G, true, 'dropped', { decidedAt: at('11:10') }, 0, 'session-old'), // 别的会话的，不算
  ],
}))

const realNow = Date.now
let fake = at('22:00')
Date.now = () => fake
const ticks = []
globalThis.setInterval = (fn, ms) => { if (ms === 60_000) ticks.push(fn); return 0 }
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req) } }
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => { fn() }, logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
new ChatBridge().onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const tick = async (clock, plusDays = 0) => { fake = at(clock, plusDays); for (const fn of ticks) await fn(); await sleep(20) }
const assemble = () => l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))

await tick('23:40')
ok(prompts.length === 1 && prompts[0].requestId.startsWith('sys-night-'), 'a) 夜里那一轮照常来')
const sec = (await assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
// 群：日志里 qq: 的今天 2 次（X、Y）；X 没发 -1；Z 写的不带 qq:、今天发了 +1；W 昨天交的、今天发了 +1 → 3
// 兔的私聊：日志 2 次（V、关着时直接发的那次）；V 还排着 -1 → 1
ok(sec.includes('QQ 群 987654321（3 次）'), 'b) 群里：兔没让发的减掉，不带 qq: 写的和昨天交今天发的补上，别的会话的不算（3 次）')
ok(sec.includes('QQ 私聊 · 兔（1 次）'), 'c) 兔的私聊：还排着的那次减掉，直接发的那次留着（1 次）')
process.exit()
