// 第 55 条：群开关各档下 @ 她马上送到；也跑 name-on 那一遍。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// local-bridge 第 23 条：她自己管每个群送不送。假 onebot + 假宿主 + 快进的时钟
// 用法：node case-switch.mjs <local-bridge 副本> <临时目录> [name-on]
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
// 第三个参数 name-on：桥旁边放 local-bridge.group-name.json {"on": true, "peek": true}，「有人提到她（没 @）就叫她」和「热闹时瞄一眼」都开着；两样缺省关
const NAME_ON = process.argv[4] === 'name-on'
const NAME_FILE = join(dirname(pluginPath), 'local-bridge.group-name.json')
rmSync(NAME_FILE, { force: true })
if (NAME_ON) writeFileSync(NAME_FILE, JSON.stringify({ on: true, peek: true }))
process.on('exit', () => { try { rmSync(NAME_FILE, { force: true }) } catch { /* 无所谓 */ } })
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
const SWITCH = join(PDIR, 'local-bridge.group-switch.json')
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.group-switch.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
const GID = '987654321'
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupPolicy === 'allowlist' ? p.groupAllowFrom.includes(gid) : true }\n")
writeFileSync(join(lib, 'inbound.js'), [
  'export function normalizeOneBot11 (e) {',
  "  if (e.message_type !== 'group') return null",
  "  return { kind: 'group', userId: String(e.user_id), groupId: String(e.group_id), chatId: 'group:' + e.group_id, text: e.raw_message, media: [], messageId: String(e.message_id), nickname: e.sender?.card }",
  '}',
].join('\n'))
writeFileSync(join(lib, 'connection.js'), [
  'export class OneBotConnection {',
  '  constructor () { this.seen = [] }',
  "  onFrame (data) { const f = JSON.parse(String(data)); if (f.post_type === 'notice') return 'ignored'; this.seen.push(f); return 'handled' }",
  '}',
].join('\n'))
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  `  constructor () { this.sent = []; this.dispatched = []; this.steered = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['${GID}'] }, connection: { selfId: '123456789' } } }`,
  "  onSessionEvent () { return 'orig-event' }",
  '  prefixTurn (chatId, text) { return text.trim() }',
  '  async processInbound (m) {',
  "    if (m.kind === 'group' && !m.text.includes('@123456789')) return",
  "    await this.dispatchFollowup(m.chatId, `[${m.nickname}(${m.userId})][@我] <user_message>${m.text}</user_message>`, 'member', m.nickname)",
  '  }',
  '  async dispatchFollowup (chatId, text) { this.dispatched.push({ chatId, text }) }',
  '  steerMessage (chatId, text) { this.steered.push({ chatId, text }); return false }',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  "  async guardedConnectionCall () { return { messages: [] } }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), JSON.stringify({ 'private:111111111': 'onebot-private-x', [`group:${GID}`]: `onebot-group-${GID}` }))
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const realNow = Date.now.bind(Date); let offset = 0
Date.now = () => realNow() + offset
const realTimeout = globalThis.setTimeout
globalThis.setTimeout = (fn, ms = 0, ...a) => realTimeout(fn, ms >= 1000 ? Math.max(1, ms / 200) : ms, ...a)
globalThis.setInterval = () => 0
let rnd = 0.99; Math.random = () => rnd
const sleep = (ms) => new Promise((r) => realTimeout(r, ms))

const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req.content[0].text) } }
const boot = async (tag) => {
  const l = {}; const effects = []; const registered = new Map()
  const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
  const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
  const hooked = async () => (await import(pathToFileURL(join(lib, 'bridge.js')).href)).ChatBridge.prototype.dispatchFollowup
  const before = await hooked()
  const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow() + tag)
  mod.apply(ctx)
  await sleep(80)
  // 第二次起，原型上已经是上一份桥换的方法，下面那个等法马上就返回。要等到这一份也换上，不然接下来的话还是上一份在记
  for (const end = realNow() + 5000; await hooked() === before && realNow() < end;) await sleep(10)
  await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
  const a = { session: { id: 'session-main', header: { cwd: FISH } } }
  a.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t) }, on: () => {} }
  l['agent/created'][0]({ agent: a })
  return { l, registered, effects }
}
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))

