// 第 55 条：引用别人的图再 @ 她，马上看那一轮里的「[图片:…]」和记号 x。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { need } from './_lib/upstream.mjs'
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 38 条：引用里的图。onebot 的 cq.js、inbound.js、media.js 用真的代码（ONEBOT_LIB），假的只有 ChatBridge、QQ 接口、DNS 和网络。
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> node case-quote-image.mjs <local-bridge 副本> <临时目录>   （只拿副本跑；不出网）
import { mkdirSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createRequire, syncBuiltinESMExports } from 'node:module'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-quote-image.mjs <bridge copy> <tmp dir>')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const realLib = pathToFileURL(need('ONEBOT_LIB')).href
const MEDIA = join(DSH, 'media', 'onebot')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
writeFileSync(join(lib, 'chat.js'), `export { groupAllowed } from '${realLib}/chat.js'\n`)
writeFileSync(join(lib, 'inbound.js'), `export { normalizeOneBot11 } from '${realLib}/inbound.js'\n`)
writeFileSync(join(lib, 'cq.js'), `export * from '${realLib}/cq.js'\n`)
writeFileSync(join(lib, 'media.js'), `export * from '${realLib}/media.js'\n`)
writeFileSync(join(lib, 'bridge.js'), [
  `import { segmentText, cqUnescape } from '${realLib}/cq.js'`,
  `import { wrapUserMessage } from '${realLib}/chat.js'`,
  'export class ChatBridge {',
  "  constructor () { this.calls = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'], adminUsers: [] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  // 和真的顺序一样：@ 判定 → 正文 buildBody → 展开引用 → 拼起来交给 dispatchFollowup
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; const body = await this.buildBody(m.text, m.media, m.chatId); const quote = m.replyId !== undefined ? await this.expandQuote(m.replyId, m.verified) : ''; const role = m.userId === '111111111' ? 'admin' : 'member'; await this.dispatchFollowup(m.chatId, wrapUserMessage([quote, body].filter((x) => x !== '').join('\\n'), m.userId, m.nickname), role, m.nickname) }",
  // 和真的 InboundPipeline.expandQuote 一样（inbound.js:441-466）
  "  async expandQuote (messageId, verifiedData) { try { const data = verifiedData ?? await this.guardedConnectionCall('get_msg', { message_id: Number(messageId) }); const segments = Array.isArray(data.message) ? data.message : undefined; const raw = typeof data.raw_message === 'string' ? data.raw_message : ''; const text = cqUnescape(segmentText(segments, raw)); if (text.trim() === '') return ''; const name = data.sender?.nickname ?? ''; return '[引用]' + (name !== '' ? name + ': ' : '') + text } catch { return '' } }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { return [1] }',
  '  async buildBody (text) { return text }',
  '  async guardedConnectionCall (action, params) { this.calls.push([action, params]); return globalThis.__qq(action, params) }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

// ---- 假 DNS：QQ 图床解析到公网，inner.qpic.cn 解析到内网 ----
const require = createRequire(import.meta.url)
const dnsp = require('node:dns/promises')
const dnsLog = []
dnsp.lookup = async (host, opts) => {
  dnsLog.push(host)
  const address = host === 'inner.qpic.cn' ? '192.0.2.5' : host.endsWith('qpic.cn') ? '1.2.3.4' : host === 'multimedia.nt.qq.com.cn' ? '1.2.3.5' : '93.184.216.34'
  return opts?.all ? [{ address, family: 4 }] : { address, family: 4 }
}
syncBuiltinESMExports()

// ---- 假网络 ----
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 9)])
const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(64, 7)])
const fetched = []
globalThis.fetch = async (input) => {
  const url = String(input?.url ?? input)
  fetched.push(url)
  const u = new URL(url)
  if (u.hostname === 'slow.qpic.cn') return new Promise(() => {})
  if (u.hostname === 'redir.qpic.cn') return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/x.png' } })
  if (u.hostname === 'redir2.qpic.cn') return new Response(null, { status: 302, headers: { location: 'https://inner.qpic.cn/x.png' } })
  if (u.hostname === 'nf.qpic.cn') return new Response('no', { status: 404 })
  if (u.hostname === 'big.qpic.cn') return new Response(Buffer.alloc(9 * 1024 * 1024, 1), { status: 200 })
  if (u.pathname.endsWith('.gif')) return new Response(GIF, { status: 200 })
  return new Response(PNG, { status: 200 })
}

