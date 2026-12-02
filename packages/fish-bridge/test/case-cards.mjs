// 第 55 条：回卡片的私聊、别人的私聊引用：一进来马上看送不送、送给她的那一轮。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 第 28 条：dsh-fish 的卡片转到兔的 QQ 私聊，兔在 QQ 上答（引用回卡、重启后接着认、过期的清掉）。
// 用法：node case-cards.mjs <local-bridge 副本> <临时目录>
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
const answers = []
let answerResult = { ok: true }
ctx.bail = (name, arg) => {
  if (name !== 'dsh-fish/answer') return undefined
  answers.push(arg)
  return Promise.resolve(answerResult)
}
const cardFn = l['dsh-fish/card'][0]
const Q = (question = '能给我这个工具吗', labels = ['可以', '这次不行']) => [{ id: 'ask-x', header: '大肥鱼有事想问你', question, options: labels.map((label) => ({ label })) }]
const makeCard = async (id = 'ask:ev_1', question, labels) => cardFn({ id, sessionId: 'session-main', questions: Q(question, labels), detail: '想先核对' })
const pm = (text, extra = {}) => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: `private:${OWNER}`, text, media: [], messageId: String(++mid), nickname: '白兔', ...extra })
const lastPrompt = () => prompts.at(-1)?.content[0].text ?? ''
const allCards = () => (existsF(CARD_FILE) ? JSON.parse(readF(CARD_FILE, 'utf8')).cards : [])
const openCards = () => allCards().filter((c) => c.closed !== true)
const statusOf = () => JSON.parse(readF(join(PDIR, 'local-bridge.status.json'), 'utf8'))
const lastSent = () => b.sent.at(-1)?.text ?? ''

if (process.env.CARDS_PART === '2') {
  // 重启之后：文件里的卡还认
  ok(allCards().length === 4, '重启：文件里有四张（新的、三天前的、八天前的、记上过的）')
  await pm('[引用]1', { replyId: '444' })
  ok(answers.length === 0 && allCards().length === 3, '重启：八天前的只是清旧账，不再认')
  await pm('[引用]1', { replyId: '555' })
  ok(answers.length === 1 && answers[0].id === 'ask:ev_fresh' && answers[0].selected[0] === '可以', '重启：引用的照认')
  ok(lastPrompt().includes('兔答了你那张卡') && lastPrompt().includes('还留着的问题') && lastPrompt().includes('可以'), '重启：她收到一句')
  ok(lastPrompt().includes('（这张是 ') === false, '当天的卡不写日期')
  await pm('[引用]2', { replyId: '666' })
  ok(/（这张是 \d+ 月 \d+ 日问的）/.test(lastPrompt()), '隔天答的写上是哪天问的')
  const again = prompts.length
  const sentBefore = b.sent.length
  await pm('[引用]1', { replyId: '777', messageId: 'mid-closed' })
  ok(prompts.length === again && b.sent.length === sentBefore && answers.every((a) => a.id !== 'ask:ev_closed'), '重启后，记上的那条重投：不再问、不再说')
  ok(answers.at(-1)?.id === 'grant:ev_three' && answers.at(-1)?.selected?.[0] === '这次不行', '三天前的规矩申请：过没过期由 dsh-fish 说了算，桥照样送过去')
  process.exit(process.exitCode ?? 0)
}

if (process.env.CARDS_PART === '3') {
  ok(existsF(CARD_FILE) === false, '坏掉的卡片记录挪到一边，不被下次保存盖掉')
  await makeCard('ask:after-bad')
  ok(statusOf().cards?.lastError?.includes('读不出来'), 'status 里看得到')
  ok(openCards().length === 1, '之后接卡照常')
  ok(readdirSync(PDIR).some((f) => f.startsWith('local-bridge.cards.json.bad-')), '坏文件留着，能找回来')
  for (const f of readdirSync(PDIR)) if (f.startsWith('local-bridge.cards.json.bad-')) rmSync(join(PDIR, f))
  process.exit(process.exitCode ?? 0)
}

const src = readF(pluginPath, 'utf8')
const hidden = src.slice(src.indexOf('const FISH_TOOL_HIDDEN'), src.indexOf('const FISH_CHANGES_FILE'))
ok(!hidden.includes('bili_humanism_status') && hidden.includes('bili_humanism_cancel') && hidden.includes('bili_humanism_probe'), 'status 放开了，别的维护工具还藏着')