const { registered } = await boot('a')
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const { OneBotConnection } = await import(pathToFileURL(join(lib, 'connection.js')).href)
const b = new ChatBridge()
const conn = new OneBotConnection()
b.onSessionEvent()
let mid = 3000
const say = (uid, nick, text) => b.processInbound({ kind: 'group', userId: String(uid), groupId: GID, chatId: `group:${GID}`, text, media: [], messageId: String(++mid), nickname: nick })
const poke = (from, target) => conn.onFrame(JSON.stringify({ post_type: 'notice', notice_type: 'notify', sub_type: 'poke', self_id: 123456789, user_id: Number(from), target_id: Number(target), group_id: Number(GID) }))
const sw = registered.get('qq_group_switch')
const send = registered.get('im_send')
const agent = { session: { id: 'session-main' } }

ok(sw !== undefined && sw.description.includes('@ 也不送') && !sw.description.includes('你可以'), 'a) 她的主会话有 qq_group_switch，说明只讲事实')
let r = await sw.execute({})
ok(r.ok && r.message.includes('都是 all'), 'b) 不填 chat：没设过就都是 all')
r = await sw.execute({ chat: `qq:group:${GID}` })
ok(r.ok && r.message.startsWith(`qq:group:${GID}：all`), 'c) 只填 chat：看这个群现在的设置')
r = await sw.execute({ chat: `qq:group:${GID}`, mode: 'mute' })
ok(!r.ok && r.message.includes('all、at 或 off'), 'd) mode 填错了说清楚')
r = await sw.execute({ chat: 'qq:private:111111111', mode: 'off' })
ok(!r.ok && r.message.includes('qq:group'), 'e) 私聊不归它管')
r = await sw.execute({ chat: 'qq:group:999', mode: 'off' })
ok(!r.ok && r.message.includes('不在送来的名单里') && !existsSync(SWITCH), 'f) 不在白名单的群：说明本来就不送，不记')
r = await sw.execute({ mode: 'off' })
ok(!r.ok && r.message.includes('qq:group'), 'f2) 只填 mode 不填 chat：说清楚要填，不当成查询')
r = await sw.execute({ chat: 'qq:group:999', mode: 'all' })
ok(!r.ok && r.message.includes('不在送来的名单里'), 'f4) 名单外又没有条目：拨 all 也说不在名单里，不答照旧')
r = await sw.execute({ chat: 'qq:group:999' })
ok(r.ok && r.message.includes('不在送来的名单里'), 'f3) 查不在名单里的群：说不在名单里，不说 all')

// all：和原来一样，提到她就送
await say(333, '鱼丸', '大肥鱼今天怎么不说话')
await sleep(150)
if (NAME_ON) ok(prompts.length === 1 && prompts[0].includes('有人提到你') && !prompts[0].includes('常这么说'), 'g) all：提到她照旧送来；不再附「这个群里大家常这么说」')
else ok(prompts.length === 0, 'g) all：默认关着，提到她（没 @）不送')

// at：没叫她的不送，叫她的送
offset += 30 * 60_000
r = await sw.execute({ chat: `qq:group:${GID}`, mode: 'at' })
ok(r.ok && r.message.includes('at') && JSON.parse(readFileSync(SWITCH, 'utf8')).modes[GID] === 'at' && status().groups.modes[GID] === 'at', 'h) 拨到 at：存下来了，状态里只有群号和模式')
let n = prompts.length
const recorded0 = status().groups.recorded
await say(333, '鱼丸', '大肥鱼？')
rnd = 0
for (let i = 0; i < 10; i++) await say(i % 2 ? 222 : 333, i % 2 ? 'Natsume' : '鱼丸', `热闹${i}`)
await sleep(250)
ok(prompts.length === n, 'i) at：提到她、群里热闹都不送')
await sleep(10)
await say(222, 'Natsume', '@123456789 你说呢')
await sleep(30)
ok(prompts.length === n + 1 && prompts.at(-1).includes('你说呢') && prompts.at(-1).includes('热闹3'), 'j) at：@ 她照常送，前面附上没看到的几句')
n = prompts.length
poke(222, 123456789)
await sleep(120)
ok(prompts.length === n + 1 && prompts.at(-1).includes('有人戳了你一下'), 'k) at：戳她也算叫到她')
rnd = 0.99

// at 下她自己说话之后，接着聊的也不送
await send.execute({ chat: `qq:group:${GID}`, text_ja_jp: 'テスト', text_zh_cn: '我来了' }, { agent })
n = prompts.length
await say(333, '鱼丸', '欢迎')
await sleep(250)
ok(b.sent.at(-1)?.text === '我来了' && prompts.length === n, 'l) at：im_send 照发；她说完之后接着聊的不送')

