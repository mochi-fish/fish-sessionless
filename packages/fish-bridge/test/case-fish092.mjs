// 第 28 条接真 dsh-fish：真 ask_owner、真 answerCard，桥在中间，假的只有 QQ。
// 用法：FISH_DIR=<dsh-fish 目录> node test-fish092.mjs <local-bridge 副本> <临时目录>
// 第 16 条：戳一戳 + 群里的表情包 + 发表情包的提示
// 用法：node test-poke.mjs <local-bridge 副本> <临时目录>
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
if (!process.env.CARDS_PART) rmSync(join(PDIR, 'local-bridge.cards.json'), { force: true })
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), [
  'export class OneBotConnection {',
  '  constructor () { this.seen = [] }',
  "  onFrame (data) { const f = JSON.parse(String(data)); if (f.post_type === 'notice') return 'ignored'; this.seen.push(f); return 'handled' }",
  '}',
].join('\n'))
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.sent = []; this.calls = []; this.downloads = 0; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  "  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@123456789')) return; await this.dispatchFollowup(m.chatId, m.text, 'member', m.nickname) }",
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  "  async buildBody (text, media) { this.downloads += media.length; let i = 0; return text.split('[图片]').map((p, k) => (k === 0 ? '' : '[图片:C:/fake/' + (media[i++].file ?? 'mface') + ']') + p).join('') }",
  '  async sendSegments (chatId, segments) { this.segs = (this.segs ?? []).concat([{ chatId, segments }]); return 1 }',
  "  async guardedConnectionCall (action, params) { this.calls.push({ action, params }); if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT; process.env.DSH_MEME_HOME = tmp
