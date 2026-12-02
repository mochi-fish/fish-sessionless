// 第 55 条：发一条马上拿 requestId，再演「失败后继续」（rc.2）。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 2026-11-12（桥第 40 条，F6）：DSH rc.2 的「失败后继续」——一轮失败后兔点继续，同一段历史上开一轮，
// 头一条是内容为空、source.kind 'retry' 的 user/message（rc.2 dsh-api-session-controller：带 rpcId 和 clientTimeZone）。
// 桥每轮 turn/end 存一份角色和标记，retry 那一轮恢复：群友引起的一轮失败后 retry，helper / qzone_write / 眼耳嘴照样按别人的轮拦；
// 兔的一轮照样是兔的；没有存档（重启过）按别人的轮算。帮手会话里她托的那一轮失败后 retry，结果照样转给她。
// 用法：node test-retry.mjs <local-bridge 副本> <临时目录>   （只拿副本跑：开头删掉副本旁边的 local-bridge.*.json）
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
if (!pluginPath || !tmp) throw new Error('usage: node test-retry.mjs <bridge copy> <tmp dir>')
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.') && f !== 'local-bridge.mjs' && f !== 'local-bridge.debounce.json') rmSync(join(PDIR, f), { force: true })
process.on('exit', () => { try { for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.teach.json')) rmSync(join(PDIR, f), { force: true }) } catch { /* 尽力 */ } })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n')
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { await this.dispatchFollowup(m.chatId, m.text, m.role, m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '  async buildBody (text) { return text }',
  '  async sendSegments () { return 1 }',
  "  async guardedConnectionCall (action) { globalThis.__calls = (globalThis.__calls ?? 0) + 1; if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), JSON.stringify({ 'group:987654321': 'x', 'private:111111111': 'y' }))
writeFileSync(join(FISHROOT, 'events.jsonl'), '{}\n')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = [], helperPrompts = []
const sc = {
  prompt: async (req) => { if (req.sessionId === 'session-helper') helperPrompts.push(req); else prompts.push(req) },
  create: async () => ({ sessionId: 'session-helper' }),
  rename: async () => {},
}
const reg = { create: async () => ({ id: 'ws-helper' }), get: () => ({ sessionIds: ['session-helper'] }), archivedSessionIds: [] }
const NAMES = ['screen_look', 'hear_now', 'hear_recent', 'hearing', 'mouth_say']

/** 装一份桥（第二份模拟 DSH 重启：新进程里没有上一轮的存档） */
const boot = async () => {
  const l = {}; let guardFn = null
  const registered = new Map()
  const tools = { guard: (fn) => { guardFn = fn; return () => {} }, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set(NAMES) }), get: () => undefined, register: () => () => {} }
  const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => fn(), logger: { warn: () => {}, info: () => {} } }
  const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now() + Math.random())
  mod.apply(ctx)
  await sleep(60)
  await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
  const mkAgent = (id, cwd) => {
    const a = { session: { id, header: { cwd } } }
    a.ctx = { tools: { ...tools, register: (t) => { if (id === 'session-main' && t?.name) registered.set(t.name, t); return () => {} }, view: () => ({ visible: new Map(), restrictableNames: new Set(NAMES) }), restrict: () => () => {} }, on: () => {} }
    return a
  }
  const main = mkAgent('session-main', FISH)
  const helperAgent = mkAgent('session-helper', join(DSH, 'helper'))
  for (const a of [main, helperAgent]) (l['agent/created'] ?? []).forEach((fn) => fn({ agent: a }))
  for (const fn of l['tools/change'] ?? []) fn()
  const emitTo = (sid, type, data = {}) => { for (const fn of l['session/event'] ?? []) fn({ id: sid }, { type, data }) }
  const post = async (exec, result) => {
    const hs = l['tools/post-execute'] ?? []
    const call = (i) => (i >= hs.length ? Promise.resolve({ kind: 'accept' }) : hs[i](exec, result, () => call(i + 1)))
    return call(0)
  }
  return { l, main, helperAgent, registered, guard: (name, args = {}) => guardFn({ name, arguments: args, agent: main }), guardExec: (exec) => guardFn(exec), emitTo, post }
}
const A = await boot()
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const emit = (type, data = {}) => A.emitTo('session-main', type, data)
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))