// 接卡
ok(cardFn({ id: 'ask:ev_x', sessionId: 'session-other', questions: Q() }) === undefined, '别的会话的卡不接，同步返回不挡别人')
ok(cardFn({ id: '', sessionId: 'session-main', questions: Q() }) === undefined, '没有 id 不接')
ok(cardFn({ id: 'ask:ev_x', sessionId: 'session-main', questions: [...Q(), ...Q()] }) === undefined, '两道题的不接')
ok(cardFn({ id: 'ask:ev_x', sessionId: 'session-main', questions: [{ question: '行吗', options: [] }] }) === undefined, '没选项的不接')
sendFails = true
ok(await makeCard('ask:ev_down') === undefined && allCards().length === 0, 'QQ 发不出去：不接，不记')
sendFails = false
const taken = await makeCard()
ok(taken?.via === 'QQ 私聊', '接走了，告诉 dsh-fish 去处')
const cardMsg = b.sent.at(-1)
ok(cardMsg.segments?.[0]?.type === 'text', '卡片按文字发，不走会变成图片的那条路')
ok(cardMsg.chatId === `private:${OWNER}`, '发到他的私聊')
ok(cardMsg.text === '【卡片】大肥鱼有事想问你\n能给我这个工具吗\n为什么：想先核对\n1 可以 / 2 这次不行\n引用这条回复，回数字或选项才记上。', `卡片的样子（${cardMsg.text.replace(/\n/g, ' | ')}）`)
ok(openCards().length === 1 && openCards()[0].ids[0] === String(nextId) && openCards()[0].options.length === 2, '记下了卡 id 和 message_id')
ok(await cardFn({ id: 'ask:ev_1', sessionId: 'main', questions: Q() }) !== undefined && openCards().length === 1, '会话 id 有没有 session- 前缀都认；同一张不记两遍')
ok(!JSON.stringify(allCards()).includes('想先核对'), '她的理由不落这份文件')
const emoji = await makeCard('ask:ev_emoji', `${'字'.repeat(39)}😀后面`)
ok(emoji?.via !== undefined && allCards().find((c) => c.id === 'ask:ev_emoji').q.isWellFormed() && allCards().find((c) => c.id === 'ask:ev_emoji').q.endsWith('😀'), '记下的问题按字符截，不留半个 emoji')
await pm('[引用]1', { replyId: String(nextId) })
ok(lastPrompt().includes('😀」→ 可以') && lastPrompt().isWellFormed(), '送她的那句是完整的')
answers.length = 0

// 别人、群里不算
let id = openCards()[0].ids[0]
let n0 = prompts.length
await b.processInbound({ kind: 'private', userId: '123456', groupId: '', chatId: 'private:123456', text: '1', media: [], messageId: String(++mid), nickname: '路人', replyId: id })
ok(answers.length === 0 && prompts.length === n0 + 1, '别人的私聊引用了也不算')
await say(OWNER, '白兔', '[引用]1 @123456789', { replyId: id })
ok(answers.length === 0 && openCards().length === 1, '群里引用了也不算')

// 引用这条回 1
n0 = prompts.length
let sent0 = b.sent.length
await pm('[引用]1', { replyId: id })
ok(answers.at(-1)?.id === 'ask:ev_1' && answers.at(-1)?.selected?.[0] === '可以' && answers.at(-1)?.note === undefined, '引用回 1：记成第一个选项')
ok(prompts.length === n0 + 1 && lastPrompt().includes('兔答了你那张卡：「能给我这个工具吗」→ 可以') && !lastPrompt().includes('[引用]'), '原话不送，换成一句')
ok(lastPrompt().startsWith(`（QQ 私聊 · 兔 · qq:private:${OWNER}）`), '那一句标着他的私聊')
ok(openCards().length === 0, '答完这张就关了')
ok(b.sent.length === sent0, '记上了不用再告诉他')

// 已经答过的再引用：dsh-fish 说原因
answerResult = { ok: false, why: '这条已经答过了' }
n0 = prompts.length
await pm('[引用]2', { replyId: id })
ok(answers.at(-1)?.selected?.[0] === '这次不行', '再引用一次：还是问 dsh-fish，账只有它知道')
ok(lastSent() === '【卡片】这张没记上：这条已经答过了。', '告诉他原因')
ok(prompts.length === n0 + 1 && lastPrompt().includes('兔想答你那张卡') && lastPrompt().includes('→ 这次不行') && lastPrompt().includes('没记上：这条已经答过了') && !lastPrompt().includes('[引用]2'), '也告诉她他选了什么、没记上，不让她以为答上了')
answerResult = { ok: true }

