// 第 55 条：兔私聊一条马上看 seen 记了没有（第 20 条按那一轮记）。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { need } from './_lib/upstream.mjs'
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// 他来过（第 20 条）：他的话送到她那里才记 seen:，她自己写话不算（dsh-fish 的唤醒时间窗一直开着）
// 用法：FISH_DIR=<dsh-fish 包目录> node case-seen.mjs <local-bridge 副本> <临时目录>
// 用的是 FISH_DIR 那份真 dsh-fish（复制到临时目录里），事件流是临时的
import { mkdirSync, writeFileSync, readFileSync, rmSync, cpSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.replier.json', 'local-bridge.night.json', 'local-bridge.reach.json', 'local-bridge.after.json', 'local-bridge.sts.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['987654321'] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {}',
  '  async sendToChat () { return [1] }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n'))
const realFish = need('FISH_DIR') // FISH_DIR：拿还没装的新版来试
const fishPkg = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-fish')
cpSync(join(realFish, 'lib'), join(fishPkg, 'lib'), { recursive: true })
cpSync(join(realFish, 'package.json'), join(fishPkg, 'package.json'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const realNow = Date.now
let fake = Date.parse('2026-11-01T01:00:00Z')
Date.now = () => fake
globalThis.setInterval = () => 0

const FL = (f) => pathToFileURL(join(fishPkg, 'lib', f)).href
const wakewin = await import(FL('wakewin.js'))
const store = await import(FL('store.js'))
const absence = await import(FL('absence.js'))
// 事件流里先有一条（她装好那天），跟真机一样不是空的
await store.appendEvent({ type: 'meta', text: 'test-seed' }, { day: 1, stage: 1, source: 'system' })
const seens = async () => (await store.readEvents()).events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))

const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req) } }
const l = {}
const cleanups = []
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => { const c = fn(); if (typeof c === 'function') cleanups.push(c) }, logger: { warn: (m) => console.log('  WARN', m) } }
ok(wakewin.inWake() === false, 'a0) 装上之前 dsh-fish 不在唤醒里')
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow())
mod.apply(ctx)
await sleep(150)
await (await import('./_lib/attach.mjs')).waitOnebotAttached(lib) // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够）
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).seen
ok(status().hold === 'on', 'a) 接上了 dsh-fish：status.seen.hold 是 on')
ok(wakewin.inWake() === true, 'b) 和 dsh-fish 是同一份 wakewin：她写话时 capture.js 看到的是「在唤醒里」，不会记成他来过')

const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
// seen: 是异步追加。等真实写入完成，不能拿已经冻结的 Date.now 算超时。
const settle = async (count = 0) => {
  const end = realNow() + 3000
  do { await sleep(80) } while (count && status().marked < count && realNow() < end)
}

fake += 60_000
await b.dispatchFollowup('group:987654321', '[@我] 锤你', 'member', 'Usagi')
await settle()
ok((await seens()).length === 0, 'c) 群友 @ 她：不算他来过')

fake += 60_000
await b.dispatchFollowup('private:111111111', 'hi', 'admin', '白兔')
await settle(1)
let s = await seens()
ok(s.length === 1 && s[0].source === 'system', 'd) 他私聊她：记一条 seen:（system 写的）')
ok(Date.parse(String(s[0].text).slice(5)) === fake, 'e) seen: 的时刻就是消息送到的那一刻')
ok(status().marked === 1 && status().lastWhy === 'qq:private:111111111', 'f) status.seen 记了次数和地址')
ok(absence.lastSeenAt((await store.readEvents()).events) === fake, 'g) dsh-fish 的 lastSeenAt 读得到这一条')

fake += 5 * 60_000
await b.dispatchFollowup('private:111111111', '再说一句', 'admin', '白兔')
await settle()
ok((await seens()).length === 1, 'h) 30 分钟内再说话：不重复记')

fake += 31 * 60_000
await b.dispatchFollowup('group:987654321', '<user_message qq="111111111" nickname="白兔">\n[@我] 在吗\n</user_message>', 'admin', '白兔')
await settle(2)
ok((await seens()).length === 2, 'i) 隔了 30 分钟，他在群里 @ 她：再记一条')

const ev = (data) => { for (const fn of l['session/event']) fn({ id: 'session-main' }, { type: 'user/message', data }) }
fake += 31 * 60_000
ev({ content: [{ type: 'text', text: '（醒一醒）' }], source: { kind: 'user', rpcId: 'wake-2026-11-01-1' } })
ev({ content: [{ type: 'text', text: '## 这次' }], source: { kind: 'user', rpcId: 'say-2026-11-01-1' } })
await settle()
ok((await seens()).length === 2, 'j) 叫醒、设置页这类插件送进来的消息（不带 clientTimeZone）：这里不记')
ev({ content: [{ type: 'text', text: '我点了' }], source: { kind: 'user', rpcId: 'ab12cd34-0000-4000-8000-000000000000', clientTimeZone: 'Asia/Tokyo' } })
await settle(3)
ok((await seens()).length === 3 && status().lastWhy === 'desk', 'k) 他在桌面上直接打字：记一条')

// claude:desk、尖塔、我的世界都要各自的定时器或服务，这里看源码里送进来时 him 怎么定
const { renderFish1 } = await import(new URL('./_lib/render.mjs', import.meta.url).href) // 第 54 条的写法先算成值（_lib/render.mjs）
const src = renderFish1(readFileSync(pluginPath, 'utf8'))
ok(/route\(\{ channel: 'claude', chat: 'desk', label: CLAUDE_LABEL, text, role: 'member' \}\)/.test(src), 'l) Claude 的话按 member 送，不算他来过')
ok(/route\(\{ channel: 'sts'/.test(src) && !/channel: 'sts'[^\n]*him: true/.test(src), 'm) 尖塔送进来的局面不算他来过')
ok(/mcRoute\('chat', 'MC 公屏'[^\n]*startsWith\('<兔（'\)/.test(src) && /mcRoute\(w\.from[^\n]*w\.from === mcConfig\(\)\.owner/.test(src), 'n) 我的世界：只有他说的那几句算')

// 关掉：唤醒时间窗还回去，dsh-fish 自己的计数不受影响
for (const c of cleanups) c()
await sleep(50)
ok(wakewin.inWake() === false, 'o) 停用时把唤醒时间窗还回去')
wakewin.enterWake(); wakewin.enterWake(); wakewin.leaveWake()
ok(wakewin.inWake() === true, 'p) dsh-fish 自己的唤醒照常计数')
wakewin.leaveWake()
fake += 31 * 60_000
await b.dispatchFollowup('private:111111111', '停用之后', 'admin', '白兔')
await settle()
ok((await seens()).length === 3, 'q) 停用之后不再记')
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json']) rmSync(join(PDIR, f), { force: true })
process.exit()