mkdirSync(join(tmp, '.dsh', 'meme-packs', 'happy'), { recursive: true }); writeFileSync(join(tmp, '.dsh', 'meme-packs', 'happy', 'deyi.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const conn = new OneBotConnection()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const send = (chat, text) => registered.get('im_send').execute({ chat, text_ja_jp: 'テスト', text_zh_cn: text }, { agent: main })
let mid = 1
const say = (uid, nick, text, extra = {}) => b.processInbound({ kind: 'group', userId: String(uid), groupId: '987654321', chatId: 'group:987654321', text, media: [], messageId: String(++mid), nickname: nick, ...extra })

// ---- 第 28 条：卡片转到 QQ 私聊 ----
import { readFileSync as readF, existsSync as existsF, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const CARD_FILE = join(PDIR, 'local-bridge.cards.json')
const OWNER = '111111111'
let nextId = 100
let sendFails = false
b.sendToChat = async function (chatId, text) {
  if (sendFails) throw new Error('断线了')
  this.sent.push({ chatId, text })
  return [String(++nextId)]
}
// 卡片走 sendSegments（按文字发），提醒走 sendToChat。这里记在一起
b.sendSegments = async function (chatId, segments) {
  if (sendFails) throw new Error('断线了')
  this.sent.push({ chatId, text: segments[0].data.text, segments })
  return String(++nextId)
}

const FISH_DIR = need('FISH_DIR')
const fishUrl = (f) => pathToFileURL(join(FISH_DIR, 'lib', f)).href
const { registerAsk } = await import(fishUrl('ask.js'))
const { answerCard } = await import(fishUrl('cardanswer.js'))
const { readEvents } = await import(fishUrl('store.js'))
const { loadConfig } = await import(fishUrl('settings.js'))
const { registerBringBack } = await import(fishUrl('keep.js'))
const fishRoot = FISHROOT
writeFileSync(join(fishRoot, 'events.jsonl'), '')
let tenant = { ok: true, instanceId: 'x' }
// 和 0.9.2 的 lib/index.js 一样：异步，要认领了才写
let bootDelay = Promise.resolve()
;(l['dsh-fish/answer'] ??= []).push(async (answer) => {
  await bootDelay
  if (tenant?.ok === false || !tenant?.instanceId) return { ok: false, why: tenant?.why || '启动没走完，不知道这个家是不是自己的，这次没写。' }
  return answerCard(fishRoot, answer)
})
const bailCalls = []
ctx.bail = (name, ...args) => {
  bailCalls.push(name)
  for (const fn of l[name] ?? []) {
    const r = fn(...args)
    if (r !== undefined && r !== null) return r
  }
  return undefined
}
const asked = []
const agent = { id: 'session-main' }
const fishCtx = {
  get: (name) => (name === 'agents' ? { get: (id) => (id === 'session-main' ? agent : undefined), list: () => [agent], roots: () => [agent] } : undefined),
  userQuestions: { ask: async (req) => { asked.push(req); return { answers: [{ id: 'q', selected: ['可以'] }] } } },
  bail: (...a) => ctx.bail(...a),
  tools: { register: (spec) => { fishCtx.specs ??= new Map(); fishCtx.specs.set(spec.name, spec); return () => {} } },
}
registerAsk(fishCtx, { root: fishRoot })
const askOwner = (args) => fishCtx.specs.get('ask_owner').execute({ question: '今天能歇一天吗', why: '有点累', options: ['可以', '这次不行'], ...args }, { session: { header: { id: 'session-main' } }, agent: { session: { id: 'session-main' } } })
const pm = (text, extra = {}) => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: 'private:' + OWNER, text, media: [], messageId: String(++mid), ...extra })
const lastPrompt = () => prompts.at(-1)?.content[0].text ?? ''
const events = async () => (await readEvents(fishRoot)).events
const lastCardSent = () => b.sent.filter((m) => String(m.text).includes('【卡片】')).at(-1)
const parse = (out) => { try { return typeof out === 'string' ? JSON.parse(out) : out } catch { return out } }

// 1. 真 ask_owner -> 桥接走 -> 发到私聊
b.sent = []
const first = parse(await askOwner({ kind: 'rest' }))
ok(asked.length === 0, 'a) 桥接走了，不弹桌面卡片')
ok(first?.said === 'relayed', 'a2) dsh-fish 认为转走了（' + JSON.stringify(first).slice(0, 120) + '）')
const card1 = lastCardSent()
ok(card1 !== undefined && card1.chatId === 'private:' + OWNER, 'a3) 卡发到他的私聊')
ok(String(card1?.text).includes('今天能歇一天吗') && String(card1?.text).includes('可以') && String(card1?.text).includes('这次不行'), 'a4) 问题和选项都在卡上')
ok(String(card1?.text).includes('有点累'), 'a5) 为什么也在卡上')
const asks = (await events()).filter((e) => e.type === 'meta' && String(e.text).startsWith('ask:') || e.type === 'ask')
ok(asks.length >= 1, 'a6) 真事件写了（' + (await events()).map((e) => e.type).join(',') + '）')

// 2. 没引用回一句：不算答
await pm('可以')
let settled = (await events()).filter((e) => /settle|answer|decided|答/.test(JSON.stringify(e)) && e.type !== 'ask')
ok(allCardsOpen() === 1, 'b) 没引用的不算答，卡还开着')

// 3. 引用回选项：真 answerCard 记上
const id1 = String(card1.id ?? '')
const before = prompts.length
await pm('[引用]1', { replyId: String(nextId) })
ok(allCardsOpen() === 0, 'c) 引用回第一个选项，卡关了')
ok(prompts.length > before && lastPrompt().includes('兔答了你那张卡') && lastPrompt().includes('可以'), 'c2) 她收到一句结果')
const after = await events()
ok(after.some((e) => e.type === 'meta' && String(e.text).startsWith('rest:')), 'c3) kind=rest 真的记上了 rest:（' + after.map((e) => String(e.text ?? e.type).slice(0, 12)).join(' | ') + '）')

// 4. 同一张再答：真 answerCard 说已经答过，桥不崩
const n4 = b.sent.length
await pm('[引用]2', { replyId: String(nextId) })
ok(allCardsOpen() === 0, 'd) 再答一次不会重开')

// 5. dsh-fish 启动没走完：async 的 {ok:false}，桥告诉他没记上，也告诉她
writeFileSync(join(fishRoot, 'events.jsonl'), '')
const second = parse(await askOwner({ question: '能换个工具吗', kind: 'need-tool', subject: 'x', options: ['给', '不给'] }))
const c2 = lastCardSent()
if (second?.said === 'relayed' && c2 !== undefined) {
  tenant = { ok: true }
  const failedBefore = b.sent.length
  await pm('[引用]1', { replyId: String(nextId) })
  ok(b.sent.slice(failedBefore).some((m) => String(m.text).includes('没记上')), 'e) 没走完启动：告诉他没记上')
  ok(lastPrompt().includes('没记上'), 'e2) 也告诉她')
  ok(allCardsOpen() === 1, 'e3) 卡还开着')
  tenant = { ok: true, instanceId: 'x' }
  // 启动中途答的：等到启动走完才结算
  let release
  bootDelay = new Promise((r) => { release = r })
  const pending = pm('[引用]1', { replyId: String(nextId) })
  await sleep(30)
  ok(allCardsOpen() === 1, 'e4) 启动没走完时在等')
  release()
  await pending
  ok(allCardsOpen() === 0, 'e5) 走完就记上')
} else {
  ok(false, 'e) 第二张没转走：' + JSON.stringify(second).slice(0, 160))
}

// 6. 带凭据的卡：dsh-fish 留在本机，不给桥
const relayedBefore = status().cards?.relayed
writeFileSync(join(fishRoot, 'events.jsonl'), '')
const askedBefore = asked.length
const secret = parse(await askOwner({ question: '这个 token 能用吗', kind: 'need-tool', subject: 'y', options: ['sk-abcdefghijklmnop1234', '不行'] }))
ok(secret?.said !== 'relayed' && status().cards?.relayed === relayedBefore, 'f) 带凭据的卡不转给桥（' + JSON.stringify(secret).slice(0, 80) + '）')
ok(asked.length === askedBefore + 1, 'f2) 留在本机的卡片上')

// 7. 没有 qq 通道、路由没开时不接，dsh-fish 退回桌面卡
ok(bailCalls.includes('dsh-fish/card') && bailCalls.includes('dsh-fish/answer'), 'g) 两个事件都走了共用的 bail')
function allCardsOpen () { const f = join(PDIR, 'local-bridge.cards.json'); return existsF(f) ? JSON.parse(readF(f, 'utf8')).cards.filter((c) => c.closed !== true).length : 0 }
function status () { return JSON.parse(readF(join(PDIR, 'local-bridge.status.json'), 'utf8')) }
process.exit(process.exitCode ?? 0)
