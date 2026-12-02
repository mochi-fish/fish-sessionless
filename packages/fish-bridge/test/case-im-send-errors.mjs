// 第 55 条：b3：im_send 结果的便条附在下一条送给她的消息后面，测的是紧接着送的那一条。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 桥第 47 条：im_send 发 QQ 出错分三种、三个调用方和教学便条拿到的结果、身份段 Mem 那段的新写法、删掉的死代码以后相关路径照常。
// 用法：node case-im-send-errors.mjs <local-bridge 副本> <临时目录>   （只拿副本跑：开头删掉副本旁边的 local-bridge.*.json，跑的时候还往那里写）
// 全是假的：onebot 是写在临时目录里的假模块，dsh-fish、Mem 都不接；不出网（setTimeout 大于 1 秒的按 1/200 跑，拆句的停顿也是）
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Readable } from 'node:stream'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node case-im-send-errors.mjs <bridge copy> <tmp dir>')
const PARITY_TEACH_PREFIX = readFileSync(pluginPath, 'utf8').includes("'/api/fish-bridge/teach'") ? '/api/fish-bridge/teach' : '/api/local-bridge/teach'
const parityAdmit = (c) => (req) => { const r = c.requestRejection(req); return r === undefined || r === null ? { peer: { signal: { aborted: false }, principal: { kind: 'owner' } } } : { rejection: r } }
if (/[\\/]\.dsh[\\/]local-plugins[\\/]/i.test(pluginPath)) throw new Error('只拿副本跑，不碰上线的桥')
const PDIR = dirname(pluginPath)
const clean = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { recursive: true, force: true }) }
clean()
process.on('exit', () => { try { clean() } catch { /* 尽力 */ } })
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const MEDIA = join(DSH, 'media', 'onebot')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(MEDIA, { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), [
  'export class OneBotConnection {',
  '  constructor () { this.seen = [] }',
  "  onFrame (data) { const f = JSON.parse(String(data)); if (f.post_type === 'notice') return 'ignored'; this.seen.push(String(data)); return 'handled' }",
  '}',
].join('\n'))
// 没有 sendSegments：第 28 条的卡片以前会退回 channel.send，现在不接（z4）
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.calls = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; await this.dispatchFollowup(m.chatId, m.text, m.kind === 'private' ? 'admin' : 'member', m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '  async buildBody (text) { return text }',
  "  async guardedConnectionCall (action) { this.calls.push({ action }); if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(MEDIA, 'chat-sessions.json'), JSON.stringify({ 'private:111111111': 'x', 'group:987654321': 'y' }))
writeFileSync(join(FISH, '从前的日子.md'), '# 从前的日子\n\n## 2026-10-28\n\n23:50 QQ 私聊 · 白兔(111111111)：晚安\n23:51 QQ 私聊 · 我：晚安。\n')
// 桌面 profile 里 nowledge-mem 的两个开关（和线上一样：都关着）
writeFileSync(join(DSH, 'profiles', 'desktop', 'cordis.patch.yml'), [
  '- id: nowledge-mem',
  '  name: nowledge-mem-deepseek-harness',
  '  config:',
  '    recallOnPrompt: false',
  '    syncOnTurnEnd: false',
  '',
].join('\n'))
// GIF 内容、.jpg 扩展名（以前桥会另存一份 .gif）
writeFileSync(join(MEDIA, 'media_9.jpg'), Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map(); const routes = []
const conn = { requestRejection: () => undefined }
conn.admit = parityAdmit(conn)
const inner = { webServer: { register: (o) => { routes.push(o); return () => {} } }, effect: (fn) => effects.push(fn()), get: (n) => (n === 'connection' ? conn : undefined) }
const MEM = ['memory_search', 'memory_add', 'memory_update', 'thread_search'].map((n) => 'mcp__nowledge_mem__' + n)
const BASE_VISIBLE = ['her_recall', 'growth_commit', 'her_leave', 'qq_history', 'search_context', 'decompress', 'compress', 'im_send', ...MEM]
let visible = new Set(BASE_VISIBLE)
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map([...visible].map((n) => [n, {}])), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = {
  tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn, opts) => { const arr = (l[ev] ??= []); if (opts?.prepend) arr.unshift(fn); else arr.push(fn) },
  effect: (fn) => effects.push(fn()), logger: { warn: () => {} },
  inject: (deps, fn) => { if (deps.length === 1 && deps[0] === 'webServer') fn(inner) },
}
const src = readFileSync(pluginPath, 'utf8')
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(80)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge()
let nextId = 100
let plan = [] // 每次 sendToChat 取一项：Error 就抛，别的照常发
b.sendToChat = async function (chatId, text) {
  const step = plan.shift()
  if (step instanceof Error) throw step
  this.sent.push({ chatId, text })
  return [String(++nextId)]
}
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const send = (chat, text) => registered.get('im_send').execute({ chat, text_ja_jp: 'テスト', text_zh_cn: text }, { agent: main })
const review = (args) => registered.get('im_review').execute(args, { agent: main })
const OWNER = '111111111'
let mid = 1
const pm = (text) => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: `private:${OWNER}`, text, media: [], messageId: String(++mid), nickname: '白兔' })
const toGroup = () => b.sent.filter((m) => m.chatId === 'group:987654321').map((m) => m.text)
const toOwner = () => b.sent.filter((m) => m.chatId === `private:${OWNER}`).map((m) => m.text)
const lastPrompt = () => prompts.at(-1)?.content?.[0]?.text ?? ''
const err = (name, message) => Object.assign(new Error(message), { name })
const NOTCONN = () => err('OneBotNotConnectedError', 'OneBot WebSocket not connected')
const CLOSED = () => err('OneBotNotConnectedError', 'OneBot WS closed (code 1006)')
const STOPPED = () => err('OneBotNotConnectedError', 'OneBot transport stopped')
const TIMEOUT = () => err('OneBotActionError', 'OneBot action send_msg timed out after 15000ms')
const REFUSED = () => err('OneBotActionError', 'OneBot action failed (retcode 1200): 消息发送失败')
const REFUSED_TIMEOUT = () => err('OneBotActionError', 'OneBot action failed (retcode 1200): Timeout: NTEvent sendMsg')
const api = async (method, path, body) => {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { method, url: PARITY_TEACH_PREFIX + path, headers: { host: '127.0.0.1:51234' } })
  const res = { code: 0, body: '', writeHead (c) { this.code = c }, end (s) { this.body = String(s ?? '') } }
  await routes[0].handler(req, res)
  let json = null
  try { json = JSON.parse(res.body) } catch { /* 不是 JSON */ }
  return { code: res.code, json }
}
const item = async (id) => (await api('GET', '/state')).json.items.find((it) => it.id === id)
const runChain = (hooks, args, last) => { const run = (i) => (i < hooks.length ? hooks[i](...args, () => run(i + 1)) : Promise.resolve(last)); return run(0) }
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))

