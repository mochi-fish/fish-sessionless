// 第 55 条：放行 / 不发了的结果附在「下一条送进她会话的消息」后面，测的是紧接着送的那一条。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 35 条：教学模式（im_send 先给兔看）、im_review、面板接口 /api/local-bridge/teach
// 用法：node case-teach.mjs <local-bridge 副本> <临时目录>   （只拿副本跑：开头删掉副本旁边的 local-bridge.*.json）
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { spawnSync } from 'node:child_process'
const [pluginPath, tmp] = process.argv.slice(2)
const PARITY_TEACH_PREFIX = readFileSync(pluginPath, 'utf8').includes("'/api/fish-bridge/teach'") ? '/api/fish-bridge/teach' : '/api/local-bridge/teach'
const parityAdmit = (c) => (req) => { const r = c.requestRejection(req); return r === undefined || r === null ? { peer: { signal: { aborted: false }, principal: { kind: 'owner' } } } : { rejection: r } }
const PART = process.env.TEACH_PART ?? '1'
const PDIR = dirname(pluginPath)
const TEACH = join(PDIR, 'local-bridge.teach.json')
const clearTeach = () => { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.teach.json')) rmSync(join(PDIR, f), { force: true }) }
if (PART === '1') {
  rmSync(tmp, { recursive: true, force: true })
  clearTeach()
  // 中途失败也要清掉：开着的队列文件留在副本旁边，同一目录里后面跑的测试发 im_send 就都进队列了
  process.on('exit', () => { try { clearTeach() } catch { /* 尽力 */ } })
}
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.cards.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const PAIRS = join(FISH, '表达对照.md')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), 'export class OneBotConnection { onFrame () { return \'handled\' } }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.calls = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; await this.dispatchFollowup(m.chatId, m.text, m.kind === 'private' ? 'admin' : 'member', m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  "  async buildBody (text) { return text }",
  '  async sendSegments (chatId, segments) { this.sent.push({ chatId, text: segments[0].data.text }); return 1 }',
  "  async guardedConnectionCall (action) { this.calls.push({ action }); if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = []
let promptFails = false
const sc = { prompt: async (req) => { if (promptFails) throw new Error('会话接不上'); prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map(); const routes = []
let connOk = true
let rejectWith
const conn = { requestRejection: ({ headers }) => (headers?.['x-bad'] ? 401 : rejectWith) }
conn.admit = parityAdmit(conn)
const inner = {
  webServer: { register: (o) => { routes.push(o); return () => {} } },
  effect: (fn) => effects.push(fn()),
  get: (n) => (n === 'connection' && connOk ? conn : undefined),
}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = {
  tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) },
  effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) },
  inject: (deps, fn) => { if (deps.length === 1 && deps[0] === 'webServer') fn(inner) },
}
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
let nextId = 100
let sendFails = false
let sendDelay = 0
b.sendToChat = async function (chatId, text) {
  if (sendDelay) await sleep(sendDelay)
  if (sendFails) throw new Error('断线了')
  this.sent.push({ chatId, text })
  return [String(++nextId)]
}
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
// 编号按分钟起（t-1110-0213），测试按回执记下来：ids[0] 是第一条进队列的
const ids = PART === '1' ? [] : JSON.parse(process.env.TEACH_IDS ?? '[]')
const send = async (chat, text, ja = 'テスト') => {
  const r = await registered.get('im_send').execute({ chat, text_ja_jp: ja, text_zh_cn: text }, { agent: main })
  const m = /这条是 (t-[0-9a-z-]+)）/.exec(String(r?.message ?? ''))
  if (m !== null) ids.push(m[1])
  return r
}
const review = (args) => registered.get('im_review').execute(args, { agent: main })
let mid = 1
const say = (uid, nick, text) => b.processInbound({ kind: 'group', userId: String(uid), groupId: '987654321', chatId: 'group:987654321', text, media: [], messageId: String(++mid), nickname: nick })
const OWNER = '111111111'
const pm = (text) => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: `private:${OWNER}`, text, media: [], messageId: String(++mid), nickname: '白兔' })
const toGroup = () => b.sent.filter((m) => m.chatId === 'group:987654321').map((m) => m.text)
const toOwner = () => b.sent.filter((m) => m.chatId === `private:${OWNER}`).map((m) => m.text)
const lastPrompt = () => prompts.at(-1)?.content[0].text ?? ''
const saved = () => JSON.parse(readFileSync(TEACH, 'utf8'))
const statusOf = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))
const pairs = () => (existsSync(PAIRS) ? readFileSync(PAIRS, 'utf8') : '')

