// 夜里那一轮：一天快过完、她静下来了，叫醒她一次；只给处境，不派活
// 用法：node case-night.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import zlib from 'node:zlib'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.night.json', 'local-bridge.reach.json', 'local-bridge.after.json']) rmSync(join(PDIR, f), { force: true })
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
const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

// 她的会话日志：今天 03:00 之前那条算昨天；claude:desk 不算 QQ
const call = (time, chat) => ({ type: 'tool/call', seq: 1, time, data: { name: 'im_send', arguments: JSON.stringify({ chat, text: 'x' }) } })
const lines = [
  call(at('02:00'), 'qq:group:987654321'),
  call(at('12:00'), 'qq:group:987654321'), call(at('15:00'), 'qq:group:987654321'),
  call(at('18:00'), 'claude:desk'), call(at('20:00'), 'qq:private:111111111'),
  { type: 'tool/call', seq: 2, time: at('21:00'), data: { name: 'read_image', arguments: '{}' } },
].map((e) => JSON.stringify(e)).join('\n') + '\n'
const logDir = join(DSH, 'sessions', '--home--', 'session-main')
mkdirSync(logDir, { recursive: true })
writeFileSync(join(logDir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(lines)))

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
const ev = (type, data = {}) => { for (const fn of l['session/event']) fn({ id: 'session-main' }, { type, data }) }
const assemble = () => l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))
const nightState = () => { try { return JSON.parse(readFileSync(join(PDIR, 'local-bridge.night.json'), 'utf8')) } catch { return {} } }
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).night

await tick('23:10')
ok(prompts.length === 0, 'a) 23:10 还没到夜里那段：不叫')
await tick('23:40')
const p = prompts.at(-1)
ok(prompts.length === 1 && p.sessionId === 'session-main' && p.requestId.startsWith('sys-night-') && p.content[0].text === '（醒一醒）', 'b) 23:40 她静了一个多小时：往她自己的会话里叫一声「（醒一醒）」')
const sec = (await assemble()).sections.find((s) => s.name === 'local-bridge:night')?.text ?? ''
ok(sec.includes('现在是 23:40') && sec.includes('QQ 群 987654321（2 次）、QQ 私聊 · 兔（1 次）') && !sec.includes('claude'), 'c) 这一轮的处境：几点了、今天在哪儿说过几次话（03:00 前的、不是 QQ 的都不算）')
ok(!/日记|想一想|复盘|记一笔|写点/.test(sec) && sec.includes('是你自己的'), 'c2) 不派活：没有「写日记」「想一想」这类话，只说这一轮是她自己的')
ev('turn/start'); ev('assistant/message', { message: { content: [{ type: 'tool-call', name: 'her_recall' }, { type: 'tool-call', name: 'growth_commit' }, { type: 'text', text: '' }] } }); ev('turn/end', { reason: { kind: 'completed' } })
const st = status()
ok(st.lastOutcome === 'did' && st.lastTools.join(',') === 'her_recall,growth_commit' && !JSON.stringify(st).includes('text'), 'd) 回合结束：只记她动了哪些工具，不记写了什么')
const gone = (await assemble()).sections.find((s) => s.name === 'local-bridge:night')
ok(gone?.text === '' && /已经过去了/.test(gone.replacement), 'd2) 这一轮过去了，处境段跟着撤掉：推一份空的，DSH 才会说前面那份不算了（不推，它就一直算数）')
// 夜里那轮之后紧接着去找主人时，这一句会排在新处境后面：不能让人读成眼前这份也过去了
ok(!gone.replacement.includes('这一轮没人找你') && gone.replacement.includes('照这一轮的看'), 'd3) 撤的那句说清是以前那一轮，不引「这一轮没人找你」')
await tick('23:59')
await tick('01:00', 1)
ok(prompts.length === 1 && nightState().day === localDay(at('12:00')), 'e) 同一夜（过了零点也算）不再叫第二次')

// 第二天夜里：23:25 刚聊完，23:35 还不够静；23:46 才叫
fake = at('23:25', 1); ev('turn/start'); ev('turn/end', { reason: { kind: 'completed' } })
await tick('23:35', 1)
ok(prompts.length === 1, 'f) 她 10 分钟前刚说完话：先不叫')
ev('turn/start')
await tick('23:50', 1)
ok(prompts.length === 1, 'g) 她正在一轮里：不叫')
ev('turn/end', { reason: { kind: 'completed' } })
await tick('00:12', 2)
ok(prompts.length === 2 && nightState().day === localDay(at('12:00', 1)), 'h) 静够 20 分钟（00:12）：叫，算前一天那一夜')
ev('turn/start'); ev('assistant/message', { message: { content: [{ type: 'text', text: '……' }] } }); ev('turn/end', { reason: { kind: 'completed' } })
ok(status().lastOutcome === 'wrote' && status().lastTools.length === 0, 'h2) 只写了几个字、没动工具：记成 wrote')

// 第三天夜里：主动找他那一轮 30 分钟前刚叫过
writeFileSync(join(PDIR, 'local-bridge.reach.json'), JSON.stringify({ day: localDay(at('12:00', 2)), fired: 2, nextAt: at('23:59', 2), lastAt: at('23:15', 2) }))
fake = at('22:00', 2); ev('turn/start'); ev('turn/end', { reason: { kind: 'completed' } })
await tick('23:45', 2)
ok(prompts.length === 2, 'i) 主动找他那一轮 30 分钟前刚叫过：先不叫')
await tick('00:20', 3)
ok(prompts.length === 3, 'i2) 隔够一小时：叫')
ev('turn/start'); ev('turn/end', { reason: { kind: 'completed' } })
ok(status().lastOutcome === 'quiet', 'i3) 醒了什么也没做：记成 quiet')
process.exit()