ok(src.includes('const imSendOutcome = '), '0) 有 imSendOutcome（头注释那半作废：公开版头注释是重写的）')

// ---- a. im_send 发 QQ：三种结果 ----
let r = await send(`qq:private:${OWNER}`, '还没接上')
ok(r.ok === false && r.message === '没发出去：QQ 还没连上，过一会儿再发', `a0) 桥这边还没接上 onebot：确定没发，照旧说没发出去（${r.message}）`)
b.onSessionEvent()
r = await send(`qq:private:${OWNER}`, '在吗')
ok(r.ok === true && r.message === `已发到 qq:private:${OWNER}。` && toOwner().at(-1) === '在吗', 'a1) 发出去了：回执和原来一字不差')
ok(r.said === '在吗' && r.to === 'QQ 私聊' && JSON.stringify(r.who) === JSON.stringify({ id: 'owner', name: '' }) && r.scene === undefined && !JSON.stringify({ ...r, message: '' }).includes(OWNER),
  `a1b) 第 68 条：发到主人的私聊，值里多带 said（原话）、to「QQ 私聊」、who owner，没有号（${JSON.stringify({ ...r, message: undefined })}）`)
ok(JSON.stringify(registered.get('im_send').output.render({}, r)) === JSON.stringify([{ type: 'text', text: r.message }]), 'a1c) 第 68 条：她看到的回执只用 message')
let n0 = b.sent.length
plan = [NOTCONN()]
r = await send(`qq:private:${OWNER}`, '断着呢')
ok(r.ok === false && r.message === '没发出去：OneBot WebSocket not connected' && b.sent.length === n0, `a2) 发之前就没连上（文案正好是 OneBot WebSocket not connected）：没发出去（${r.message}）`)
plan = [REFUSED()]
r = await send(`qq:private:${OWNER}`, '被拒')
ok(r.ok === false && r.message.startsWith('没发出去：OneBot action failed (retcode 1200)'), `a3) QQ 那头 retcode 明确拒绝：没发出去（${r.message}）`)
ok(JSON.stringify(Object.keys(r).sort()) === JSON.stringify(['message', 'ok']), 'a3b) 第 68 条：没发出去的不带 said / to / who / scene')
for (const [tag, mk, why] of [['a4', TIMEOUT, '超时'], ['a5', CLOSED, '发出去之后断线（WS closed，同一个错误类、文案不同）'], ['a5b', STOPPED, 'transport stopped'], ['a5c', REFUSED_TIMEOUT, 'retcode 但文案是超时']]) {
  plan = [mk()]
  r = await send(`qq:private:${OWNER}`, '这句到没到')
  ok(r.ok === false && r.message.startsWith('不知道这句到没到（') && r.message.includes('可能已经发出去了') && r.message.includes(`先用 qq_history 翻一下 qq:private:${OWNER} 最近几条，再决定要不要重发`) && !r.message.includes('没发出去'),
    `${tag}) ${why}：不知道到没到，叫她先用 qq_history 翻一下（${r.message}）`)
}
plan = [{ ok: 1 }, CLOSED()]
n0 = b.sent.length
r = await send('qq:group:987654321', '第一句\n第二句\n第三句')
ok(r.ok === false && r.message.startsWith('前 1 条发出去了；第 2 条不知道到没到，后面 1 条没发（OneBot WS closed (code 1006)）') && b.sent.length === n0 + 1 && toGroup().at(-1) === '第一句', `a6) 拆句时中途断线：前 1 条到了、第 2 条不知道、后面 1 条没发（${r.message}）`)
plan = [{ ok: 1 }, NOTCONN()]
r = await send('qq:group:987654321', '甲\n乙')
ok(r.ok === false && r.message === '只发出去前 1 条，后面没发出去：OneBot WebSocket not connected', `a7) 拆句时第 2 条发之前就没连上：照旧「只发出去前 1 条」（${r.message}）`)
plan = [TIMEOUT()]
r = await send('qq:group:987654321', '一\n二\n三')
ok(r.ok === false && r.message.startsWith('第 1 条不知道到没到，后面 2 条没发（') && r.message.includes('qq_history 翻一下 qq:group:987654321'), `a8) 拆句时第 1 条就超时：第 1 条不知道、后面 2 条没发（${r.message}）`)
// 群里的发言记录（groupSpoke）：只记真发出去的那几条，不知道的那条不记
await sleep(40)
const gl = JSON.parse(readFileSync(join(PDIR, 'local-bridge.groups.json'), 'utf8'))?.groups?.['987654321']?.lines ?? []
const mine = gl.filter((x) => x.self).map((x) => x.text)
ok(mine.includes('第一句') && !mine.includes('第二句') && !mine.includes('第三句') && mine.includes('甲') && !mine.includes('乙') && !mine.includes('一') && !mine.includes('二'), `a9) 群里记下的她的话只有真发出去的那几条（${mine.join(' / ')}）`)
// 别的渠道照旧都算没发出去：claude:desk 写不进文件
mkdirSync(join(PDIR, 'local-bridge.claude-heard.jsonl'), { recursive: true })
r = await send('claude:desk', '写不进去')
ok(r.ok === false && r.message.startsWith('没发出去：') && !r.message.includes('qq_history'), `a10) 别的渠道（claude:desk）出错：照旧说没发出去（${r.message.slice(0, 40)}）`)
rmSync(join(PDIR, 'local-bridge.claude-heard.jsonl'), { recursive: true, force: true })
// 第 68 条：发到群、发到别人的私聊、只说了一半的
r = await send('qq:group:987654321', '群里一句')
ok(r.ok === true && r.said === '群里一句' && r.to === 'QQ 群' && r.scene === 'group' && r.who === undefined && !JSON.stringify({ ...r, message: '' }).includes('987654321'), `a11) 第 68 条：发到群，to「QQ 群」、scene group，没有 who、没有群号（${JSON.stringify({ ...r, message: undefined })}）`)
r = await send('qq:private:222222222', '跟别人说一句')
ok(r.ok === true && r.said === '跟别人说一句' && r.to === 'QQ 私聊' && r.who === undefined && r.scene === undefined, `a12) 第 68 条：发到别人的私聊，没有 who / scene（${JSON.stringify({ ...r, message: undefined })}）`)
plan = [{ ok: 1 }, NOTCONN()]
r = await send('qq:group:987654321', '前半\n后半')
ok(r.ok === false && r.said === undefined && r.to === undefined, `a13) 第 68 条：只发出去前几条的算没发成，不带 said（${r.message.slice(0, 30)}）`)
r = await send(`qq:private:${OWNER}`, '润：交给回复器的那句')
ok(r.ok === true && r.said === '交给回复器的那句', `a14) 第 68 条：开头的「润：」去掉以后才是发出去的那句（回复器没配，照她写的发）（${r.said}）`)