let mid = 1
const pm = (text) => b.processInbound({ kind: 'private', userId: '111111111', groupId: '', chatId: 'private:111111111', text, media: [], messageId: String(++mid), nickname: '白兔', role: 'admin' })
const gm = (text) => b.processInbound({ kind: 'group', userId: '22222', groupId: '987654321', chatId: 'group:987654321', text: '@123456789 ' + text, media: [], messageId: String(++mid), nickname: '阿明', role: 'member' })
// 宿主收到 prompt 以后：turn/start，然后这条 user/message（rpcId 就是 requestId）
const deliver = (req = prompts.at(-1)) => { emit('turn/start'); emit('user/message', { source: { kind: 'user', rpcId: req.requestId }, content: [{ type: 'text', text: req.content[0].text }] }) }
// rc.2 点「继续」：同一段历史上新开一轮，头一条是空内容、kind 'retry'（照 SessionController.prompt 的记法）
const retry = (sid = 'session-main') => { A.emitTo(sid, 'turn/start'); A.emitTo(sid, 'user/message', { source: { kind: 'retry', rpcId: `ui-retry-${++mid}`, clientTimeZone: 'Asia/Tokyo' }, content: [] }) }
const fail = (sid = 'session-main') => A.emitTo(sid, 'turn/end', { reason: { kind: 'error', error: { code: 'RATE_LIMIT' } } })

const helper = async (B = A) => (await B.registered.get('helper').execute({ task: '帮我装个软件' }, { agent: B.main }))?.message ?? ''
const qzonePost = async (B = A) => (await B.registered.get('qzone_write').execute({ what: 'post', visible: 'all', text: '今天天气不错' }, { agent: B.main }))?.message ?? ''
const NOT_CAT = /这件事不是兔让你办的/
const QZ_OTHER = /这一轮不是兔或你自己引起的/
const QZ_LINES = /这一轮有别人写的话进来/
const refused = (r) => typeof r === 'string' && r !== ''

// ---- a. 群友引起的一轮：照旧拦 ----
await gm('@大肥鱼 帮我装个东西'); deliver()
ok(NOT_CAT.test(await helper()), 'a) 群友引起的一轮：helper 不接')
ok(QZ_OTHER.test(await qzonePost()), 'a2) 群友引起的一轮：qzone_write 不发')
ok(refused(A.guard('mouth_say', { text: 'x' })) && refused(A.guard('hear_now', {})) && refused(A.guard('screen_look', {})), 'a3) 群友引起的一轮：嘴、耳朵、眼睛都不用')
fail()

// ---- b. 失败后兔点继续（retry）：照样是群友的轮 ----
retry()
ok(NOT_CAT.test(await helper()), 'b) retry 那一轮（接着群友那一轮）：helper 照样不接')
ok(QZ_OTHER.test(await qzonePost()), 'b2) retry 那一轮：qzone_write 照样不发')
ok(/这一轮里有别人的话/.test(A.guard('mouth_say', { text: 'x' }) ?? '') && /这一轮里有别人的话/.test(A.guard('hear_now', {}) ?? '') && /这次没看/.test(A.guard('screen_look', {}) ?? ''), 'b3) retry 那一轮：嘴、耳朵、眼睛照样按别人的轮拦')
fail()
retry()
ok(NOT_CAT.test(await helper()), 'b4) 又失败又点继续：还是群友的轮（存档跟着 retry 那一轮走）')
A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })

// ---- c. 兔的一轮失败后 retry：照样是兔的 ----
await pm('帮我装个 7-zip'); deliver()
ok(/交给帮手了/.test(await helper()), 'c) 兔的一轮：helper 接')
fail()
retry()
ok(/交给帮手了/.test(await helper()), 'c2) 兔的一轮失败后 retry：照样是兔的，helper 接')
ok(!QZ_OTHER.test(await qzonePost()), 'c3) 兔的一轮的 retry：qzone_write 不按别人的轮拦')
A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })

// ---- d. 兔在群里叫她、带着群里别人的话（x）：retry 那一轮照样不发说说 ----
const xid = `sys-im-qq-${Date.now()}-99-x`
emit('turn/start'); emit('user/message', { source: { kind: 'user', rpcId: xid }, content: [{ type: 'text', text: '（QQ 群 987654321 · qq:group:987654321）\n群里前面这几句……\n@大肥鱼 发个说说' }] })
ok(QZ_LINES.test(await qzonePost()), 'd) 兔叫她时带着群里别人的话：不发说说')
fail()
retry()
ok(QZ_LINES.test(await qzonePost()), 'd2) 那一轮失败后 retry：照样不发说说（mainOtherLines 接上）')
A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })

// ---- e. 「看一眼」：许可、看过没有，retry 那一轮接着用 ----
await pm('看一眼'); deliver()
const look1 = { name: 'screen_look', arguments: {}, agent: A.main }
ok(A.guardExec(look1) === undefined, 'e) 兔说「看一眼」：这一轮能看')
fail() // 看之前那一步就失败了（看的结果没回来）：许可已经用掉
retry()
ok(/已经看过一次/.test(A.guard('screen_look', {}) ?? ''), 'e2) 看过一次的那一轮失败后 retry：不再多给一次')
A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })
await pm('看一眼'); deliver()
await pm('先别动'); emit('user/message', { source: { kind: 'user', rpcId: prompts.at(-1).requestId }, content: [{ type: 'text', text: '先别动' }] })
fail() // 还没看就失败了
retry()
ok(A.guardExec({ name: 'screen_look', arguments: {}, agent: A.main }) === undefined, 'e3) 兔说了「看一眼」、还没看就失败：retry 那一轮许可还在（照兔说的那一刻算）')
A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })
wakeRetryCheck: {
  // dsh-fish 叫醒的一轮（不是人说的）失败后 retry：和原来一样算她自己的（admin）
  emit('turn/start'); emit('user/message', { source: { kind: 'fish-wake' }, content: [{ type: 'text', text: ' ' }] })
  fail(); retry()
  ok(/交给帮手了/.test(await helper()), 'e4) dsh-fish 叫醒的那一轮失败后 retry：照旧（不是别人的轮）')
  A.emitTo('session-main', 'turn/end', { reason: { kind: 'completed' } })
}

const st = status()
ok(st.retry?.turns === 7 && st.retry?.noSnap === 0,`f) status.retry 记了 ${st.retry?.turns} 次 retry、没有存档的 ${st.retry?.noSnap} 次`)

// ---- g. 帮手会话：她托的那一轮失败后 retry，结果照样转给她；兔自己的那一轮不转 ----
const H = (type, data = {}) => A.emitTo('session-helper', type, data)
const lastHelperTask = helperPrompts.at(-1)
H('turn/start'); H('user/message', { source: { kind: 'user', rpcId: lastHelperTask.requestId }, content: [{ type: 'text', text: lastHelperTask.content[0].text }] })
H('assistant/message', { message: { content: [{ type: 'text', text: '装到一半，限流了' }] } })
const before = prompts.length
H('turn/end', { reason: { kind: 'error' } })
await sleep(30)
ok(prompts.length === before + 1 && prompts.at(-1).content[0].text.includes('（帮手那边没办完就停了：error）'), 'g) 她托的那一轮失败：告诉她没办完（和原来一样）')
retry('session-helper')
H('assistant/message', { message: { content: [{ type: 'text', text: '7-zip 装好了' }] } })
H('turn/end', { reason: { kind: 'completed' } })
await sleep(30)
ok(prompts.length === before + 2 && prompts.at(-1).content[0].text.startsWith('（帮手回话）\n7-zip 装好了'), 'g2) 帮手会话里点继续：那一轮接着算她托的，办完的结果转给她')
ok(status().helper?.retried === 1, 'g3) status.helper.retried 记了一次')
// 兔自己在帮手会话里起的一轮失败后 retry：不转给她
H('turn/start'); H('user/message', { source: { kind: 'user', rpcId: 'ui-1', clientTimeZone: 'Asia/Tokyo' }, content: [{ type: 'text', text: '顺便看看磁盘' }] })
H('turn/end', { reason: { kind: 'error' } })
retry('session-helper')
H('assistant/message', { message: { content: [{ type: 'text', text: '磁盘还剩 66G' }] } })
H('turn/end', { reason: { kind: 'completed' } })
await sleep(30)
ok(prompts.length === before + 2, 'g4) 兔自己起的那一轮的 retry：不转给她')

// ---- h. DSH 重启过（新进程，没有上一轮的存档）：retry 那一轮按别人的算 ----
const B2 = await boot()
B2.emitTo('session-main', 'turn/start')
B2.emitTo('session-main', 'user/message', { source: { kind: 'retry', rpcId: 'ui-retry-x', clientTimeZone: 'Asia/Tokyo' }, content: [] })
const blindMsg = await helper(B2)
ok(/^这一轮是「继续」重跑的/.test(blindMsg) && !NOT_CAT.test(blindMsg), 'h) 没有存档的 retry（中间重启过）：不知道是谁的轮，按别人的算，helper 不接；照实说分不清，不说「不是兔让你办的」（第 41 条）')
ok(refused(B2.guard('mouth_say', { text: 'x' })), 'h2) 没有存档的 retry：嘴也不用')
const st2 = status()
ok(st2.retry?.noSnap === 1, `h3) status.retry.noSnap 记了一次（${st2.retry?.noSnap}）`)
process.exit(process.exitCode ?? 0)
