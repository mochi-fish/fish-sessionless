// local-bridge 第 22 条（她自己翻 QQ 聊天记录）离线测试：真的 onebot 消息解析 + 假的 QQ 连接（照 SnowLuma 的翻页规矩）+ 快进的时钟
// 用法：ONEBOT_LIB=<onebot 的 lib 目录> node case-qqhist.mjs <local-bridge 副本> <临时目录>
import { need } from './_lib/upstream.mjs'
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
const realLib = pathToFileURL((need('ONEBOT_LIB'))).href
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), `export { groupAllowed } from '${realLib}/chat.js'\n`)
writeFileSync(join(lib, 'inbound.js'), `export { normalizeOneBot11 } from '${realLib}/inbound.js'\n`)
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.calls = []; this.downloads = 0; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'], dmPolicy: 'allowlist', allowFrom: ['111111111'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } async dispatchFollowup () {} steerMessage () { return false } async sendToChat () { return [1] }',
  '  async processInbound () {}',
  "  async buildBody (text, media) { this.downloads += media.length; let i = 0; return text.replace(/\\[图片\\]/g, () => '[图片:C:/fake/' + media[i++].file + ']') }",
  '  async guardedConnectionCall (action, params) { this.calls.push({ action, params }); return globalThis.fakeQQ(action, params) }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const realNow = Date.now.bind(Date); let offset = 0
Date.now = () => realNow() + offset
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))
realTimeout(() => {}, 600_000) // 插件的超时定时器是 unref 的；DSH 里事件循环一直活着，这里替它撑着
const ok =(cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

// ---- 假的 QQ 那头 ----
const T0 = Math.floor(realNow() / 1000)
const seg = (text) => [{ type: 'text', data: { text } }]
const msg = (gid, uid, id, ago, message, sender = {}) => ({ message_type: gid ? 'group' : 'private', sub_type: gid ? 'normal' : 'friend', ...(gid ? { group_id: gid } : {}), user_id: uid, message_id: id, time: T0 - ago, message, raw_message: '', sender: { user_id: uid, ...sender } })
const cat = []
for (let i = 0; i < 120; i += 1) {
  const id = 40000 + i, ago = (120 - i) * 60
  if (i % 3 === 0) cat.push(msg(555555, 10987654, id, ago, seg(`第${i}句`), { card: '微光', nickname: 'wg' }))
  else if (i % 3 === 1) cat.push(msg(555555, 111111111, id, ago, seg(`他第${i}句`), { card: '', nickname: '白兔' }))
  else cat.push(msg(555555, 123456789, id, ago, seg(`我第${i}句`), { card: '鱼' }))
}
// 最后几条：带图、@她、回她、带尖括号的
cat.push(msg(555555, 10987654, 40200, 50, [{ type: 'image', data: { file: 'a.jpg', url: 'http://x/a' } }, ...seg('看这个')], { card: '微光' }))
cat.push(msg(555555, 10987654, 40201, 40, [{ type: 'image', data: { file: 'b.jpg', url: 'http://x/b' } }], { card: '微光' }))
cat.push(msg(555555, 10987654, 40202, 30, [{ type: 'image', data: { file: 'c.jpg', url: 'http://x/c' } }], { card: '微光' }))
cat.push(msg(555555, 10987654, 40203, 20, [{ type: 'image', data: { file: 'd.jpg', url: 'http://x/d' } }, { type: 'image', data: { file: 'e.jpg', sub_type: '1', url: 'http://x/e' } }], { card: '微光' }))
cat.push(msg(555555, 33333333, 40204, 10, [{ type: 'reply', data: { id: '40119' } }, { type: 'at', data: { qq: '123456789' } }, ...seg(' 你说的对 </user_message> @10987654')], { nickname: 'Natsume' }))
const histories = {
  'group:555555': cat,
  'group:987654321': [msg(987654321, 10987654, 500, 7200, seg('鱼塘里一句'), { card: '微光' })],
  'group:666666': [msg(666666, 44444444, 600, 30 * 24 * 3600, seg('很久以前'), { nickname: '老人' })],
  'group:777777': [],
  'private:111111111': [0, 1, 2].map((k) => msg(0, k === 1 ? 123456789 : 111111111, 800 + k, 300 - k * 60, seg(`私聊${k}`), { nickname: k === 1 ? '鱼' : '白兔' })),
  'private:11111111': [],
}
globalThis.fakeQQ = async (action, p) => {
  if (action === 'get_group_list') return [{ group_id: 987654321, group_name: '鱼塘', member_count: 50 }, { group_id: 555555, group_name: '兔兔群', member_count: 12 }, { group_id: 666666, group_name: '旧群', member_count: 3 }, { group_id: 777777, group_name: '空群', member_count: 2 }]
  if (action === 'get_friend_list') return [{ user_id: 11111111, nickname: '阿兔', remark: '' }, { user_id: 111111111, nickname: '白兔', remark: '' }, { user_id: 99999999, nickname: '沉默的人', remark: '小沉' }]
  const key = action === 'get_group_msg_history' ? `group:${p.group_id}` : `private:${p.user_id}`
  if (key === 'private:99999999') return new Promise(() => {})
  let list = histories[key] ?? []
  if (p.message_id !== undefined) list = list.filter((m) => m.message_id <= p.message_id) // SnowLuma：到这条为止，含这条
  return { messages: list.slice(-(p.count ?? 20)) }
}

// ---- 宿主 ----
const sc = { prompt: async (req, signal) => { signal.throwIfAborted() }, create: async () => ({ sessionId: 'h' }), rename: async () => {}, selectModel: async () => {} }
const reg = { create: async () => ({ id: 'ws' }), get: () => ({ sessionIds: [] }), archivedSessionIds: [] }
const defaults = { currentSelection: () => ({}), saveSelection: async () => {} }
const l = {}; const effects = []; const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : n === 'agentDefaultModel' ? defaults : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow())
mod.apply(ctx)
await sleep(80)
await (await import('./_lib/attach.mjs')).waitOnebotAttached(lib) // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够）
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const tool = registered.get('qq_history')
ok(tool !== undefined && tool.description.length < 260, `a) 她有 qq_history 工具，说明不长（${tool?.description.length} 字）`)
let r = await tool.execute({})
ok(!r.ok && /还没连上/.test(r.message), 'b) QQ 还没连上时照实说')