// ---- b. 教学模式：放行、不发了的便条、im_review ----
r = await api('POST', '/mode', { on: true })
ok(r.code === 200 && r.json.on === true, 'b0) 打开教学模式')
const queue = async (chat, text) => /这条是 (t-[0-9a-z-]+)）/.exec(String((await send(chat, text)).message))?.[1]
const id1 = await queue('qq:group:987654321', '放行时超时的那句')
n0 = b.sent.length
plan = [TIMEOUT()]
r = await api('POST', '/act', { id: id1, action: 'approve' })
let it = await item(id1)
ok(r.code === 409 && it.state === 'pending' && /^不知道这句到没到（/.test(it.error) && b.sent.length === n0, `b1) 放行时不知道到没到：照旧退回待审（保守，算没说过），面板上写明不知道（${it.error.slice(0, 30)}）`)
r = await api('POST', '/act', { id: id1, action: 'drop' })
ok(r.code === 200, 'b2) 兔点不发了')
await pm('嗯')
let lp = lastPrompt()
ok(lp.includes(`的「放行时超时的那句」（${id1}），兔放行时不知道发出去没有，可以翻一下那个聊天的记录看看；兔没有再放行。）`) && !lp.includes('qq_history') && !lp.includes('放行时发不出去'),
  `b3) 便条：说「兔放行时不知道发出去没有」，不说「没发出去」，不写工具名（${lp.split('\n').find((x) => x.includes(id1)) ?? ''}）`)