// ---- 假 QQ 接口：get_msg 按 message_id 回，get_image 按 file 回 ----
const quoted = new Map()
const images = new Map()
let getMsgFails = false
globalThis.__qq = async (action, params) => {
  if (action === 'get_msg') { if (getMsgFails) throw new Error('timeout'); const d = quoted.get(Number(params.message_id)); if (d === undefined) throw new Error('not found'); return d }
  if (action === 'get_image') return images.get(params.file) ?? {}
  if (action === 'get_group_msg_history') return { messages: [] }
  return {}
}

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {}, info: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(80)
await (await import('./_lib/attach.mjs')).waitOnebotAttached(lib) // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { normalizeOneBot11 } = await import(`${realLib}/inbound.js`)
const b = new ChatBridge(); b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))

let mid = 1000
const T0 = Math.floor(Date.now() / 1000)
const groupEv = (uid, nick, message) => ({ post_type: 'message', message_type: 'group', sub_type: 'normal', self_id: 123456789, group_id: 987654321, user_id: uid, message_id: ++mid, time: T0, message, raw_message: '', sender: { user_id: uid, nickname: nick, card: nick } })
const at = { type: 'at', data: { qq: '123456789' } }
const text = (t) => ({ type: 'text', data: { text: t } })
const reply = (id) => ({ type: 'reply', data: { id: String(id) } })
const img = (url, file = 'f.png', sub = 0) => ({ type: 'image', data: { file, url, sub_type: sub } })
let qid = 5000
const quote = (sender, nick, message, raw = '') => { const id = ++qid; quoted.set(id, { message_id: id, sender: { user_id: sender, nickname: nick }, message, raw_message: raw }); return id }
const say = async (uid, nick, message) => { const m = normalizeOneBot11(groupEv(uid, nick, message)); if (m === null) throw new Error('真的 normalize 返回 null'); await b.processInbound(m) }
const CAT = 111111111, MEMBER = 22222, FISHQQ = 123456789
const last = () => prompts.at(-1)
const lastText = () => last()?.content?.[0]?.text ?? ''
const mark = () => /-([amx])$/.exec(String(last()?.requestId ?? ''))?.[1]
const mediaFiles = () => readdirSync(MEDIA).filter((f) => f.startsWith('media_'))
const status = () => { try { return JSON.parse(require('node:fs').readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).quote ?? {} } catch { return {} } }

ok(typeof ChatBridge.prototype.expandQuote === 'function' && ChatBridge.prototype.expandQuote.toString().includes('expandQuoteBridge'), 'q0) 桥接管了 expandQuote（第 48 条起外面多一层，记引用原串）')

// ---- q1. 兔引用群友的图 @ 她：她看到下下来的图；get_msg 一次；这一轮标 x ----
let calls0 = b.calls.length
let q = quote(MEMBER, '群友甲', [img('https://gchat.qpic.cn/gchatpic_new/1/a.png')])
await say(CAT, '白兔', [reply(q), at, text(' 这是啥')])
let t = lastText()
ok(/\[引用\]群友甲: \[图片:media_[^\]]+\.png\]/.test(t), 'q1) 引用里的图下下来了，写成「[图片:media_….png]」')
ok(b.calls.slice(calls0).filter(([a]) => a === 'get_msg').length === 1, 'q1b) get_msg 只调一次')
ok(mark() === 'x', 'q1c) 引用的是群友的：这一轮标 x（有别人的话）')
ok(mediaFiles().length === 1, 'q1d) 媒体目录里多了一张')