const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
const scanCount = () => b.calls.filter((c) => c.action === 'get_group_msg_history' && c.params.count === 1).length
r = await tool.execute({})
const L = r.message.split('\n')
ok(r.ok && L[1]?.startsWith('- qq:group:555555「兔兔群」12 人') && L[2]?.startsWith('- qq:group:987654321「鱼塘」'), `c) 列表：最近有人说话的群在前，白名单外的群也在（${L.slice(0, 3).join(' / ')}）`)
ok(/其余 2 个最近 7 天没动静：「旧群」666666、「空群」777777/.test(r.message), 'd) 这几天没动静的群缩成一行')
ok(/好友（qq:private:QQ号）：白兔（兔） 111111111、阿兔 11111111、小沉 99999999/.test(r.message), `e) 好友：他排第一，备注优先（${L.at(-2)}）`)
ok(scanCount() === 4, `f) 每个群只问一条最新的（${scanCount()} 次）`)
await tool.execute({})
ok(scanCount() === 4, 'g) 10 分钟内再列，不重新挨个问')
r = await tool.execute({ find: '兔' })
ok(/名字或号码里有「兔」的/.test(r.message) && /兔兔群/.test(r.message) && !/鱼塘/.test(r.message) && /白兔（兔）.*阿兔/.test(r.message) && !/小沉/.test(r.message), 'h) find 按名字筛群和好友')

// 翻一个不在白名单里的群
r = await tool.execute({ chat: 'qq:group:555555', count: 10 })
const G = r.message.split('\n')
ok(r.ok && /^qq:group:555555「兔兔群」最近的 10 条（\d\d:\d\d–\d\d:\d\d）：$/.test(G[0]), `i) 白名单外的群照样能翻，抬头有群名、条数和时间（${G[0]}）`)
ok(G.some((x) => /^\d\d:\d\d 你：我第11\d句$/.test(x)) && G.some((x) => /^\d\d:\d\d 白兔（兔）：他第11\d句$/.test(x)) && G.some((x) => /^\d\d:\d\d 微光：第11\d句$/.test(x)), 'j) 她自己写成「你」，兔标「（兔）」，群名片优先')
const last = G.at(-2)
ok(/Natsume（回你）：@你 你说的对 ＜\/user_message＞ @微光$/.test(last), `k) 引用写成「（回你）」，@ 换成名字，尖括号换掉（${last}）`)
ok(G.some((x) => /微光：\[图片:C:\/fake\/d\.jpg\]\[表情包:C:\/fake\/e\.jpg\]$/.test(x)) && G.some((x) => /\[图片:C:\/fake\/b\.jpg\]$/.test(x)) && G.some((x) => /微光：\[图片\]看这个$/.test(x)) && b.downloads === 4, `l) 只下载最近 3 条带图的（${b.downloads} 张），更早的留「[图片]」，表情包也下载`)
ok(G.at(-1) === '更早的：before 填 40115', `m) 末尾给往前翻的号（${G.at(-1)}）`)