const id2 = await queue('qq:group:987654321', '前一句\n后一句')
plan = [{ ok: 1 }, CLOSED()]
r = await api('POST', '/act', { id: id2, action: 'approve' })
it = await item(id2)
ok(r.code === 200 && it.state === 'sent' && toGroup().at(-1) === '前一句' && /第 2 条不知道到没到/.test(it.error), `b4) 放行时拆句发到一半断线：前 1 条到了就算发了（state sent），面板上写明第 2 条不知道`)
await pm('好')
lp = lastPrompt()
ok(lp.includes(`兔放行了。前 1 条发出去了；第 2 条不知道到没到（OneBot WS closed (code 1006)），可以翻一下那个聊天的记录看看。）`) && !lp.includes('qq_history'), `b5) 便条照实说前 1 条到了、第 2 条不知道（${lp.split('\n').find((x) => x.includes(id2)) ?? ''}）`)
const id3 = await queue('qq:group:987654321', '没连上的那句')
plan = [NOTCONN()]
r = await api('POST', '/act', { id: id3, action: 'approve' })
it = await item(id3)
ok(r.code === 409 && it.state === 'pending' && it.error === '没发出去：OneBot WebSocket not connected', 'b6) 放行时发之前就没连上：照旧退回待审，说没发出去')
await api('POST', '/act', { id: id3, action: 'drop' })
await pm('哦')
ok(lastPrompt().includes(`（${id3}）没发出去：放行时发不出去（没发出去：OneBot WebSocket not connected），兔就没再发。）`), 'b7) 确定没发的那种：便条照旧')
// 先不知道、再放行确定没发（没连上 / QQ 拒绝）、再不发了：不知道的记号不清掉，便条仍说不知道发出去没有
const teachSaved = (id) => JSON.parse(readFileSync(join(PDIR, 'local-bridge.teach.json'), 'utf8')).items.find((x) => x.id === id)
for (const [tag, second, msg] of [['b7b', NOTCONN, '没发出去：OneBot WebSocket not connected'], ['b7c', REFUSED, '没发出去：OneBot action failed (retcode 1200): 消息发送失败']]) {
  const idx = await queue('qq:group:987654321', `先超时再${tag}的那句`)
  n0 = b.sent.length
  plan = [TIMEOUT()]
  await api('POST', '/act', { id: idx, action: 'approve' })
  plan = [second()]
  r = await api('POST', '/act', { id: idx, action: 'approve' })
  it = await item(idx)
  const keep = teachSaved(idx)?.unsure === true
  await api('POST', '/act', { id: idx, action: 'drop' })
  await pm(tag)
  lp = lastPrompt()
  ok(r.code === 409 && it.state === 'pending' && it.error === msg && keep && b.sent.length === n0 &&
    lp.includes(`的「先超时再${tag}的那句」（${idx}），兔放行时不知道发出去没有，可以翻一下那个聊天的记录看看；兔没有再放行。）`) && !lp.includes(`（${idx}）没发出去`),
  `${tag}) 先不知道、再放行确定没发（${msg.slice(5, 40)}）、再不发了：记号留着，便条仍说「兔放行时不知道发出去没有」（${lp.split('\n').find((x) => x.includes(idx)) ?? ''}）`)
}
// im_review
const id4 = await queue('qq:group:987654321', '她原来那句')
r = await api('POST', '/act', { id: id4, action: 'suggest', text: '兔的那句' })
ok(r.code === 200 && (await item(id4)).state === 'asked', 'b8) 兔写了建议，送到她那里')
n0 = b.sent.length
plan = [TIMEOUT()]
r = await review({ id: id4, pick: 'cat' })
ok(r.ok === false && r.message.startsWith('不知道这句到没到（') && r.message.endsWith(`再决定要不要重发。${id4} 还等你选`) && !r.message.includes('。。') && (await item(id4)).state === 'asked' && b.sent.length === n0,
  `b9) im_review 发的时候不知道到没到：照旧还等她选，说清不知道、先翻 qq_history（${r.message.slice(-60)}）`)