// ---- q2. 引用兔自己的、她自己的：不标 x ----
q = quote(CAT, '白兔', [img('https://gchat.qpic.cn/b.png')])
await say(CAT, '白兔', [reply(q), at, text(' 看这个')])
ok(mark() === 'a' && /\[图片:media_/.test(lastText()), 'q2) 引用兔自己的图：照下，不标 x')
q = quote(FISHQQ, '大肥鱼', [img('https://gchat.qpic.cn/c.png')])
await say(CAT, '白兔', [reply(q), at, text(' 你发的')])
ok(mark() === 'a', 'q2b) 引用她自己的：不标 x')

// ---- q3. 只引用文字：也算别人的话（兔定的），不下载 ----
let f0 = fetched.length
q = quote(MEMBER, '群友乙', [text('今晚吃啥')])
await say(CAT, '白兔', [reply(q), at, text(' 你说呢')])
ok(mark() === 'x' && lastText().includes('[引用]群友乙: 今晚吃啥') && fetched.length === f0, 'q3) 引用群友的字：标 x、原文照旧、不下载')

// ---- q4. 群友自己引用别人的图 @ 她：是群友那一轮（m），图照下 ----
q = quote(33333, '群友丙', [img('https://gchat.qpic.cn/d.png')])
await say(MEMBER, '群友甲', [reply(q), at, text(' 鱼鱼看')])
ok(mark() === 'm' && /\[图片:media_/.test(lastText()), 'q4) 群友引用图 @ 她：m，图照下（和群友直接发图一样）')

// ---- q5. 表情包、普通图、商城表情混在一起：按顺序贴对 ----
q = quote(MEMBER, '群友甲', [img('https://gchat.qpic.cn/s.gif', 's.gif', 1), text('配'), img('https://multimedia.nt.qq.com.cn/download?id=1', 'p.png', 0), { type: 'mface', data: { url: 'https://gxh.vip.qq.com/club/m.gif', summary: '[喵]' } }])
await say(CAT, '白兔', [reply(q), at])
t = lastText()
ok(/\[引用\]群友甲: \[表情包:media_[^\]]+\.gif\]配\[图片:media_[^\]]+\]\[表情包:media_[^\]]+\.gif\]/.test(t), 'q5) 表情包、普通图、商城表情：顺序和标签都对')