/** 假的 HTTP：req 是带 method/url/headers 的流，res 记下状态和正文 */
const api = async (method, path, body, headers = {}) => {
  const h = { host: '127.0.0.1:51234', ...headers }
  const req = Object.assign(Readable.from(body === undefined ? [] : [typeof body === 'string' ? body : JSON.stringify(body)]), { method, url: PARITY_TEACH_PREFIX + path, headers: h })
  const res = { code: 0, body: '', writeHead (c) { this.code = c }, end (s) { this.body = String(s ?? '') } }
  await routes[0].handler(req, res)
  let json = null
  try { json = JSON.parse(res.body) } catch { /* 不是 JSON */ }
  return { code: res.code, json }
}
const state = async () => (await api('GET', '/state')).json
const item = async (id) => (await state()).items.find((it) => it.id === id)

if (PART === '1') {
  // ---- 注册 ----
  ok(registered.has('im_send') && registered.has('im_review'), 'a) im_send 和 im_review 都注册给她的主会话')
  ok(routes.length === 1 && routes[0].kind === 'prefix' && routes[0].path === '/api/fish-bridge/teach', 'a2) 面板接口挂在 /api/fish-bridge/teach（前缀路由）')
  const rd = registered.get('im_review').description + JSON.stringify(registered.get('im_review').parameters)
  ok(/教学模式/.test(rd) && !/他/.test(rd), 'a3) im_review 的说明讲的是教学模式，给她看的字里用户叫兔、不用「他」')

  // ---- 默认关 ----
  let s = await state()
  ok(s.on === false && s.items.length === 0, 'b) 默认关，队列是空的')
  ok(!existsSync(TEACH), 'b2) 没开过就不写队列文件')
  let r = await send('qq:group:987654321', '关着的时候照常发')
  ok(r.ok === true && r.message === '已发到 qq:group:987654321。' && toGroup().at(-1) === '关着的时候照常发', 'b3) 关着时 im_send 照原样发，回执和原来一字不差')

  // ---- 开 ----
  ok((await api('POST', '/mode', { on: 'yes' })).code === 400, 'c) /mode 的 on 不是布尔值就 400')
  r = await api('POST', '/mode', { on: true })
  ok(r.code === 200 && r.json.on === true && saved().on === true && statusOf().teach.on === true, 'c2) 面板打开教学模式：存进队列文件，状态里也是开')

  // ---- 进队列 ----
  await say(111, '阿明', '今晚吃什么')
  await say(222, '小红', '火锅吧')
  const before = toGroup().length
  const promptsBefore = prompts.length
  r = await send('qq:group:987654321', '我投火锅一票')
  ok(r.ok === true && /交给兔看了，还没发出去/.test(r.message) && r.message.includes(ids[0]) && toGroup().length === before, 'd) 开着时 im_send 只进队列：回「交给兔看了，还没发出去」，群里没发')
  ok(prompts.length === promptsBefore, 'd2) 进队列不另开一轮')
  let it = await item(ids[0])
  ok(it?.state === 'pending' && it.text === '我投火锅一票' && it.ja === 'テスト' && it.where === 'QQ 群 987654321', 'd3) 面板上是一条等你审的：她的中文、日语、在哪儿')
  ok(it.context.some((c) => c.who === '小红' && c.text === '火锅吧'), 'd4) 带着她写之前群里的几句')
  ok(statusOf().teach.queued === 1 && !JSON.stringify(statusOf().teach).includes('火锅'), 'd5) 状态只记次数，不记她写了什么')
  r = await send('qq:group:987654321', '润：   ')
  ok(r.ok === false && /润/.test(r.message) && (await state()).items.length === 1, 'd6) 「润：」后面是空的照样退回，不进队列')
  r = await send('qq:group:987654321', '[戳一戳]')
  ok((await state()).items.length === 1, 'd7) 戳一戳不进队列（没有可改的字）')

  // ---- 放行 ----
  r = await api('POST', '/act', { id: ids[0], action: 'approve' })
  ok(r.code === 200 && toGroup().at(-1) === '我投火锅一票', 'e) 放行：照她写的发到群里')
  it = await item(ids[0])
  ok(it.state === 'sent' && it.sentText === '我投火锅一票' && prompts.length === promptsBefore, 'e2) 记成已发，不为它另开一轮')
  ok(saved().notes.length === 1 && saved().notes[0].id === ids[0] && saved().notes[0].kind === 'sent' && saved().notes[0].snippet === '我投火锅一票', 'e3) 结果留着（带那句的开头），等下一条消息带给她')
  r = await api('POST', '/act', { id: ids[0], action: 'approve' })
  ok(r.code === 409 && /处理过了/.test(r.json.error) && toGroup().filter((t) => t === '我投火锅一票').length === 1, 'e4) 同一条再放行一次不会再发')

  // ---- 结果附在下一条消息后面；送失败放回去 ----
  promptFails = true
  await pm('在吗').catch(() => {})
  promptFails = false
  ok(saved().notes.length === 1, 'f) 下一条没送进去：那句结果放回去，不丢')
  await pm('在吗')
  ok(/^（QQ 私聊 · 兔 · qq:private:111111111）\n在吗\n\n（教学模式：你 \d\d:\d\d 交给兔看的「我投火锅一票」（t-\d{4}-\d{4}[a-z]?），兔放行了。已发到 \S+。）$/.test(lastPrompt()) && lastPrompt().endsWith('已发到 qq:group:987654321。）'), 'f2) 下一条送进她会话的消息后面带上「兔放行了」和那句的开头，标签还在第一行')
  ok(saved().notes.length === 0, 'f3) 带过去就清掉')
  await pm('再说一句')
  ok(!/教学模式/.test(lastPrompt()), 'f4) 只带一次')

  // ---- 全部都审：发给兔的私聊也审；不发了 ----
  r = await send(`qq:private:${OWNER}`, '兔你睡了吗')
  ok(r.ok && r.message.includes(ids[1]) && !toOwner().includes('兔你睡了吗'), 'g) 发给兔私聊的也先进队列（全部都审）')
  r = await api('POST', '/act', { id: ids[1], action: 'drop' })
  it = await item(ids[1])
  ok(r.code === 200 && it.state === 'dropped' && !toOwner().includes('兔你睡了吗'), 'g2) 不发了：记成没让发，什么都不发')
  ok(saved().notes.at(-1)?.kind === 'dropped' && saved().notes.at(-1)?.id === ids[1], 'g3) 「兔没让发」也等下一条带给她')
  await pm('嗯')
  ok(/（教学模式：你 \d\d:\d\d 要发到 qq:private:111111111 的「兔你睡了吗」（t-\d{4}-\d{4}[a-z]?），兔没让发，没发出去。）$/.test(lastPrompt()), 'g4) 带过去的是「兔没让发」和那句的开头')

  // ---- 发不出去：留在队列里，能再放行 ----
  await send('qq:group:987654321', '这句会卡一下')
  sendFails = true
  r = await api('POST', '/act', { id: ids[2], action: 'approve' })
  sendFails = false
  it = await item(ids[2])
  ok(r.code === 409 && it.state === 'pending' && /断线了/.test(it.error), 'h) 放行时发不出去：还是等你审，带着原因')
  r = await api('POST', '/act', { id: ids[2], action: 'approve' })
  ok(r.code === 200 && toGroup().at(-1) === '这句会卡一下' && (await item(ids[2])).error === undefined, 'h2) 再放行一次就发出去')
  await pm('嗯嗯')

  // ---- 同时点两次放行只发一次 ----
  await send('qq:group:987654321', '同时点两下')
  sendDelay = 30
  const [x1, x2] = await Promise.all([api('POST', '/act', { id: ids[3], action: 'approve' }), api('POST', '/act', { id: ids[3], action: 'approve' })])
  sendDelay = 0
  ok([x1.code, x2.code].sort().join() === '200,409' && toGroup().filter((t) => t === '同时点两下').length === 1, 'i) 同时点两下放行：只发一次')
  await pm('好')

  // ---- 建议 → 她选 ----
  const pBefore = prompts.length
  await send('qq:group:987654321', '我觉得火锅不错吧可能')
  ok((await api('POST', '/act', { id: ids[4], action: 'suggest', text: '  ' })).code === 409, 'j) 空建议不收')
  ok((await api('POST', '/act', { id: ids[4], action: 'suggest', text: '我觉得火锅不错吧可能' })).code === 409, 'j2) 跟她写的一样的建议不收（要发就点放行）')
  r = await api('POST', '/act', { id: ids[4], action: 'suggest', text: '火锅！\n我要毛肚' })
  ok(r.code === 200 && prompts.length === pBefore + 1, 'j3) 写了建议：马上送给她（开一轮）')
  const p = prompts.at(-1)
  ok(/^sys-im-qq-\d+-\d+-a$/.test(p.requestId), 'j4) 送她的消息带 sys-，算兔的（-a）')
  const t5 = lastPrompt()
  ok(t5.startsWith('（教学模式 · 兔 · qq:private:111111111）\n') && t5.includes('你原来写的：「我觉得火锅不错吧可能」') && t5.includes('白兔觉得这样表达更好：「火锅！\n我要毛肚」'), 'j5) 两句都在，兔的那句标「白兔觉得这样表达更好」')
  ok(/im_review/.test(t5) && t5.includes(ids[4]) && /cat/.test(t5) && /rewrite/.test(t5) && /mine/.test(t5) && /none/.test(t5) && !/他/.test(t5.split('\n').slice(1).join('\n')), 'j6) 写清四种选法和 id，给她看的字里不用「他」')
  ok(toGroup().at(-1) !== '火锅！' && (await item(ids[4])).state === 'asked', 'j7) 群里还没发，等她选')
  ok(/^# 表达对照\n/.test(pairs()) && /\n## \d+-\d\d \d\d:\d\d · QQ 群 987654321（t-\d{4}-\d{4}[a-z]?）\n- 我原来那句：我觉得火锅不错吧可能\n- 兔改的那句：火锅！ \/ 我要毛肚\n- 差在哪儿：\n/.test(pairs()), 'j8) 表达对照.md：我原来那句、兔改的那句、空着的差在哪儿')

  // 她选：先试几种填错的
  r = await review({ id: 't-99', pick: 'cat' })
  ok(r.ok === false && /没有 t-99/.test(r.message), 'k) id 不对')
  ok(r.message.includes(ids[4]) && r.message.includes('等你选的还有'), 'k0) id 不对时列出还在等她选的编号（她不会以为条目没了）')
  // 线上见过：她选 mine 时漏了 id，原来回「没有 这一条。」，她以为条目已经出队
  r = await review({ pick: 'mine', reason: '我想发我那句' })
  ok(r.ok === false && r.message.startsWith('id 没填') && r.message.includes(ids[4]), 'k0b) 漏了 id：说清楚是 id 没填，并列出等她选的编号')
  ok(/一定要填/.test(JSON.stringify(registered.get('im_review').parameters)) && /每次都要填 id/.test(registered.get('im_review').description), 'k0c) 说明里写着 id 每次都要填')
  r = await review({ id: ids[4], pick: 'maybe' })
  ok(r.ok === false && /pick/.test(r.message), 'k2) pick 不对')
  r = await review({ id: ids[4], pick: 'mine' })
  ok(r.ok === false && /reason/.test(r.message), 'k3) mine 没写理由')
  r = await review({ id: ids[4], pick: 'rewrite', text_zh_cn: '只有中文' })
  ok(r.ok === false && /text_ja_jp/.test(r.message), 'k4) rewrite 没写日语')
  r = await review({ id: ids[0], pick: 'cat' })
  ok(r.ok === false && /不在等你选/.test(r.message), 'k5) 没给建议的那条不能选')
  ok(toGroup().at(-1) !== '火锅！', 'k6) 填错的都没发')
  // cat：发兔的那句（多行照样拆）
  r = await review({ id: ids[4], pick: 'cat', diff: '我绕了三层才说出想吃火锅' })
  ok(r.ok === true && toGroup().slice(-2).join('|') === '火锅！|我要毛肚', 'l) cat：发兔的那句，换行拆成两条')
  ok(!/现在 ?\d+ ?条/.test(r.message) && !/现在 ?\d+ ?条/.test(t5) && !/对照[^\n]{0,20}\d+ ?条/.test(r.message + t5), 'l2) 回执和送她的消息里都不报对照里有几条（不数她）')
  ok(/（t-\d{4}-\d{4}[a-z]? · 发了兔的那句）\n/.test(pairs()) && /- 差在哪儿：我绕了三层才说出想吃火锅\n/.test(pairs()), 'l3) 对照里记上最后发了谁的，她写的差在哪儿填进去')
  it = await item(ids[4])
  ok(it.state === 'done' && it.pick === 'owner' && it.diff === '我绕了三层才说出想吃火锅', 'l4) 面板上看得到她选了什么、写的差在哪儿')
  r = await review({ id: ids[4], pick: 'cat' })
  ok(r.ok === false && /已经选过了/.test(r.message) && toGroup().filter((t) => t === '火锅！').length === 1, 'l5) 选过了不能再选')
  // mine：坚持原话，理由给兔看
  await send('qq:group:987654321', '毛肚要涮十五秒')
  await api('POST', '/act', { id: ids[5], action: 'suggest', text: '毛肚七上八下' })
  r = await review({ id: ids[5], pick: 'mine', reason: '十五秒是我自己数过的' })
  it = await item(ids[5])
  ok(r.ok && toGroup().at(-1) === '毛肚要涮十五秒' && it.reason === '十五秒是我自己数过的' && /（t-\d{4}-\d{4}[a-z]? · 还是发了我原来那句）\n/.test(pairs()), 'm) mine：发她原来那句，理由在面板上')
  ok(/（t-\d{4}-\d{4}[a-z]? · 还是发了我原来那句）\n- 我原来那句：毛肚要涮十五秒\n- 兔改的那句：毛肚七上八下\n- 差在哪儿：\n/.test(pairs()), 'm2) 没写 diff 时差在哪儿那行还空着，留给她以后写')
  // rewrite：自己重写一句，教学模式开着也不再审
  await send('qq:group:987654321', '鸭血也行')
  await api('POST', '/act', { id: ids[6], action: 'suggest', text: '还有鸭血！' })
  const nItems = (await state()).items.length
  r = await review({ id: ids[6], pick: 'rewrite', text_ja_jp: '鴨の血もいいね', text_zh_cn: '鸭血我也要' })
  it = await item(ids[6])
  ok(r.ok && toGroup().at(-1) === '鸭血我也要' && it.rewrite === '鸭血我也要' && (await state()).items.length === nItems, 'n) rewrite：发她重写的那句，不再进队列')
  ok(/（t-\d{4}-\d{4}[a-z]? · 我重写了一句发的）\n- 我原来那句：鸭血也行\n- 兔改的那句：还有鸭血！\n- 我后来发的：鸭血我也要\n- 差在哪儿：\n/.test(pairs()), 'n2) 她重写的那句也记进对照，在差在哪儿前面')
  // none：不发
  await send('qq:group:987654321', '算了不吃了')
  await api('POST', '/act', { id: ids[7], action: 'suggest', text: '我减肥' })
  const g = toGroup().length
  r = await review({ id: ids[7], pick: 'none' })
  ok(r.ok && toGroup().length === g && (await item(ids[7])).state === 'done' && /（t-\d{4}-\d{4}[a-z]? · 没发）/.test(pairs()), 'o) none：不发，对照里记上没发')
  ok((pairs().match(/^## /gm) ?? []).length === 4, 'o2) 对照里四条（有建议的才记）')

  // 建议没送到她：面板上能再送一次
  await send('qq:group:987654321', '送不到的那句')
  promptFails = true
  r = await api('POST', '/act', { id: ids[8], action: 'suggest', text: '换个说法' })
  promptFails = false
  it = await item(ids[8])
  ok(r.code === 409 && it.state === 'suggested' && /没送到她那里/.test(it.error), 'p) 建议没送进她的会话：留着，面板上标出来')
  ok(pairs().split(`（${ids[8]}）`).length - 1 === 1, 'p2) 对照里已经记了，只记一次')
  // 漏了 id 时列出的编号：只列真送到她那里的；没送到的那条不给编号，只说一句
  r = await review({ pick: 'mine', reason: '想发原来的' })
  ok(r.ok === false && !r.message.includes(ids[8]) && r.message.includes('没送到你这里'), 'p2b) 漏 id 时不列没送到她那里的编号，只提一句')
  r = await api('POST', '/act', { id: ids[8], action: 'resend' })
  ok(r.code === 200 && (await item(ids[8])).state === 'asked' && /白兔觉得这样表达更好：「换个说法」/.test(lastPrompt()), 'p3) 再送一次就送到')
  ok(pairs().split(`（${ids[8]}）`).length - 1 === 1, 'p4) 再送不会再记一条')

  // ---- 接口的门 ----
  connOk = false
  ok((await api('GET', '/state')).code === 503, 'q) 拿不到 DSH 的信任栅栏就拒（503），不放行')
  connOk = true
  ok((await api('GET', '/state', undefined, { 'x-bad': '1' })).code === 401, 'q2) 栅栏说不行就照它的状态码回')
  rejectWith = 'nope'
  ok((await api('GET', '/state')).code === 503, 'q3) 栅栏回的认不出（不是 401 / 403 / 503）也拒（503）')
  rejectWith = undefined
  ok((await api('GET', '/state', undefined, { host: 'evil.example:80' })).code === 403, 'q4) Host 不是本机就拒')
  ok((await api('POST', '/act', { id: ids[8], action: 'drop' }, { origin: 'http://127.0.0.1:9999' })).code === 403 && (await item(ids[8])).state === 'asked', 'q5) Origin 端口对不上就拒，什么都不动')
  ok((await api('GET', '/state', undefined, { origin: 'http://127.0.0.1:51234' })).code === 200, 'q6) 本机同源的放行')
  ok((await api('POST', '/act', '{坏的')).code === 400, 'q7) 正文不是 JSON 就 400')
  ok((await api('GET', '/nope')).code === 404, 'q8) 没有的路径 404')
  ok((await api('POST', '/act', { id: 't-404', action: 'approve' })).json.error === '没有这一条', 'q9) 没有的 id')
  ok((await api('POST', '/act', { id: ids[8], action: 'explode' })).code === 409, 'q10) 不认识的操作')
  ok((await api('GET', '/state?session=session-main')).json.mine === true && (await api('GET', '/state?session=别的')).json.mine === false, 'q11) 探针问是不是她的会话')

  // ---- 关掉：照常发，等着的还在 ----
  await send('qq:group:987654321', '关之前排着的')
  r = await api('POST', '/mode', { on: false })
  ok(r.json.on === false, 'r) 面板关掉')
  r = await send('qq:group:987654321', '关了以后直接发')
  ok(r.message === '已发到 qq:group:987654321。' && toGroup().at(-1) === '关了以后直接发', 'r2) 关了以后照原样发')
  ok((await item(ids[9]))?.state === 'pending', 'r3) 关之前排着的还在，照样能审')
  ok((await api('POST', '/act', { id: ids[9], action: 'approve' })).code === 200 && toGroup().at(-1) === '关之前排着的', 'r4) 关着也能放行排着的')

  // ---- 边角 ----
  await api('POST', '/mode', { on: true })
  ok(ids.length >= 10 && ids.every((x) => /^t-\d{4}-\d{4}[b-z]?$/.test(x)) && new Set(ids).size === ids.length, 'u0) 编号按分钟起（t-MMDD-HHMM，同一分钟加字母），不是往上涨的序号，也不重复')
  // 「润：」只是给回复器的记号
  await send('qq:group:987654321', '润：今晚月亮好圆')
  let id = ids.at(-1)
  ok((await api('POST', '/act', { id, action: 'suggest', text: '今晚月亮好圆' })).code === 409, 'u) 建议跟她写的只差「润：」：算一样，不收')
  ok((await api('POST', '/act', { id, action: 'suggest', text: { evil: 1 } })).code === 409, 'u1) 建议不是一段字就不收')
  await api('POST', '/act', { id, action: 'suggest', text: '润：月亮圆得不像话' })
  ok((await item(id)).suggestion === '月亮圆得不像话', 'u2) 建议开头的「润：」去掉（兔的那句不交回复器）')
  r = await review({ id, pick: 'cat' })
  ok(r.ok && toGroup().at(-1) === '月亮圆得不像话', 'u3) 发出去的没有「润：」')
  // 「差在哪儿」她自己先写过：不盖
  await send('qq:group:987654321', '我先睡了')
  id = ids.at(-1)
  await api('POST', '/act', { id, action: 'suggest', text: '晚安各位' })
  writeFileSync(PAIRS, pairs().replace(`（${id}）\n- 我原来那句：我先睡了\n- 兔改的那句：晚安各位\n- 差在哪儿：\n`, `（${id}）\n- 我原来那句：我先睡了\n- 兔改的那句：晚安各位\n- 差在哪儿：我自己先写了\n`))
  r = await review({ id, pick: 'mine', reason: '我就想说睡了', diff: '后来又想写' })
  ok(r.ok && /你已经写过了/.test(r.message) && pairs().includes('- 差在哪儿：我自己先写了\n') && !pairs().includes('后来又想写') && pairs().includes(`（${id} · 还是发了我原来那句）`), 'u4) 差在哪儿她自己先写过：不盖，回执里说一声，选法照样记上')
  ok((await item(id)).reason === '我就想说睡了', 'u4b) 理由在面板上')
  // 「差在哪儿」那行被她删了：补一行，不说「已经写过了」
  await send('qq:group:987654321', '明天见')
  id = ids.at(-1)
  await api('POST', '/act', { id, action: 'suggest', text: '明儿见' })
  writeFileSync(PAIRS, pairs().replace(`（${id}）\n- 我原来那句：明天见\n- 兔改的那句：明儿见\n- 差在哪儿：\n`, `（${id}）\n- 我原来那句：明天见\n- 兔改的那句：明儿见\n`))
  r = await review({ id, pick: 'cat', diff: '儿化音更像在聊天' })
  ok(r.ok && !/写过了/.test(r.message) && pairs().includes(`（${id} · 发了兔的那句）\n- 我原来那句：明天见\n- 兔改的那句：明儿见\n- 差在哪儿：儿化音更像在聊天\n`), 'u4c) 差在哪儿那行被删了：在这一条末尾补上')
  ok(!existsSync(PAIRS + '.tmp'), 'u4d) 改对照文件是先写临时文件再换上去，换完不留临时文件')
  // 「[戳一戳]」是戳回去，不是一句话
  await send('qq:group:987654321', '谁戳我')
  id = ids.at(-1)
  await api('POST', '/act', { id, action: 'suggest', text: '[戳一戳]' })
  const gBefore = toGroup().length
  r = await review({ id, pick: 'cat' })
  ok(r.ok === false && toGroup().length === gBefore && (await item(id)).state === 'asked' && /没回戳，也没发文字/.test(r.message), 'u5) 选兔的「[戳一戳]」：是戳回去，不当一句话发；没人可戳就还等她选')
  await review({ id, pick: 'none' })
  // im_review 对不在等她选的，按状态说清楚
  r = await review({ id: ids[1], pick: 'cat' })
  ok(r.ok === false && /兔没让发/.test(r.message), 'u5b) 对兔没让发的那条调 im_review：回「兔没让发」')
  r = await review({ id: ids[0], pick: 'cat' })
  ok(r.ok === false && /兔已经放行，发出去了/.test(r.message), 'u5c) 对放行过的那条：回「兔已经放行，发出去了」')
  // 发到杀戮尖塔的不排队
  const nQ = (await state()).items.length
  r = await send('sts:game', '这把稳了')
  ok(r.ok === false && !/交给兔看了/.test(r.message) && (await state()).items.length === nQ, 'u6) 发到杀戮尖塔的不排队，照原样当场退回')
  // 结果一条不丢：一口气处理 9 条（前 3 条不发了，后 6 条放行），早的合成一句，三种结果分开说，不报条数
  await pm('先把攒着的带走')
  const from = ids.length
  for (let i = 0; i < 9; i += 1) await send('qq:group:987654321', `第${i}句话`)
  const ids9 = ids.slice(from)
  for (const [k, x] of ids9.entries()) await api('POST', '/act', { id: x, action: k < 3 ? 'drop' : 'approve' })
  await pm('早')
  const lp = lastPrompt()
  const merged = lp.split('\n').find((l) => l.startsWith('（教学模式：更早那几句的结果')) ?? ''
  ok(ids9.length === 9 && ids9.every((x) => lp.includes(`（${x}）`) || lp.includes(`${x}「`)), 'u7) 一口气处理 9 条：9 条一条不丢')
  ok(/兔没让发/.test(merged) && /兔放行了/.test(merged) && !/\d+ ?句/.test(merged.replace(/第\d句话/g, '')), 'u7b) 合成的那句里「兔没让发」和「兔放行了」分开说，不报一共几句')
  ok(lp.split('\n').filter((l) => l.startsWith('（教学模式')).length === 6, 'u8) 合成以后只多 6 行')
  // 面板一天多没打开过：排队时如实告诉她
  const realNow = Date.now
  Date.now = () => realNow() + 25 * 3600_000
  r = await send('qq:group:987654321', '有人吗')
  Date.now = realNow
  ok(/一天多没打开过了，这句先排着/.test(r.message) && toGroup().at(-1) !== '有人吗', 'u9) 面板一天多没来拿过列表：回执里如实说，不替兔放行')
  ok(!/一天多/.test((await send('qq:group:987654321', '再问一句')).message), 'u9b) 面板来过以后就不说了')

  // ---- 重启：发到一半的那条标出来、不重发；开关和没带过去的结果都还在；过了 7 天没选的作废 ----
  await api('POST', '/mode', { on: true })
  await send('qq:group:987654321', '发到一半')
  const half = ids.at(-1)
  const raw = saved()
  raw.items.find((x) => x.id === half).state = 'sending'
  const stale = raw.items.find((x) => x.id === ids[8]) // 建议送到了、她一直没选（asked）
  stale.decidedAt = Date.now() - 8 * 24 * 3600_000
  writeFileSync(TEACH, JSON.stringify(raw))
  const notesNow = raw.notes.length
  for (const d of effects) if (typeof d === 'function') d()
  const r2 = spawnSync(process.execPath, [fileURLToPath(import.meta.url), pluginPath, tmp], { env: { ...process.env, TEACH_PART: '2', TEACH_NOTES: String(notesNow), TEACH_HALF: half, TEACH_IDS: JSON.stringify(ids) }, encoding: 'utf8' })
  process.stdout.write(r2.stdout)
  if (r2.status !== 0) { process.stdout.write(r2.stderr); process.exitCode = 1 }
  // 坏文件：改名留着，从空的开始
  const pairsBefore = pairs()
  writeFileSync(TEACH, '{坏的')
  const r3 = spawnSync(process.execPath, [fileURLToPath(import.meta.url), pluginPath, tmp], { env: { ...process.env, TEACH_PART: '3', TEACH_PAIRS_IDS: JSON.stringify([...pairsBefore.matchAll(/（(t-[0-9a-z-]+)(?=[ ）])/g)].map((m) => m[1])) }, encoding: 'utf8' })
  process.stdout.write(r3.stdout)
  if (r3.status !== 0) { process.stdout.write(r3.stderr); process.exitCode = 1 }
  for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.teach.json')) rmSync(join(PDIR, f), { force: true })
} else if (PART === '2') {
  const s = await state()
  const half = s.items.find((x) => x.id === process.env.TEACH_HALF)
  ok(s.on === true, 's) 重启后教学模式还开着')
  ok(half?.state === 'unsure' && /不知道发出去没有/.test(half.error) && b.sent.length === 0, 's2) 发到一半的那条：标「不知道发出去没有」，不自动重发')
  ok(s.items.some((x) => x.id === ids[4] && x.state === 'done' && x.pick === 'owner'), 's4) 处理过的记录还在')
  await api('POST', '/mode', { on: true }) // 存一次：过了 7 天没选的那条作废
  ok((await item(ids[8]))?.state === 'expired', 's5) 建议送到了、过了 7 天她没选：作废')
  ok(saved().notes.length === Number(process.env.TEACH_NOTES) + 2, 's3) 没带过去的结果还在，另外多了「发到一半」和「作废」两条（存盘以后在文件里）')
  await pm('重启后')
  const lp = lastPrompt()
  // 桥第 40 条：「qq_history」里有 Mem 的触发词 history，改成不点工具名的说法
  ok(lp.includes(`（${process.env.TEACH_HALF}）发到一半桥重启了，不知道发出去没有，可以翻一下那个聊天的记录看看。`) && !lp.includes('qq_history'), 's6) 「发到一半、不知道发没发出去」告诉她（不点 qq_history 的名）')
  ok(lp.includes(`（${ids[8]}），兔给了另一种写法，你一直没选，过了 7 天作废了，没发。`), 's7) 「过了 7 天作废」也告诉她')
  const r = await review({ id: ids[8], pick: 'cat' })
  ok(r.ok === false && /作废了/.test(r.message), 's8) 对作废的那条调 im_review：说作废了')
  const before9 = JSON.parse(process.env.TEACH_IDS ?? '[]')
  const r5 = await send('qq:group:987654321', '重启后的第一句')
  const nid = /这条是 (t-[0-9a-z-]+)）/.exec(r5.message)?.[1]
  ok(typeof nid === 'string' && /^t-\d{4}-\d{4}([b-z]|-[0-9a-z]{4})?$/.test(nid) && !before9.includes(nid), 's9) 重启后编号照样按分钟起（同一分钟太多就加随机尾巴），不跟旧的撞')
} else if (PART === '3') {
  const s = await state()
  ok(s.on === false && s.items.length === 0 && /坏了/.test(s.lastError) && s.lastErrorAt > 0, 't) 队列文件坏了：从空的开始，面板上说一声（带时间）')
  ok(readdirSync(PDIR).some((f) => f.startsWith('local-bridge.teach.json.bad-')), 't2) 坏文件改名留着')
  await api('POST', '/mode', { on: true })
  ok((await state()).lastError === '', 't3) 打开教学模式以后，「文件坏了」那条红字撤掉')
  // 编号不跟 表达对照.md 里的旧条目撞号
  const old = JSON.parse(process.env.TEACH_PAIRS_IDS ?? '[]')
  const r = await send('qq:group:987654321', '坏文件以后的第一句')
  const nid = /这条是 (t-[0-9a-z-]+)）/.exec(r.message)?.[1]
  ok(typeof nid === 'string' && old.length > 0 && !old.includes(nid), 't4) 队列重置以后，新编号不跟 表达对照.md 里的旧条目撞号')
  // 没处理完的一条不落：排 85 条，面板上全在；同一分钟里排满了字母也不撞号
  for (let i = 0; i < 85; i += 1) await send('qq:group:987654321', `排队${i}`)
  const st = await state()
  ok(st.items.filter((x) => x.state === 'pending').length === 86 && new Set(st.items.map((x) => x.id)).size === st.items.length, 't5) 没处理完的超过 80 条也全列出来，编号都不重复')

  // 两条建议相差 1 毫秒。之后只拨钟，不再保存队列。
  const [late, due] = ids.slice(-2)
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  await api('POST', '/act', { id: late, action: 'suggest', text: '先喝水' })
  now += 1
  await api('POST', '/act', { id: due, action: 'suggest', text: '先吃饭' })
  now += 7 * 24 * 3600_000
  ok((await item(late)).state === 'expired' && (await item(due)).state === 'asked', '面板按查看时刻区分刚满七天和已经超时')
  ok(saved().items.find((x) => x.id === late).state === 'asked', '查看面板不改队列文件')
  const missing = await review({ pick: 'cat' })
  ok(!missing.ok && missing.message.endsWith('等你选的还有：' + due + '。'), '缺编号时只列还可以选的建议')
  const expired = await review({ id: late, pick: 'cat' })
  ok(!expired.ok && expired.message.includes('作废') && toGroup().length === 0, '超过七天的建议不能发出')
  const accepted = await review({ id: due, pick: 'cat' })
  Date.now = realNow
  ok(accepted.ok && toGroup().length === 1 && toGroup()[0] === '先吃饭', '刚满七天仍可选择并发送')
  ok(saved().notes.filter((n) => n.kind === 'expired' && n.id === late).length === 1, '后续保存只记一次作废')
}
for (const d of effects) if (typeof d === 'function') d()
process.exit(process.exitCode ?? 0)