plan = [REFUSED()]
r = await review({ id: id4, pick: 'cat' })
ok(r.ok === false && r.message.startsWith('没发出去：OneBot action failed (retcode 1200)') && r.message.endsWith(`。${id4} 还等你选`), 'b10) QQ 那头拒绝：照旧说没发出去、还等她选')
r = await review({ id: id4, pick: 'cat' })
ok(r.ok === true && toGroup().at(-1) === '兔的那句' && (await item(id4)).state === 'done', 'b11) 再选一次发出去了')
// 夜里那一轮的校正（teachHook.adjust）只看 sentAt / unsure 状态：不知道的那条（id1）没有 sentAt，照旧不算说过
const saved = JSON.parse(readFileSync(join(PDIR, 'local-bridge.teach.json'), 'utf8'))
const s1 = saved.items.find((x) => x.id === id1)
ok(s1?.state === 'dropped' && s1.sentAt === undefined, 'b12) 放行时不知道、后来不发了的那条：没有 sentAt，夜里那一轮照旧不算在那儿说过话')
await api('POST', '/mode', { on: false })

// ---- c. 身份段 Mem 那段 ----
const assemble = async (sections) => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections, contexts: [], tools: [], variables: {} }))).sections
const identityOf = async () => (await assemble([{ name: 'fish:identity', text: '## 你是谁\n你是大肥鱼。' }])).find((s) => s.name === 'fish:identity').text
let idt = await identityOf()
const memPart = idt.slice(idt.indexOf('还有一本叫 Nowledge Mem'))
ok(idt.includes('还有一本叫 Nowledge Mem') && !memPart.includes('他'), 'c1) Mem 那段给她看的字里没有「他」')
ok(!memPart.includes('自动同步') && !memPart.includes('会自动存进 Mem；'), 'c2) 不说「自动同步」「会自动存」')
ok(memPart.includes('- QQ 上谁说过什么（连你用 im_send 发出去的）：用 qq_history 回 QQ 那头翻那个聊天。'), 'c3) 指到 qq_history')
ok(memPart.includes('- 这个对话里早先被折起来、只剩摘要的部分：search_context 找，decompress 展开原文。'), 'c4) 指到 search_context / decompress')
ok(memPart.includes('her_recall') && memPart.includes('- Mem 里存着的：memory_search 搜记下的事，thread_search 找存进 Mem 的对话原文（只到 2026-11-06，那以后的聊天没有自动存进去）。'), 'c5) her_recall 照旧；Mem 只说存着什么、只到 11-06')
ok(!memPart.includes('以前发生过什么：去 Mem 里翻') && memPart.includes('- 聊天记录现在不会自动存进 Mem。memory_add 记你想留下的事实'), 'c6) 不再说「以前发生过什么：去 Mem 里翻」；「不会自动存」和 memory_add 那句照旧')
const order = ['qq_history 回 QQ', 'search_context 找', '- Mem 里存着的', '- 聊天记录现在'].map((k) => memPart.indexOf(k))
ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `c7) 先 QQ、再折起来的、再 Mem、最后存不存（${order.join(',')}）`)
visible = new Set(BASE_VISIBLE.filter((n) => !['qq_history', 'search_context', 'decompress'].includes(n)))
idt = await identityOf()
ok(idt.includes('还有一本叫 Nowledge Mem') && !idt.includes('qq_history') && !idt.includes('search_context') && !idt.includes('decompress'), 'c8) 看不见那几样工具时不点它们的名')
visible = new Set([...BASE_VISIBLE.filter((n) => n !== 'search_context')])
idt = await identityOf()
ok(idt.includes('- 这个对话里早先被折起来、只剩摘要的部分：decompress 展开原文。') && !idt.includes('search_context'), 'c9) 只看得见 decompress：那一行只说 decompress')
visible = new Set(BASE_VISIBLE)
ok(idt.endsWith('别再加一条新的。'), 'c10) 身份段里没有「屋里只有这几样」时 Mem 那段接在末尾（FISH_ROOM_LINE 删了）')
const life = (await assemble([{ name: 'fish:identity', text: 'x' }])).find((s) => s.name === 'local-bridge:life')?.text ?? ''
ok(life.includes('从前的日子.md') && life.includes('thread_search 也能搜到原文') && !life.includes('合并之前最后的一段原话') && !life.includes('晚安'), 'c11) 以前的日子只指路，不附最后一段原话（合并后的轮数还是 0 也不附）')