// ---- q6. 5 张图：只下前 3 张 ----
f0 = fetched.length
q = quote(MEMBER, '群友甲', [1, 2, 3, 4, 5].map((i) => img(`https://gchat.qpic.cn/n${i}.png`, `n${i}.png`)))
await say(CAT, '白兔', [reply(q), at])
t = lastText()
ok((t.match(/\[图片:media_/g) ?? []).length === 3 && (t.match(/\[图片\]/g) ?? []).length === 2 && fetched.length - f0 === 3, 'q6) 5 张只下前 3 张，后两张留「[图片]」')

// ---- q7. 404：留「[图片]」，消息照常送到 ----
q = quote(MEMBER, '群友甲', [img('https://nf.qpic.cn/x.png')])
const before = prompts.length
await say(CAT, '白兔', [reply(q), at, text(' 咋了')])
ok(prompts.length === before + 1 && lastText().includes('[引用]群友甲: [图片]') && lastText().includes('咋了'), 'q7) 下不来：留「[图片]」，消息照常送她')

// ---- q8. 不是 QQ 图床：不下 ----
f0 = fetched.length
for (const u of ['https://evil.example/a.png', 'http://127.0.0.1/a.png', 'http://[::1]/a.png', 'http://192.0.2.40:8080/a.png', 'file:///C:/x.png']) {
  q = quote(MEMBER, '群友甲', [img(u)])
  await say(CAT, '白兔', [reply(q), at])
  ok(lastText().includes('[引用]群友甲: [图片]'), `q8) ${u}：不下，留「[图片]」`)
}
ok(fetched.length === f0, 'q8b) 上面几个一次网络请求都没发')

// ---- q9. QQ 图床跳到本机、跳到解析成内网的主机：第二跳拒 ----
f0 = fetched.length
q = quote(MEMBER, '群友甲', [img('https://redir.qpic.cn/a.png')])
await say(CAT, '白兔', [reply(q), at])
ok(lastText().includes('[图片]') && !fetched.slice(f0).some((u) => u.includes('127.0.0.1')), 'q9) 跳到 127.0.0.1：不跟')
f0 = fetched.length
q = quote(MEMBER, '群友甲', [img('https://redir2.qpic.cn/a.png')])
await say(CAT, '白兔', [reply(q), at])
ok(lastText().includes('[图片]') && !fetched.slice(f0).some((u) => u.includes('inner.qpic.cn')), 'q9b) 跳到解析成 10.x 的主机：不跟')

// ---- q10. 超过 8MB：不留半截文件 ----
const n0 = mediaFiles().length
q = quote(MEMBER, '群友甲', [img('https://big.qpic.cn/huge.png')])
await say(CAT, '白兔', [reply(q), at])
ok(lastText().includes('[图片]') && mediaFiles().length === n0, 'q10) 超过 8MB：不下，不留文件')

// ---- q11. 只有 file：问 get_image，地址也只收 QQ 图床 ----
images.set('hash1.png', { url: 'https://gchat.qpic.cn/h1.png', file: 'hash1.png' })
images.set('hash2.png', { url: 'https://evil.example/h2.png', file: 'hash2.png' })
q = quote(MEMBER, '群友甲', [{ type: 'image', data: { file: 'hash1.png', sub_type: 0 } }])
await say(CAT, '白兔', [reply(q), at])
ok(/\[图片:media_/.test(lastText()) && b.calls.some(([a, p]) => a === 'get_image' && p.file === 'hash1.png'), 'q11) 只有 file：问 get_image，下下来了')
f0 = fetched.length
q = quote(MEMBER, '群友甲', [{ type: 'image', data: { file: 'hash2.png', sub_type: 0 } }])
await say(CAT, '白兔', [reply(q), at])
ok(lastText().includes('[图片]') && fetched.length === f0, 'q11b) get_image 给的不是 QQ 图床：不下')

// ---- q12. 一直不回：8 秒（测试里缩短）后照常送她 ----
q = quote(MEMBER, '群友甲', [img('https://slow.qpic.cn/s.png')])
const t0 = Date.now()
// 只加速故意不回的这一次。正常取图还要写盘，不能把它的期限也缩成几十毫秒。
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? ms / 100 : ms, ...a)
try {
  await say(CAT, '白兔', [reply(q), at, text(' 慢')])
} finally {
  globalThis.setTimeout = realTimeout
}
ok(lastText().includes('[图片]') && lastText().includes('慢') && Date.now() - t0 < 3000, 'q12) 下载一直不回：超时以后照常送她')

// ---- q13. 被引用人昵称里写着「[图片]」：只换正文里的 ----
q = quote(MEMBER, '[图片]', [img('https://gchat.qpic.cn/e.png')])
await say(CAT, '白兔', [reply(q), at])
ok(/\[引用\]\[图片\]: \[图片:media_/.test(lastText()), 'q13) 昵称里的「[图片]」不动，正文里的换')

// ---- q14. 有人手打了「[图片]」：对不上，不换 ----
f0 = fetched.length
q = quote(MEMBER, '群友甲', [text('[图片]'), img('https://gchat.qpic.cn/f.png')])
await say(CAT, '白兔', [reply(q), at])
ok(lastText().includes('[引用]群友甲: [图片][图片]') && fetched.length === f0, 'q14) 正文里有手打的「[图片]」：对不上，原样不下')

// ---- q15. 引用里的语音、视频、文件：不碰 ----
const c0 = b.calls.length
q = quote(MEMBER, '群友甲', [{ type: 'record', data: { file: 'v.amr', url: 'https://gchat.qpic.cn/v.amr' } }, { type: 'video', data: { file: 'v.mp4', url: 'https://gchat.qpic.cn/v.mp4' } }])
f0 = fetched.length
await say(CAT, '白兔', [reply(q), at])
ok(fetched.length === f0 && !b.calls.slice(c0).some(([a]) => a === 'get_record' || a === 'get_file'), 'q15) 语音、视频：不下载、不转写')

// ---- q16. get_msg 出错：空引用，消息照常送，不标 x ----
getMsgFails = true
q = quote(MEMBER, '群友甲', [img('https://gchat.qpic.cn/g.png')])
await say(CAT, '白兔', [reply(q), at, text(' 还在吗')])
getMsgFails = false
// 正文里那个「[引用]」是 onebot 自己留的记号（原来就有）；展开的那一行「[引用]群友甲: …」不该出现
ok(!lastText().includes('[引用]群友甲') && lastText().includes('还在吗') && mark() === 'a', 'q16) get_msg 出错：空引用、照常送、不标 x')

// ---- q17. 核过的引用（onebot 的 @ 判定那一步拿到的）：不再调 get_msg ----
const verified = { message_id: 9999, sender: { user_id: MEMBER, nickname: '群友甲' }, message: [img('https://gchat.qpic.cn/v.png')], raw_message: '' }
const m17 = normalizeOneBot11(groupEv(CAT, '白兔', [reply(9999), at]))
m17.verified = verified
const g0 = b.calls.filter(([a]) => a === 'get_msg').length
await b.processInbound(m17)
ok(b.calls.filter(([a]) => a === 'get_msg').length === g0 && /\[图片:media_/.test(lastText()), 'q17) 核过的引用直接用，不再调 get_msg')

// ---- q18. 两条消息前后脚：x 各算各的 ----
const qa = quote(MEMBER, '群友甲', [text('a')])
const qb = quote(CAT, '白兔', [text('b')])
await Promise.all([say(CAT, '白兔', [reply(qa), at, text(' 1')]), say(CAT, '白兔', [reply(qb), at, text(' 2')])])
const marks = prompts.slice(-2).map((p) => ({ x: /-x$/.test(p.requestId), one: p.content[0].text.includes(' 1') }))
ok(marks.every((m) => m.x === m.one), 'q18) 两条同时来：引用群友的那条标 x，引用兔的那条不标')

// ---- q14b. 表情包的标签被人照着打了一遍：个数对不上，整段不换 ----
f0 = fetched.length
q = quote(MEMBER, '群友甲', [text('[表情包:dup.gif]'), img('https://gchat.qpic.cn/dup.gif', 'dup.gif', 1)])
await say(CAT, '白兔', [reply(q), at])
ok(fetched.length === f0 && !/\[表情包:media_/.test(lastText()), 'q14b) 表情包标签被手打了一遍：对不上，不下、不换')

// ---- q19. 状态 ----
await sleep(50)
const st = status()
ok(st.state === 'on' && st.images >= 8 && st.quotedOthers >= 3 && st.mismatch >= 2 && st.hostRefused >= 4, `q19) 状态：on、下了图、记了引用别人、拼法对不上、不是 QQ 图床（${JSON.stringify(st)}）`)
ok(st.failed <= 8, 'q19b) 不是 QQ 图床的没算进下载失败')
ok(!existsSync(join(MEDIA, 'x.png')), 'q20) 没有写到别处')

// ---- q21. 停用桥：expandQuote 还原成 onebot 原来的 ----
for (const d of effects) if (typeof d === 'function') d()
ok(!ChatBridge.prototype.expandQuote.toString().includes('quoteWithImages'), 'q21) 停用以后 expandQuote 还原了')
process.exit(process.exitCode ?? 0)