// 选项的各种写法
const labelCase = async (cardId, labels, reply, expected, msg) => {
  await makeCard(cardId, undefined, labels)
  const mine = String(nextId)
  const a0 = answers.length
  await pm(`[引用]${reply}`, { replyId: mine })
  ok(answers.length === a0 + (expected === undefined ? 0 : 1) && (expected === undefined || answers.at(-1)?.selected?.[0] === expected), msg)
  await pm(`[引用]${labels?.[0] ?? '1'}`, { replyId: mine }) // 收掉这张，别留给下一条
}
await labelCase('ask:o1', undefined, '这次不行。', '这次不行', '选项原文带句号也认')
await labelCase('ask:o2', undefined, '２', '这次不行', '全角数字也认')
await labelCase('ask:o3', undefined, '1 可以', '可以', '照抄卡上的「1 可以」也认')
await labelCase('ask:o4', undefined, '2、这次不行', '这次不行', '「2、这次不行」也认')
await labelCase('ask:o5', ['可以。', '这次不行。'], '可以。', '可以。', '选项本身带句号也认')
await labelCase('ask:o6', ['好的！', '不要！'], '好的！', '好的！', '选项本身带全角叹号也认')
await labelCase('ask:o7', ['30', '60'], '30', '30', '选项是数字：认原文')
await labelCase('ask:o8', ['2', '3', '4'], '4', '4', '选项是数字：第四个不存在也按原文认')
await labelCase('ask:o9', ['2', '3', '4'], '2', '2', '选项是数字：原文，不是第几个')
await labelCase('ask:o10', ['30', '60'], '2', undefined, '选项是数字、回的不是原文：不算')
await labelCase('ask:o12', ['可以！', '可以'], '可以', '可以', '两个选项只差标点：一模一样的优先')
await makeCard('ask:plain', undefined, ['2', '3'])
ok(lastSent().includes('\n2 / 3\n引用这条回复，回选项原文才记上。'), `选项是数字时卡上不编号（${lastSent().replace(/\n/g, ' | ')}）`)
await pm('[引用]行', { replyId: String(nextId) })
ok(lastSent().includes('要记就引用那张卡回 2、3。'), '提醒也说回选项原文')
const plainHint = String(nextId)
await pm('[引用]3', { replyId: plainHint })
ok(answers.at(-1)?.id === 'ask:plain' && answers.at(-1)?.selected?.[0] === '3', '引用提醒那句回选项也算答这张卡')
await labelCase('ask:o11', undefined, '1 这次不行', undefined, '数字和选项对不上：不猜')

// 引用了但说的是别的：不猜，卡还开着
for (const [reply, msg] of [['行', '「行」'], ['好', '「好」'], ['👍', '表情'], ['7', '没有第 7 个'], ['可以，不过这是私事，只给一周', '一段话']]) {
  await makeCard('ask:free')
  const mine = String(nextId)
  const a0 = answers.length
  n0 = prompts.length
  await pm(`[引用]${reply}`, { replyId: mine })
  ok(answers.length === a0, `${msg}：不记账`)
  ok(openCards().some((c) => c.id === 'ask:free'), `${msg}：卡还开着`)
  ok(lastSent().startsWith('【卡片】这句没记成选项。要记就引用那张卡回 1、2。'), `${msg}：提醒他，不然他以为记上了`)
  ok(prompts.length === n0 + 1 && lastPrompt().includes(reply), `${msg}：他的话照常送她`)
  await pm('[引用]2', { replyId: mine })
  ok(answers.length === a0 + 1 && answers.at(-1)?.selected?.[0] === '这次不行', `${msg}：之后再引用回数字就记上了`)
}
ok(!JSON.stringify(answers).includes('私事'), '账上不留他的原话')

// 引用别的消息
await makeCard('ask:ev_6', '第六个问题')
id = String(nextId)
const a0 = answers.length
await pm('[引用]1', { replyId: '99999' })
ok(answers.length === a0 && openCards().some((c) => c.id === 'ask:ev_6'), '引用的是别的消息：不算回答')