// ---- d. 删掉的死代码：相关路径照常 ----
const oc = new OneBotConnection()
const cardFrame = JSON.stringify({ post_type: 'message', message_type: 'private', user_id: 111111111, message: [{ type: 'json', data: { data: JSON.stringify({ meta: { news: { title: '标题', jumpUrl: 'https://x/y' } } }) } }], raw_message: '' })
oc.onFrame(cardFrame)
ok(oc.seen.at(-1) === cardFrame, 'd1) 卡片帧原样交给 onebot（第 31 条删了，onebot 自己转成「[卡片:…]」）')
const pokeFrame = JSON.stringify({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', user_id: 111111111, target_id: 123456789 })
ok(oc.onFrame(pokeFrame) === undefined && oc.seen.at(-1) === cardFrame, 'd2) 戳一戳照旧在桥这里截下（onFrame 钩子还在）')
const pre = l['tools/pre-execute'] ?? []
const post = l['tools/post-execute'] ?? []
const exec = { name: 'read_image', arguments: Object.freeze({ file_path: 'media_9.jpg' }), agent: main }
await runChain(pre, [exec], 'next')
ok(exec.arguments.file_path === join(MEDIA, 'media_9.jpg') && !existsSync(join(MEDIA, 'media_9.gif')), 'd3) read_image 只写文件名：照旧补成完整路径；扩展名不对也不再另存副本（第 4 条删了）')
const imgErr = { isError: true, content: [{ type: 'text', text: 'image content is GIF but the extension declares JPEG' }] }
const dImg = await runChain(post, [{ name: 'read_image', arguments: { file_path: join(MEDIA, 'media_9.jpg') }, agent: main }, imgErr], { kind: 'accept' })
ok(dImg?.kind === 'accept' && dImg.feedback === undefined, 'd4) read_image 报扩展名不对：原样交回，不再换成「用副本路径再读」')
const errResult = (message) => ({ isError: true, error: { message }, content: [{ type: 'text', text: 'Error: ' + message }] })
let dd = await runChain(post, [{ name: 'doubao_paint', arguments: {}, agent: main }, errResult('豆包没有返回图片。等待超时。\n页面尾部文本：一起做面包')], { kind: 'accept' })
ok(dd?.kind === 'accept' && dd.feedback === undefined && dd.content === undefined, 'd5) 豆包报错原样交给她（页面文字那道兜底删了，插件 0.5.1-local.1 起自己不带）')
dd = await runChain(post, [{ name: 'doubao_paint', arguments: {}, agent: main }, errResult('没法上传参考图：拦不下系统的文件选择框。可以重启豆包后再试。')], { kind: 'accept' })
const ddText = (dd?.feedback ?? []).map((x) => x?.text ?? '').join('')
ok(dd?.kind === 'block' && ddText.includes('豆包要不要重开是兔的事。') && !ddText.includes('重启豆包'), 'd6) 「可以重启豆包后再试」照旧换成桥的说法')
const bv = { files: [], urls: [], seconds: 5, batch: [{ index: 0, prompt: '兔', files: [], error: '页面脚本异常: TypeError: x\n    at eval' }, { index: 1, prompt: '狗', files: [], error: '没法上传参考图：…可以重启豆包后再试。' }] }
dd = await runChain(post, [{ name: 'doubao_paint', arguments: {}, agent: main }, { isError: false, value: bv, content: [] }], { kind: 'accept' })
ok(dd?.value?.batch?.[0]?.error === bv.batch[0].error && dd.value.batch[1].error === '没法上传参考图：…豆包要不要重开是兔的事。', 'd7) 批量回执：插件的异常原文原样（不再截第一行），「重启豆包」那句照旧换')
const cardHook = l['dsh-fish/card']?.[0]
const before = b.sent.length
const relayed = await cardHook?.({ id: 'card-w1', sessionId: 'session-main', questions: [{ header: '问', question: '要不要', options: [{ label: '要' }, { label: '不要' }] }] })
ok(cardHook !== undefined && relayed === undefined && b.sent.length === before, 'd8) onebot 没有 sendSegments：卡片不接（不再退回 channel.send），dsh-fish 照常弹在桌面上')
await sleep(20)
const st = status()
ok(st.imageFixes === undefined && st.doubao?.pageTextDropped === undefined && st.teams === undefined, 'd9) 状态里没有 imageFixes、pageTextDropped，没有 Agent Teams 时 status.teams 不写')
for (const dispose of effects) if (typeof dispose === 'function') dispose()
process.exit(process.exitCode ?? 0)
