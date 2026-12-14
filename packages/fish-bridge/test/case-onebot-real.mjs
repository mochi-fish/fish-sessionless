// 第 55 条：真的 onebot 入站代码：兔私聊「看一眼」以后马上数送到她那儿的条数。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { need } from './_lib/upstream.mjs'
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 桥第 40 条：拿 onebot 真的入站代码（InboundPipeline.processInbound、normalizeOneBot11、
// OneBotConnection.prototype.onFrame、0.10.0 才有的 createPokeHandler、MediaStore、cq.js）接上桥副本，0.9.19 和 0.10.0 都要过：
//   F1 兔在 QQ 私聊单独说「看一眼」：0.10.0 在前面加「[HH:MM] 」，照样放行 screen_look
//   F2 引用里的图：只由桥那份严的下载器下（只下 QQ 图床、最多 3 张、不下内网），onebot 自己不下，就地标成「[图片:文件名]」「[表情包:文件名]」
//   F3 戳一戳：0.10.0 的 pokeEnabled 照默认开着（模拟配置里漏写），她收到的条数和 0.9.19 一样（桥截下就不再往下交）
// ChatBridge 是假的，但照 onebot bridge.js 的接线全走 this.*（桥换的原型方法才生效）；DNS、网络是假的，不出网（套离线挡板跑）。
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> node case-onebot-real.mjs <local-bridge 副本> <临时目录>
//   onebot 只读 import；拆开的包要找得到它自己的依赖（connection.js 要 ws），比如旁边有到 node_modules 的联接
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createRequire, syncBuiltinESMExports } from 'node:module'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-onebot-real.mjs <bridge copy> <tmp dir>')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { force: true })
const LIB = need('ONEBOT_LIB')
const realLib = pathToFileURL(LIB).href
const version = (() => { try { return JSON.parse(readFileSync(join(LIB, '..', 'package.json'), 'utf8')).version } catch { return '?' } })()
const hasPoke = existsSync(join(LIB, 'poke.js'))
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const MEDIA = join(DSH, 'media', 'onebot')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
for (const f of ['chat', 'inbound', 'cq', 'media', 'connection']) writeFileSync(join(lib, f + '.js'), `export * from '${realLib}/${f}.js'\n`)
// 名单照本机 cordis.patch.yml 的 dsh-onebot 段（allowFrom 有两个号，adminUsers 只有兔）；主媒体库 allowPrivateHosts: true 也照它
const POLICY = { dmPolicy: 'allowlist', groupPolicy: 'allowlist', allowFrom: ['111111111', '222222222'], groupAllowFrom: ['987654321'], adminUsers: ['111111111'], allowAllUsers: false }
writeFileSync(join(lib, 'bridge.js'), [
  `import { InboundPipeline, normalizeOneBot11 } from '${realLib}/inbound.js'`,
  `import { MediaStore } from '${realLib}/media.js'`,
  'export class ChatBridge {',
  '  constructor () {',
  `    this.deps = { policy: ${JSON.stringify(POLICY)}, connection: { selfId: '123456789' } }`,
  '    this.settings = new Map(); this.dispatched = []; this.sent = []',
  '    this.inbound = new InboundPipeline({',
  '      call: (a, p) => this.guardedConnectionCall(a, p), selfId: () => this.deps.connection.selfId, policy: this.deps.policy,',
  '      getChat: () => undefined, getSettings: (c) => { if (!this.settings.has(c)) this.settings.set(c, {}); return this.settings.get(c) }, sweepIdleChats: async () => {},',
  `      media: new MediaStore(${JSON.stringify(MEDIA)}, 6, 2048, { maxBytes: 20 * 1024 * 1024, allowPrivateHosts: true }), tryHandleCommand: async () => false, isSilenced: () => false,`,
  '      buildBody: (t, m, c) => this.buildBody(t, m, c), expandQuote: (id, v) => this.expandQuote(id, v),',
  '      dispatchFollowup: (c, t, r, n, o) => this.dispatchFollowup(c, t, r, n, o), sendToChat: (c, t) => this.sendToChat(c, t), log: () => {},',
  "      config: { ignoreSelf: true, requireMention: true, botQQ: '', restrictedMemberPrefix: true, rateLimitPerMinute: 1000, dedupWindowSeconds: 300, replyCountsAsMention: false, atAllCountsAsMention: false, wakeNamesAdmin: [], wakeNamesMember: [], gifFramesEnabled: false },",
  '    })',
  '  }',
  '  async handleInbound (event) { const inbound = normalizeOneBot11(event); if (inbound !== null) await this.processInbound(inbound) }',
  '  async processInbound (inbound) { await this.inbound.processInbound(inbound) }',
  '  async buildBody (t, m, c) { return this.inbound.buildBody(t, m, c) }',
  '  expandQuote (id, v) { return this.inbound.expandQuote(id, v) }',
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async dispatchFollowup (c, t, r, n) { this.dispatched.push({ c, t, r, n }) }',
  '  async sendToChat (c, t) { this.sent.push({ c, t }); return [1] }',
  '  async sendSegments () { return 1 }',
  '  async guardedConnectionCall (action, params) { return globalThis.__qq(action, params) }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
// 1–7 秒的定时器缩 50 倍（桥给群里戳一戳排的 2–5 秒）；8 秒以上（下图的整段时限、MediaStore 每张 30 秒）不动
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 && ms < 8000 ? Math.max(1, ms / 50) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

// 假 DNS、假网络：QQ 图床解析到外网地址，lan.example 是内网
const require = createRequire(import.meta.url)
const dnsp = require('node:dns/promises')
dnsp.lookup = async (host, opts) => {
  const address = /qpic\.cn$|qq\.com\.cn$/.test(host) ? '1.2.3.4' : host === 'lan.example' ? '192.0.2.50' : '93.184.216.34'
  return opts?.all ? [{ address, family: 4 }] : { address, family: 4 }
}
syncBuiltinESMExports()
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 9)])
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(64, 7)])
const fetched = []
const guardFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input)
  let host = ''
  try { host = new URL(url).hostname } catch { /* 不是网址 */ }
  // 别的一律不出网：套了离线挡板就交给它（它会记下来），没套就直接报错
  if (!/qpic\.cn$|lan\.example$|example\.com$|qq\.com\.cn$/.test(host)) {
    if (guardFetch?.name === 'offlineGuardFetch') return guardFetch(input, init)
    throw new Error(`no network in test: ${host}`)
  }
  fetched.push(url)
  return new Response(new URL(url).pathname.endsWith('.gif') ? GIF : PNG, { status: 200 })
}
const quoted = new Map()
globalThis.__qq = async (action, params) => {
  if (action === 'get_msg') { const d = quoted.get(Number(params.message_id)); if (d === undefined) throw new Error('not found'); return d }
  if (action === 'get_group_msg_history') return { messages: [] }
  return {}
}

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; let guardFn = null
const WATCH_NAMES = ['screen_look', 'hear_now', 'hear_recent', 'hearing', 'mouth_say']
const tools = { guard: (fn) => { guardFn = fn; return () => {} }, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set(WATCH_NAMES) }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => fn(), logger: { warn: () => {}, info: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(120)
{ const { ChatBridge: CB_ } = await import(pathToFileURL(join(lib, 'bridge.js')).href); const t0_ = Date.now(); while (Date.now() - t0_ < 5000 && String(CB_.prototype.dispatchFollowup).includes('this.dispatched.push')) await sleep(20) } // 等桥接上 onebot（机器忙时 120 毫秒不够）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: () => () => {}, restrict: () => () => {} }, on: () => {} }
for (const fn of l['agent/created'] ?? []) fn({ agent: main })
for (const fn of l['tools/change'] ?? []) fn()
const emit = (type, data = {}) => { for (const fn of l['session/event'] ?? []) fn({ id: 'session-main' }, { type, data }) }
const deliver = (req = prompts.at(-1)) => { emit('turn/start'); emit('user/message', { source: { kind: 'user', rpcId: req.requestId }, content: [{ type: 'text', text: req.content[0].text }] }) }
const status = () => { try { return JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')) } catch { return {} } }
console.log(`  onebot ${version}（${LIB}），poke.js ${hasPoke ? '有' : '没有'}，fetch 挡板 ${guardFetch?.name || '(无名)'}`)

// 真的 onFrame（桥已经换过原型），连接对象照 onebot index.js 接线；0.10.0 的戳一戳伪消息照默认开着（模拟配置里漏写 pokeEnabled）
const conn = Object.create(OneBotConnection.prototype)
conn.pending = new Map(); conn.log = () => {}; conn.selfId = '123456789'
let inbound
conn.onMessage = (ev) => { inbound = b.handleInbound(ev) }
conn.onMeta = () => {}
if (hasPoke) {
  const { createPokeHandler } = await import(`${realLib}/poke.js`)
  conn.onNotice = createPokeHandler({ pokeEnabled: true, selfId: () => conn.selfId, dispatch: (ev) => { void b.handleInbound(ev) }, log: () => {} })
}
// onFrame 同步交出消息，不返回处理它的 Promise。等这一帧处理完再取结果、重置下载计数。
const frame = (o) => {
  inbound = undefined
  conn.onFrame(Buffer.from(JSON.stringify(o)))
  return inbound
}
let mid = 7000
const T0 = Math.floor(Date.now() / 1000) - 120
const text = (t) => ({ type: 'text', data: { text: t } })
const pm = (uid, message) => ({ post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: 123456789, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: uid === 111111111 ? '白兔' : '朋友' } })
const gm = (uid, nick, message) => ({ post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 123456789, group_id: 987654321, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: nick, card: nick } })
const CAT = 111111111, MEMBER = 22222

// ---- F1：兔私聊「看一眼」 ----
let n = prompts.length
await frame(pm(CAT, [text('看一眼')]))
const l1 = prompts.slice(n)
ok(l1.length === 1, `l1) 兔私聊「看一眼」送到她那里（${l1.length} 条）${version.startsWith('0.10') ? '：' + JSON.stringify(l1[0]?.content?.[0]?.text?.split('\n')[1] ?? '').slice(0, 40) : ''}`)
deliver()
ok(guardFn({ name: 'screen_look', arguments: {}, agent: main }) === undefined, 'l2) 这一轮 screen_look 放行（0.10.0 私聊前面的「[HH:MM] 」先去掉了）')
emit('turn/end')
n = prompts.length
await frame(pm(CAT, [text('别看一眼')]))
deliver()
ok(/这次没看/.test(guardFn({ name: 'screen_look', arguments: {}, agent: main }) ?? ''), 'l3) 「别看一眼」照旧不算')
emit('turn/end')
await frame(pm(CAT, [text('看一眼\n这个窗口')]))
deliver()
ok(/这次没看/.test(guardFn({ name: 'screen_look', arguments: {}, agent: main }) ?? ''), 'l4) 多行的照旧不算')
emit('turn/end')

// ---- F2：引用里的图 ----
const img = (url, file = 'f.png', sub = 0) => ({ type: 'image', data: { file, url, sub_type: sub } })
let qid = 5000
const quote = (sender, nick, message) => { const id = ++qid; quoted.set(id, { message_id: id, sender: { user_id: sender, nickname: nick }, message, raw_message: '' }); return id }
const reply = (id) => ({ type: 'reply', data: { id: String(id) } })
const at = { type: 'at', data: { qq: '123456789' } }
const lastText = () => prompts.at(-1)?.content?.[0]?.text ?? ''
const sayQuoted = async (q, words) => {
  fetched.length = 0
  const start = prompts.length
  await frame(gm(CAT, '白兔', [reply(q), at, text(words)]))
  return prompts.slice(start)
}

let got = await sayQuoted(quote(MEMBER, '群友甲', [text('看这个'), img('https://gchat.qpic.cn/gchatpic_new/1/a.png')]), ' 这是啥')
let t = got.at(-1)?.content?.[0]?.text ?? ''
ok(got.length === 1 && /\[引用\]群友甲: 看这个\[图片:media_[^\]\\/]+\.png\]/.test(t) && !t.includes('引用里的图片'), `q1) 引用群友的一张图：就地标成「[图片:文件名]」，没有 onebot 另起一行的「[引用里的图片:…]」`)
ok(fetched.length === 1 && fetched[0].includes('gchat.qpic.cn'), `q1b) 这张图只下了一次（桥那份严的下载器；onebot 自己没下）：${fetched.length} 次`)
ok(/-x$/.test(got.at(-1)?.requestId ?? ''), 'q1c) 引用的是群友：这一轮标 x')
got = await sayQuoted(quote(MEMBER, '群友乙', [img('https://gchat.qpic.cn/s.gif', 's.gif', 1)]), ' 这表情包')
t = lastText()
ok(/\[引用\]群友乙: \[表情包:media_[^\]\\/]+\.gif\]/.test(t) && !t.includes('引用里的图片'), 'q2) 引用里的表情包（sub_type 1）：标成「[表情包:文件名]」')
got = await sayQuoted(quote(MEMBER, '群友丙', [img('http://lan.example/x.png', 'x.png'), img('https://example.com/y.png', 'y.png')]), ' 这两张')
t = lastText()
ok(fetched.length === 0 && t.includes('[引用]群友丙: [图片][图片]'), `q3) 不是 QQ 图床的（内网、外网）：一张都不下，留「[图片]」（fetched ${JSON.stringify(fetched)}）`)
got = await sayQuoted(quote(MEMBER, '群友丁', [1, 2, 3, 4, 5].map((i) => img(`https://gchat.qpic.cn/m${i}.png`, `m${i}.png`))), ' 五张')
t = lastText()
ok(fetched.length === 3 && (t.match(/\[图片:media_/g) ?? []).length === 3 && (t.match(/\[图片\]/g) ?? []).length === 2, `q4) 五张图只下前 3 张，后两张留「[图片]」（fetched ${fetched.length}）`)
got = await sayQuoted(quote(CAT, '白兔', [text('我的图'), img('https://gchat.qpic.cn/cat.png', 'cat.png')]), ' 看我这张')
ok(/-a$/.test(got.at(-1)?.requestId ?? '') && /\[图片:media_/.test(lastText()), 'q5) 引用兔自己的图：照样下，这一轮标 a')
await sleep(100)
// 让状态落盘：借 agent/created 写一次
for (const fn of l['agent/created'] ?? []) fn({ agent: { session: { id: 'flush', header: { cwd: 'C:/tmp' } }, ctx: { tools, on: () => {} } } })
const sq = status().quote ?? {}
ok(sq.state === 'on' && sq.images === 6 && sq.hostRefused === 2 && sq.mismatch === 0, `q6) status.quote：images ${sq.images}、hostRefused ${sq.hostRefused}、mismatch ${sq.mismatch}（第 38 条的计数照常）`)

// ---- F3：戳一戳 ----
const poke = (o) => frame({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 123456789, time: T0, ...o })
const pseudo = () => prompts.some((p) => /\[戳一戳\]/.test(p.content[0].text) && /<user_message/.test(p.content[0].text))
n = prompts.length
poke({ group_id: 987654321, user_id: MEMBER, target_id: 123456789 }); await sleep(400)
let pk = prompts.slice(n)
ok(pk.length === 1 && pk[0].content[0].text.includes('有人戳了你一下') && !pseudo(), `p1) 群友戳她：她收到桥那一条「有人戳了你一下」，没有 onebot 的「[戳一戳]」伪消息（${pk.length} 条）`)
n = prompts.length
await sleep(150) // 过了 onebot 的「同一人 3 秒」（缩过）也还在桥的 2 分钟里
poke({ group_id: 987654321, user_id: MEMBER, target_id: 123456789 }); await sleep(400)
ok(prompts.length === n, `p2) 同一个群友过一会儿再戳：桥的「同群 2 分钟一次」照样挡住（${prompts.length - n} 条）`)
n = prompts.length
poke({ user_id: 222222222, target_id: 123456789 }); await sleep(300)
ok(prompts.length === n, `p3) 白名单里另一个人私聊戳她：不送（私聊只认兔）（${prompts.length - n} 条）`)
n = prompts.length
poke({ user_id: CAT, target_id: 123456789 }); await sleep(300)
pk = prompts.slice(n)
ok(pk.length === 1 && pk[0].content[0].text.includes('（兔戳了戳你）'), `p4) 兔私聊戳她：只收到一条（${pk.length} 条）`)
ok(!pseudo() && b.dispatched.length === 0, 'p5) 整个过程里没有 onebot 的戳一戳伪消息，也没有退回 onebot 自己的旧会话')
process.exit(process.exitCode ?? 0)