// message_id 对不上时看引用内容
const calls0 = b.calls.length
const realCall = b.guardedConnectionCall
b.guardedConnectionCall = async function (action, params) {
  this.calls.push({ action, params })
  if (action === 'get_msg') return { raw_message: '【卡片】大肥鱼有事想问你\n第六个问题\n1 可以 / 2 这次不行' }
  return realCall.call(this, action, params)
}
await pm('[引用]2', { replyId: '88888' })
ok(answers.length === a0 + 1 && answers.at(-1)?.id === 'ask:ev_6' && answers.at(-1)?.selected?.[0] === '这次不行', 'message_id 对不上：引用的确实是这张卡就认')
ok(b.calls.slice(calls0).some((c) => c.action === 'get_msg' && c.params.message_id === 88888), '用 get_msg 看的')
b.guardedConnectionCall = realCall

// 引用的是【卡片】但对不上哪张：要说一声，记上时也没动静，不说他分不出来
sent0 = b.sent.length
n0 = prompts.length
b.guardedConnectionCall = async function (action, params) {
  this.calls.push({ action, params })
  if (action === 'get_msg') return { raw_message: '【卡片】大肥鱼有事想问你\n早就清掉的问题\n1 可以 / 2 这次不行' }
  return realCall.call(this, action, params)
}
const a5 = answers.length
await pm('[引用]1', { replyId: '77777' })
ok(answers.length === a5 && b.sent.length === sent0 + 1 && lastSent().startsWith('【卡片】引用的这条对不上开着的卡，没记上。'), '对不上的【卡片】：告诉他没记上')
ok(prompts.length === n0 + 1 && lastPrompt().includes('[引用]1'), '他的话照常送她')
b.guardedConnectionCall = async function (action, params) {
  if (action === 'get_msg') return { raw_message: '就是一句普通的话' }
  return realCall.call(this, action, params)
}
sent0 = b.sent.length
await pm('[引用]1', { replyId: '77778' })
ok(b.sent.length === sent0, '引用普通消息：不说话')
b.guardedConnectionCall = realCall

// 她出门时在另一条会话：bring_back 只能从那条调
writeFileSync(join(FISHROOT, 'outings.json'), JSON.stringify({ version: 1, outings: [{ sessionId: 'session-outing', status: 'active' }] }))
ok((await cardFn({ id: 'keepsake:k1', sessionId: 'session-outing', questions: Q('想带这个回家') }))?.via === 'QQ 私聊', '正在出门的那条会话的卡也接')
const k1Id = String(nextId)
ok(cardFn({ id: 'keepsake:k2', sessionId: 'session-stranger', questions: Q() }) === undefined, '别的会话还是不接')
rmSync(join(FISHROOT, 'outings.json'))
ok(cardFn({ id: 'keepsake:k3', sessionId: 'session-outing', questions: Q() }) === undefined, '回家了那条就不接了')
await pm('[引用]2', { replyId: k1Id })
ok(answers.at(-1)?.id === 'keepsake:k1' && lastPrompt().includes('想带这个回家'), '答了照常记账，她收到一句')

// 没引用的一律不算
await makeCard('ask:ev_7')
let a1 = answers.length
n0 = prompts.length
sent0 = b.sent.length
await pm('晚点说')
ok(answers.length === a1 && b.sent.length === sent0 && lastPrompt().includes('晚点说'), '没引用、说别的：不算，也不提醒')
await pm('1')
ok(answers.length === a1 && openCards().some((c) => c.id === 'ask:ev_7'), '没引用的「1」：不算，可能答的是别的事')
ok(lastSent().startsWith('【卡片】这句没记到卡上，也可能你说的是别的事。'), '提醒他一次')
ok(lastPrompt().endsWith('1') || lastPrompt().includes('\n1'), '他的话照常送她')
sent0 = b.sent.length
await pm('2')
await pm('可以')
ok(answers.length === a1 && b.sent.length === sent0, '一张卡只提醒一次')
await pm('[引用]1', { replyId: openCards().find((c) => c.id === 'ask:ev_7').ids[0] })
ok(answers.at(-1)?.id === 'ask:ev_7', '引用的还认')