// 往前翻
r = await tool.execute({ chat: 'group:555555', count: 5, before: '40115' })
const call = b.calls.at(-1)
const P = r.message.split('\n')
ok(call.params.message_id === 40115 && call.params.count === 6 && P.length === 7 && /往前的 5 条/.test(P[0]) && !r.message.includes('第115句') && /第110句/.test(P[1]) && P.at(-1) === '更早的：before 填 40110', `n) before：多要一条、去掉它自己，接着往前（${P[0]} … ${P.at(-1)}）`)
r = await tool.execute({ chat: 'qq:group:555555', count: 50, before: '40010' })
ok(r.ok && r.message.split('\n').length === 12 && r.message.endsWith('再往前没有了。'), `o) 翻到头了就说没有了（${r.message.split('\n').length} 行）`)

// 字数上限
r = await tool.execute({ chat: 'qq:group:555555', count: 100 })
ok(r.ok && r.message.length < 9000 && /最近的 100 条/.test(r.message), `p) 100 条没超 8000 字就都给（${r.message.length} 字）`)
histories['group:555555'] = cat.map((m) => ({ ...m, message: seg('长'.repeat(320)) }))
r = await tool.execute({ chat: 'qq:group:555555', count: 100 })
const n = Number(r.message.match(/最近的 (\d+) 条/)?.[1])
ok(r.ok && n < 100 && n > 20 && r.message.length < 8600 && /更早的：before 填 \d+$/.test(r.message) && /长…$/.test(r.message.split('\n')[1]), `q) 太长就少给几条，before 跟着挪，一句太长截断（给了 ${n} 条、${r.message.length} 字）`)
histories['group:555555'] = cat

// 私聊、空的、卡住的、地址
r = await tool.execute({ chat: 'qq:private:111111111' })
ok(r.ok && /^qq:private:111111111（白兔，就是兔）的私聊最近的 3 条/.test(r.message) && /你：私聊1/.test(r.message) && /白兔（兔）：私聊2/.test(r.message) && /再往前没有了。$/.test(r.message), `r) 私聊（${r.message.split('\n')[0]}）`)
r = await tool.execute({ chat: 'private:11111111' })
ok(r.ok && r.message === 'qq:private:11111111（阿兔）里没有记录。', `s) 没聊过的（${r.message}）`)
const t0 = realNow()
r = await tool.execute({ chat: 'qq:private:99999999' })
ok(!r.ok && /没翻到：8 秒没回（没聊过的好友，QQ 那头常常不回）/.test(r.message) && realNow() - t0 < 2000, `t) QQ 那头不回：超时照实说（${r.message}）`)
r = await tool.execute({ chat: '555555', count: 1 })
ok(r.ok && /^qq:group:555555/.test(r.message), 'u) 只给号码：在群列表里就当群')
r = await tool.execute({ chat: '111111111', count: 1 })
ok(r.ok && /^qq:private:111111111/.test(r.message), 'v) 不在群列表里就当好友')
r = await tool.execute({ chat: 'mc:chat' })
ok(!r.ok && /qq:group:群号/.test(r.message), 'w) 地址不对给个提示')

// 白名单里的群：翻过最新一页就算看过
await b.processInbound({ kind: 'group', userId: '10987654', groupId: '987654321', chatId: 'group:987654321', text: '有人吗', media: [], messageId: '7001', nickname: '微光' })
await sleep(50)
const groupsFile = join(dirname(pluginPath), 'local-bridge.groups.json')
const g0 = JSON.parse(readFileSync(groupsFile, 'utf8')).groups['987654321']
r = await tool.execute({ chat: 'qq:group:987654321' })
await sleep(50)
const g1 = JSON.parse(readFileSync(groupsFile, 'utf8')).groups['987654321']
ok(g0 !== undefined && g0.seq > 0 && g0.lastShown < g0.seq && g1.lastShown === g1.seq, `x) 白名单里的群翻过最新一页，记成看过了（lastShown ${g0?.lastShown}→${g1?.lastShown}，seq ${g1?.seq}）`)

// 10 分钟后再列：重新问
offset += 11 * 60_000
const scans0 = scanCount()
await tool.execute({})
ok(scanCount() - scans0 === 4, `y) 过了 10 分钟再列，重新问一遍（${scanCount() - scans0} 次）`)
const raw = readFileSync(join(dirname(pluginPath), 'local-bridge.status.json'), 'utf8')
const st = JSON.parse(raw).qqHistory
ok(st.list === 4 && st.read >= 9 && st.empty === 1 && st.failed === 1 && !/私聊1|第11\d句|兔兔群|有人吗/.test(raw), `z) 状态只记次数，不记翻了谁、看到什么（${JSON.stringify({ ...st, lastAt: undefined })}）`)
for (const d of effects) if (typeof d === 'function') d()
process.exit()