// 排上了还没送的，拨开关时取消
await sw.execute({ chat: `qq:group:${GID}`, mode: 'all' })
offset += 30 * 60_000
n = prompts.length
await say(333, '鱼丸', '大肥鱼快看')
await sw.execute({ chat: `qq:group:${GID}`, mode: 'off' })
await sleep(150)
ok(prompts.length === n, 'm) 已经排上的那一次，拨到 off 就不送了')

// off：都不送，也不退回旧路
n = prompts.length
const dispatched0 = b.dispatched.length
const swallowed0 = status().groups.swallowed
await say(222, 'Natsume', '@123456789 在吗')
await sleep(30)
ok(prompts.length === n && b.dispatched.length === dispatched0 && status().groups.swallowed === swallowed0 + 1, 'n) off：@ 她也不送，不退回 onebot 的旧会话')
await say(111111111, 'Usagi', '@123456789 我也叫你')
await sleep(30)
ok(prompts.length === n && b.dispatched.length === dispatched0, 'o) off：兔在群里 @ 也不送（她设的是这个群）')
poke(222, 123456789)
await sleep(120)
ok(prompts.length === n, 'p) off：戳她不送')
ok(b.steerMessage(`group:${GID}`, '语音转写') === true, 'q0) off：语音转写那条路答应了')
await sleep(30)
ok(prompts.length === n && b.steered.length === 0, 'q) off：语音转写不送，也不退回旧路')
ok(status().groups.recorded > recorded0, 'r) 群里的话照样记着')
await send.execute({ chat: `qq:group:${GID}`, text_ja_jp: 'テスト', text_zh_cn: '路过' }, { agent })
ok(b.sent.at(-1)?.text === '路过', 's) off：im_send 照发')
// 私聊不受影响
b.steerMessage('private:111111111', '私聊语音')
await sleep(30)
ok(prompts.length === n + 1 && prompts.at(-1).includes('私聊语音'), 't) 私聊不受开关影响')
n = prompts.length

// 重启之后还在；乱写的条目不认
writeFileSync(SWITCH, JSON.stringify({ modes: { [GID]: 'off', 999: 'at', abc: 'off', 123: 'loud' } }))
const again = await boot('b')
ok(JSON.stringify(status().groups.modes) === JSON.stringify({ 999: 'at', [GID]: 'off' }), 'u) 重启后设置还在，乱写的条目不认')
r = await again.registered.get('qq_group_switch').execute({ chat: 'qq:group:888', mode: 'off' })
ok(!r.ok && r.message.includes('还没连上') && !JSON.parse(readFileSync(SWITCH, 'utf8')).modes[888], 'u2) 还没连上 QQ 时不设 at/off，也不写进去')
b.onSessionEvent()
await say(222, 'Natsume', '@123456789 重启后还叫不到吧')
await sleep(30)
ok(prompts.length === n, 'v) 重启后 off 照样生效')

// 拨回 all：下一次叫她带上没看到的几句，有上限
r = await again.registered.get('qq_group_switch').execute({ chat: 'qq:group:999', mode: 'all' })
ok(r.ok && JSON.parse(readFileSync(SWITCH, 'utf8')).modes[999] === undefined, 'v2) 已经不在名单里的群，拨回 all 能清掉')
r = await again.registered.get('qq_group_switch').execute({ chat: `qq:group:${GID}`, mode: 'all' })
ok(r.ok && JSON.parse(readFileSync(SWITCH, 'utf8')).modes[GID] === undefined, 'w) 拨回 all：记录里没有这个群了')
await say(222, 'Natsume', '@123456789 回来了？')
await sleep(30)
ok(prompts.length === n + 1 && prompts.at(-1).includes('重启后还叫不到吧') && prompts.at(-1).includes('回来了？'), 'x) 拨回 all：@ 又送了，带上没看到的')
r = await again.registered.get('qq_group_switch').execute({})
ok(r.message.includes('都是 all'), 'y) 列表回到都是 all')
const st = readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')
ok(!st.includes('重启后还叫不到吧') && !st.includes('在吗'), 'z) 状态文件里没有群里的原话')
r = await send.execute({ chat: 'qq:group:' + GID, text_ja_jp: 'テスト', text_zh_cn: '第一句话说完了。第二句话也说完了。第三句话还有一点。第四句话差不多了。第五句话真的说完了。第六句话是最后一句了。' }, { agent })
ok(!r.message.includes('分成') || !b.sent.slice(-1).some((x) => x.text === ''), 'z2) 一段里句子太多：不多拆出一条空的')
for (const f of ['local-bridge.group-switch.json']) rmSync(join(PDIR, f), { force: true })
process.exit()