// 两张开着时的提醒没说是哪张：引用它不算答任何一张
await makeCard('ask:two-a')
await makeCard('grant:two-b')
sent0 = b.sent.length
await pm('1')
ok(b.sent.length === sent0 + 1 && lastSent().startsWith('【卡片】这句没记到卡上'), '两张开着：提醒一次')
const twoHint = String(nextId)
b.guardedConnectionCall = async function (action, params) {
  if (action === 'get_msg') return { raw_message: lastSent() }
  return realCall.call(this, action, params)
}
const a6 = answers.length
await pm('[引用]1', { replyId: twoHint })
ok(answers.length === a6 && lastSent().startsWith('【卡片】引用的这条对不上开着的卡'), '引用那句提醒：不算答任何一张，告诉他')
b.guardedConnectionCall = realCall
for (const c of openCards().filter((x) => /two-/.test(x.id))) await pm('[引用]1', { replyId: c.ids[0] })
ok(openCards().every((c) => !/two-/.test(c.id)), '引用卡本身都能答')
// 负数的 message_id 也能认
b.guardedConnectionCall = async function (action, params) {
  this.calls.push({ action, params })
  if (action === 'get_msg') return { raw_message: '【卡片】大肥鱼有事想问你\n负数的问题\n1 可以 / 2 这次不行' }
  return realCall.call(this, action, params)
}
await makeCard('ask:neg', '负数的问题')
await pm('[引用]1', { replyId: '-12345' })
ok(answers.at(-1)?.id === 'ask:neg', 'message_id 是负数也能看引用的内容')
b.guardedConnectionCall = realCall

// 她问过别的之后的「1」：回归（1 答的是她前面那个问题）
await send(`qq:private:${OWNER}`, '今晚玩啥 1 杀戮尖塔 2 我的世界')
await makeCard('ask:rest-1')
a1 = answers.length
await pm('1')
ok(answers.length === a1 && lastPrompt().includes('1'), '她先问了别的再转卡，他回「1」：不会被当成答应这张卡')
await pm('[引用]2', { replyId: openCards().find((c) => c.id === 'ask:rest-1').ids[0] })

// 记不上：写盘失败之类的，卡留着，再答一次再试
await makeCard('ask:ev_11')
id = String(nextId)
answerResult = { ok: false, why: 'EPERM' }
n0 = prompts.length
sent0 = b.sent.length
await pm('[引用]1', { replyId: id })
ok(b.sent.length === sent0 + 1 && lastSent() === '【卡片】这张没记上：EPERM。', '记不上：告诉他原因')
ok(prompts.length === n0 + 1 && lastPrompt().includes('没记上：EPERM'), '记不上：也告诉她')
ok(openCards().some((c) => c.id === 'ask:ev_11'), '记不上：卡留着')
answerResult = { ok: true }
await pm('[引用]1', { replyId: id })
ok(openCards().every((c) => c.id !== 'ask:ev_11') && lastPrompt().includes('兔答了你那张卡'), '好了之后再引用一次就记上了')
// dsh-fish 没接（比如还没加载好）
await makeCard('ask:ev_12')
id = String(nextId)
const realBail = ctx.bail
ctx.bail = () => undefined
await pm('[引用]1', { replyId: id })
ok(openCards().some((c) => c.id === 'ask:ev_12') && lastSent().includes('dsh-fish 没接'), 'dsh-fish 没接：卡留着，告诉他')
ctx.bail = realBail
await pm('[引用]1', { replyId: id })
ok(openCards().every((c) => c.id !== 'ask:ev_12') && answers.at(-1)?.id === 'ask:ev_12', '接上之后再答就行')
// 出错不吞消息
ctx.bail = () => { throw new Error('炸了') }
await makeCard('ask:ev_13')
id = String(nextId)
n0 = prompts.length
await pm('[引用]1', { replyId: id })
ok(prompts.length === n0 + 1 && lastPrompt().includes('[引用]1'), '记账抛错：这句照常送她')
ctx.bail = realBail
await pm('[引用]1', { replyId: id })

// 两句同时到：只记第一句
await makeCard('ask:race')
id = String(nextId)
let release
const held = new Promise((resolve) => { release = resolve })
const a2 = answers.length
ctx.bail = async (name, arg) => { answers.push(arg); await held; return { ok: true } }
const first = pm('[引用]1', { replyId: id })
await sleep(5)
const second = pm('[引用]2', { replyId: id })
await sleep(5)
release()
await Promise.all([first, second])
ctx.bail = realBail
ok(answers.length === a2 + 1 && answers.at(-1)?.selected?.[0] === '可以', '两句同时到：只记第一句')
ok(prompts.some((p) => p.content[0].text.includes('[引用]2')), '后到的那句作为原话送她')

// 重叠的第二句：告诉他没算
await makeCard('ask:race2')
id = String(nextId)
let release2
const held2 = new Promise((resolve) => { release2 = resolve })
ctx.bail = async (name, arg) => { answers.push(arg); await held2; return { ok: true } }
const f2 = pm('[引用]1', { replyId: id })
await sleep(5)
await pm('[引用]2', { replyId: id })
ok(lastSent().startsWith('【卡片】这张卡上一句还在记，这句没算。'), '重叠的第二句：告诉他没算')
release2()
await f2
ctx.bail = realBail

// 给她的那句送不到：记上了，下次他说话时补
await makeCard('ask:unheard', '补上的问题')
id = String(nextId)
const realPrompt = sc.prompt
sc.prompt = async () => { throw new Error('会话起不来') }
await pm('[引用]1', { replyId: id })
ok(answers.at(-1)?.id === 'ask:unheard' && allCards().find((c) => c.id === 'ask:unheard')?.closed === true, '账记上了')
ok(typeof allCards().find((c) => c.id === 'ask:unheard')?.unheard === 'string', '那句没送到，记在卡上')
sc.prompt = realPrompt
await pm('在吗')
ok(prompts.some((p) => p.content[0].text.includes('兔答了你那张卡：「补上的问题」→ 可以')), '他下次说话时补上')
ok(allCards().find((c) => c.id === 'ask:unheard')?.unheard === undefined, '补完就清掉')

// 重投：和第一次一样
await makeCard('ask:replay')
id = String(nextId)
const replayId = String(++mid)
const again = (text, extra) => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: `private:${OWNER}`, text, media: [], messageId: replayId, nickname: '白兔', ...extra })
n0 = prompts.length
await again('[引用]1', { replyId: id })
const a3 = answers.length
const n1 = prompts.length
await again('[引用]1', { replyId: id })
ok(answers.length === a3 && prompts.length === n1 && n1 === n0 + 1, '引用的回答重投：吃掉，不多记、不多送')
const oldId = String(++mid)
const oldMsg = () => b.processInbound({ kind: 'private', userId: OWNER, groupId: '', chatId: `private:${OWNER}`, text: '1', media: [], messageId: oldId, nickname: '白兔' })
await oldMsg()
await makeCard('ask:replay2')
const a4 = answers.length
await oldMsg()
ok(answers.length === a4, '卡转出之前的「1」重投：不算回答')
await pm('[引用]1', { replyId: String(nextId) })

const st = statusOf()
ok(st.cards?.relayed > 0 && st.cards?.answered > 0 && st.cards?.failed > 0 && st.cards?.open === 0, `status.cards（${JSON.stringify(st.cards)}）`)

// 重启那一半：留三张，换一个进程读
writeFileSync(CARD_FILE, JSON.stringify({ cards: [
  { id: 'ask:ev_old', ids: ['444'], options: ['可以', '这次不行'], q: '八天前的', at: Date.now() - 8 * 24 * 3600_000 },
  { id: 'ask:ev_fresh', ids: ['555'], options: ['可以', '这次不行'], q: '还留着的问题', at: Date.now() - 3600_000 },
  { id: 'grant:ev_three', ids: ['666'], options: ['可以', '这次不行'], q: '三天前的申请', at: Date.now() - 3 * 24 * 3600_000 },
  { id: 'ask:ev_closed', ids: ['777'], options: ['可以', '这次不行'], q: '记上过的', at: Date.now() - 3600_000, closed: true, mid: 'mid-closed' },
] }))
const part2 = spawnSync(process.execPath, [fileURLToPath(import.meta.url), pluginPath, `${tmp}-2`], { env: { ...process.env, CARDS_PART: '2' }, encoding: 'utf8' })
process.stdout.write(part2.stdout)
if (part2.stderr) process.stdout.write(part2.stderr.split('\n').slice(0, 8).join('\n'))
if (part2.status !== 0) process.exitCode = 1
rmSync(`${tmp}-2`, { recursive: true, force: true })
writeFileSync(CARD_FILE, '{"cards": [{"id": "ask:ev_cut"')
const part3 = spawnSync(process.execPath, [fileURLToPath(import.meta.url), pluginPath, `${tmp}-3`], { env: { ...process.env, CARDS_PART: '3' }, encoding: 'utf8' })
process.stdout.write(part3.stdout)
if (part3.status !== 0) process.exitCode = 1
rmSync(`${tmp}-3`, { recursive: true, force: true })
rmSync(CARD_FILE, { force: true })
process.exit(process.exitCode ?? 0)
