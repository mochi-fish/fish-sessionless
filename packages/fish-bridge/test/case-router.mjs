// 第 55 条：私聊 / 群消息一进来马上看那一轮的标签、来处、地址。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// local-bridge 第 8 条（一个会话的一生）离线测试：假 onebot ChatBridge + 假宿主
// 用法：node case-router.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const bridgeDir = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(bridgeDir, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(bridgeDir, 'bridge.js'), [
  'export class ChatBridge {',
  '  constructor () { this.sent = []; this.dispatched = [] }',
  "  onSessionEvent (s, e) { return 'orig-event' }",
  '  prefixTurn (chatId, text) { return text.trim() }',
  '  async dispatchFollowup (chatId, text, role, nickname) { this.dispatched.push({ chatId, text }) }',
  '  steerMessage (chatId, text) { this.steered = (this.steered ?? 0) + 1; return false }',
  '  async sendToChat (chatId, text) { this.sent.push({ chatId, text }); return [1] }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), JSON.stringify({ 'private:111111111': 'onebot-private-x', 'group:987654321': 'onebot-group-987654321' }))
writeFileSync(join(FISH, '从前的日子.md'), '# 从前的日子\n\n## 2026-10-28\n\n23:50 QQ 私聊 · 白兔(111111111)：晚安\n23:51 QQ 私聊 · 我：晚安。\n')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
let intervalFn = null; const realSetInterval = globalThis.setInterval
globalThis.setInterval = (fn) => { intervalFn ??= fn; return 0 }
const prompts = []; let failPrompt = false
const emitAll = (s, e) => { for (const fn of l['session/event'] ?? []) fn(s, e) }
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); if (failPrompt) throw new Error('boom'); prompts.push(req) } }
const l = {}; const effects = []
const registered = new Map()
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const sources = []
const ctx = { tools, emit: (name, row) => { if (name === 'dsh-fish/source') sources.push(row) }, get: (n) => n === 'sessionController' ? sc : undefined, on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await new Promise((r) => setTimeout(r, 50)) // attachQQ 是异步的
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(bridgeDir, 'bridge.js')).href)
const b = new ChatBridge()
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const status = () => JSON.parse(readFileSync(join(pluginPath, '..', 'local-bridge.status.json'), 'utf8'))

ok(b.onSessionEvent({}, {}) === 'orig-event' && status().router.qq === 'attached', 'a) 替换生效、拿到实例，原 onSessionEvent 照常返回')
await b.dispatchFollowup('private:111111111', '<user_message qq="111111111" nickname="白兔">\nhi\n</user_message>', 'admin', '白兔')
ok(prompts.length === 1 && prompts[0].sessionId === 'session-main' && prompts[0].mode === 'queue' && prompts[0].content[0].text.startsWith('（QQ 私聊 · 兔 · qq:private:111111111）\n<user_message') && b.dispatched.length === 0, 'b) 私聊进主会话，标了来处和地址，没走原路')
await b.dispatchFollowup('group:987654321', '[03:40 Usagi(1)][@我] 锤你', 'member', 'Usagi')
ok(prompts[1]?.content[0].text.startsWith('（QQ 群 987654321 · qq:group:987654321）\n[03:40'), 'c) 群消息标成 QQ 群和地址')
failPrompt = true
await b.dispatchFollowup('private:111111111', 'x', 'admin', '白兔')
ok(b.dispatched.length === 1 && status().router.fellBack === 1, 'd) 投递失败退回原来的会话，消息不丢')
failPrompt = false
// 语音转写：她空闲时排队，正想着时插进这一轮；送不进去退回原路
ok(b.steerMessage('private:111111111', '（语音转写：在吗）') === true, 's) steerMessage 先答应下来')
await new Promise((r) => setTimeout(r, 20))
ok(prompts.at(-1).mode === 'queue' && prompts.at(-1).content[0].text.startsWith('（QQ 私聊 · 兔 · qq:private:111111111）\n（语音转写') && !b.steered, 't) 她空闲时转写排进主会话，没进旧会话')
emitAll({ id: 'session-main' }, { type: 'turn/start' })
b.steerMessage('private:111111111', '（语音转写：再说一句）')
await new Promise((r) => setTimeout(r, 20))
ok(prompts.at(-1).mode === 'steer', 'u) 她正想着时用 steer 插进这一轮')
await b.dispatchFollowup('group:987654321', '[03:41 Usagi(1)][@我] 在吗', 'member', 'Usagi')
ok(prompts.at(-1).mode === 'queue' && prompts.at(-1).content[0].text.startsWith('（QQ 群 987654321'), 'w) 她正忙着答兔时，群里 @ 她的不插进这一轮，排到后面（受众堤：不同受众的话不混进同一轮）')
await b.dispatchFollowup('private:111111111', '还在吗', 'admin', '白兔')
ok(prompts.at(-1).mode === 'steer', 'w2) 他的私聊也插进这一轮')
emitAll({ id: 'session-main' }, { type: 'turn/end' })
failPrompt = true
b.steerMessage('private:111111111', 'x')
await new Promise((r) => setTimeout(r, 20))
ok(b.steered === 1, 'v) 送不进去时退回原来的 steerMessage')
failPrompt = false

const mk =(id, cwd) => { const a = { session: { id, header: { cwd } } }; a.ctx = { tools: { ...tools, register: (t) => { registered.set(id + '/' + t.name, t); return () => registered.delete(id + '/' + t.name) }, restrict: () => () => {} }, on: () => {} }; return a }
const mainAgent = mk('session-main', FISH)
l['agent/created'][0]({ agent: mainAgent })
const send = registered.get('session-main/im_send')
ok(send !== undefined && registered.has('session-main/qqbot_send_file'), 'e) 主会话有 im_send 和带 chat 的发表情工具')
const exec = { agent: mainAgent }
let r = await send.execute({ chat: 'qq:group:987654321', text_ja_jp: 'テスト', text_zh_cn: '嗯' }, exec)
ok(r.ok && b.sent.at(-1).chatId === 'group:987654321' && b.sent.at(-1).text === '嗯', 'f) qq:group:… 发到群')
r = await send.execute({ chat: 'private:111111111', text_ja_jp: 'テスト', text_zh_cn: '在' }, exec)
ok(r.ok && b.sent.at(-1).chatId === 'private:111111111', 'g) 不带 qq: 前缀也按 QQ 发')
r = await send.execute({ chat: 'tg:123', text_ja_jp: 'テスト', text_zh_cn: 'x' }, exec)
ok(!r.ok && /没有接上 tg/.test(r.message), 'h) 没接的渠道说清楚')
r = await send.execute({ chat: 'qq:private:111111111', text_ja_jp: 'テスト', text_zh_cn: '  ' }, exec)
ok(!r.ok, 'i) 空话不发')

const base = () => ({ sections: [{ name: 'harness:identity', text: 'x' }, { name: 'fish:identity', text: '## 你是谁' }], contexts: [], tools: [], variables: {} })
const asm = await l['system-prompt/assemble'][0](null, { agent: mainAgent }, async () => base())
const names = asm.sections.filter((s) => s.text !== '').map((s) => s.name) // 空的那几段只用来撤掉以前的，她看不到
const life = asm.sections.find((s) => s.name === 'local-bridge:life')?.text ?? ''
const im = asm.sections.find((s) => s.name === 'local-bridge:im')?.text ?? ''
ok(names.includes('local-bridge:im') && !life.includes('23:51 QQ 私聊 · 我：晚安。') && life.includes('从前的日子.md') && !names.includes('local-bridge:group-digest') && !names.includes('harness:identity'), 'j) 主会话：有路由说明；以前的日子只指路，不再附最后一段原话（第 47 条）；没有群摘要和 DSH 身份段')
ok(im.includes('兔的私聊 qq:private:111111111') && im.includes('QQ 群 987654321 qq:group:987654321'), 'k) 列出常在的地方')
{
  const passing = ['qq-reach', 'night', 'sts', 'group-digest', 'bili-scroll-seen'].map((n) => asm.sections.find((s) => s.name === 'local-bridge:' + n))
  ok(passing.every((s) => s?.text === '' && s.replacement), 'k2) 只管一阵子的五段，不用时都推一份空的，各带一句撤掉的话')
  const mine = asm.sections.filter((s) => s.name.startsWith('local-bridge:') && s.text !== '')
  ok(mine.length > 0 && mine.every((s) => s.interpolate === false), 'k3) 桥自己的段都不让宿主换 {{…}}')
  // 换了房：旧会话里那两段讲的 im_send 已经不对了，要撤；home.json 一时读不到时先不动
  const home = join(FISHROOT, 'home.json')
  const saved = readFileSync(home, 'utf8')
  const old = async () => (await l['system-prompt/assemble'][0](null, { agent: mainAgent }, async () => base())).sections.filter((s) => ['local-bridge:im', 'local-bridge:life'].includes(s.name))
  writeFileSync(home, JSON.stringify({ sessionId: 'session-next-room' }))
  const moved = await old()
  ok(moved.length === 2 && moved.every((s) => s.text === '' && s.replacement), 'k4) 换了房：旧会话里的路由说明和「以前的日子」都撤掉')
  writeFileSync(home, '{ 写到一半')
  ok((await old()).length === 0, 'k5) home.json 读不出来：不知道主会话是谁，先不撤')
  writeFileSync(home, saved)
  ok((await old()).every((s) => s.text !== ''), 'k6) 读回来了：照旧')
}
const other = mk('onebot-private-x', FISH)
const asm2 = await l['system-prompt/assemble'][0](null, { agent: other }, async () => base())
ok(!asm2.sections.some((s) => s.name === 'local-bridge:im'), 'l) 旧的 QQ 会话不挂路由说明')

// 主动找他：手动触发 → 叫醒主会话 → 她 im_send 给他 → spoke
writeFileSync(join(pluginPath, '..', 'local-bridge.reach-now'), '')
await intervalFn()
const reachReq = prompts.at(-1)
ok(reachReq.sessionId === 'session-main' && reachReq.content[0].text === '（醒一醒）', 'm) 主动找他叫醒的是主会话')
const se = l['session/event'][0]
se({ id: 'session-main' }, { type: 'turn/start' })
const asm3 = await l['system-prompt/assemble'][0](null, { agent: mainAgent }, async () => base())
ok((asm3.sections.find((s) => s.name === 'local-bridge:qq-reach')?.text ?? '').includes('im_send 发到兔的私聊'), 'n) 这一轮的处境讲的是用 im_send')
// 第 73 条：中间多出一段（去找主人那一轮），im、life 的字和 order 都不动，DSH 就不会把它们原样重发一遍
const orderIn = (a, name) => a.sections.find((s) => s.name === name)?.order
const stay = ['local-bridge:im', 'local-bridge:life']
ok(stay.every((n) => orderIn(asm, n) === orderIn(asm3, n) && asm.sections.find((s) => s.name === n).text === asm3.sections.find((s) => s.name === n).text), 'n2) 多了一段处境，路由说明和「以前的日子」的字和位置都不变')
ok(asm3.sections.every((s) => Number.isFinite(s.order)) && new Set(asm3.sections.map((s) => s.name)).size === asm3.sections.length, 'n3) 每一段都有 order，没有重名的')
{
  // 别的插件没写 order 的段：来来去去也各用各的号
  const with_ = async (...extra) => (await l['system-prompt/assemble'][0](null, { agent: mainAgent }, async () => { const a = base(); a.sections.push(...extra.map((n) => ({ name: n, text: n }))); return a }))
  const both = await with_('other:a', 'other:b'); const alone = await with_('other:b')
  ok(orderIn(both, 'other:b') === orderIn(alone, 'other:b') && orderIn(both, 'other:a') < orderIn(both, 'other:b') && orderIn(both, 'other:a') > orderIn(both, 'local-bridge:night'), 'n4) 别的插件没写 order 的段排在最后，前面那段不在了号也不变')
  const strange = await l['system-prompt/assemble'][0](null, { agent: mk('someone-else', join(tmp, 'elsewhere')) }, async () => ({ sections: [{ name: 'x', order: 1, text: 'x' }], contexts: [], tools: [], variables: {} }))
  ok(strange.sections.length === 1, 'n5) 不是她的会话一段都不加')
}
await b.dispatchFollowup('group:987654321', '[03:42 Usagi(1)][@我] 鱼', 'member', 'Usagi')
ok(prompts.at(-1).mode === 'queue', 'x) 她自己那一轮（主动找他）不插，照旧排在后面')
se({ id: 'session-main' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '自言自语' }] } } })
await send.execute({ chat: 'qq:private:111111111', text_ja_jp: 'テスト', text_zh_cn: '在干嘛' }, exec)
se({ id: 'session-main' }, { type: 'turn/end' })
ok(status().reach.lastOutcome === 'spoke', 'o) 发给他了算开口')
writeFileSync(join(pluginPath, '..', 'local-bridge.reach-now'), '')
await intervalFn()
se({ id: 'session-main' }, { type: 'turn/start' })
se({ id: 'session-main' }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '算了，不吵他' }] } } })
se({ id: 'session-main' }, { type: 'turn/end' })
ok(status().reach.lastOutcome === 'silent', 'p) 只写字不发，算没打扰')
const rs = JSON.parse(readFileSync(join(pluginPath, '..', 'local-bridge.router.json'), 'utf8'))
ok(rs.turnsSinceMerge === 0 && rs.lastInbound['qq:private:111111111'] > 0, 'q) 合并后的轮数不再数（第 47 条，留着原来的 0），他最后来的时间照记')

// 可选 Telegram 接入晚于主会话。引用、发图和消息回执都要保留原渠道与话题。
ok(sources.length === 0, 'QQ 来信没有重复登记')
const tgSent = []
const tgAttach = l['mochi-fish/telegram'][0]
const tgDemo = {
  send: async (...args) => { tgSent.push(args); return ['42'] },
  sticker: async (...args) => { tgSent.push(args) },
  tool: { name: 'telegram', execute: async (_, scope) => ({ ok: true, trusted: scope.trusted, ownerPostId: scope.ownerPostId }) },
}
ok(!registered.has('session-main/telegram') && !send.description.includes('Telegram'), '未接入时没有 Telegram 工具或提示')
const tg = tgAttach(tgDemo)
ok(tg.ready() && !tgAttach(tgDemo) && registered.has('session-main/telegram'), '后接入的机器人只有一份')
const tgOps = registered.get('session-main/telegram')
await tg.receive('这次的来信', null, null, { id: 42, quote: '被引用的原话' })
let p = prompts.at(-1)
ok(sources.length === 1 && sources[0].owner && sources[0].rpcId === p.requestId, '配对私聊标记本人')
ok(p.requestId.endsWith('-a') && p.content[0].text.includes('telegram:owner）\n被引用的原话\n〔这次来信〕\n这次的来信'), '配对私聊的来信和引用分开')
await tg.receive('群来信', null, { chat: '-10002:9', speakerId: 'telegram:10001' }, { id: 43 })
p = prompts.at(-1)
ok(sources.length === 2 && sources[1].scene === 'group' && sources[1].guest && !sources[1].owner && sources[1].rpcId === p.requestId, '群来信的发言者单独标记')
ok(p.requestId.endsWith('-m') && p.content[0].text.includes('telegram:-10002:9）'), '群话题不带主人权限')
emitAll(mainAgent.session, { type: 'turn/start', data: { turn: 99 } })
emitAll(mainAgent.session, { type: 'user/message', data: { source: { kind: 'user', rpcId: p.requestId }, content: p.content } })
ok(!(await tgOps.execute({ method: 'getMe' }, exec)).trusted, '群来信不能提权为管理操作')
r = await send.execute({ chat: 'telegram:-10002:9', text_ja_jp: 'テスト', text_zh_cn: '回话', reply_to: '43' }, exec)
ok(r.ok && r.scene === 'group' && r.said === '回话' && tgSent.at(-1)[0] === '-10002:9' && tgSent.at(-1)[2].replyTo === '43', '同话题引用，记录自己的发言')
r = await registered.get('session-main/qqbot_send_file').execute({ chat: 'telegram:owner', file_path: 'tg-sticker-abcdeabcdeabcdea' }, exec)
ok(r.ok && tgSent.at(-1)[0] === 'owner', '表情按她选的地址发')
emitAll(mainAgent.session, { type: 'turn/end' })
await tg.receive('删我这条', null, { chat: '-10002:9', speakerId: 'telegram:10001' }, { id: 44, pairedSender: true })
const own = prompts.at(-1)
emitAll(mainAgent.session, { type: 'turn/start', data: { turn: 100 } })
emitAll(mainAgent.session, { type: 'user/message', data: { source: { kind: 'user', rpcId: own.requestId }, content: own.content } })
const scoped = await tgOps.execute({}, exec)
ok(!scoped.trusted && scoped.ownerPostId === 44, '群里本人只带入当前原信编号，不给完整权限')
emitAll(mainAgent.session, { type: 'user/message', data: { source: { kind: 'user', rpcId: p.requestId }, content: p.content } })
ok(!(await tgOps.execute({}, exec)).ownerPostId, '有别人的话混进来，清除本条删除权限')
emitAll(mainAgent.session, { type: 'turn/end' })
emitAll(mainAgent.session, { type: 'turn/start', data: { turn: 101 } })
emitAll(mainAgent.session, { type: 'user/message', data: { source: { kind: 'user', rpcId: own.requestId }, content: own.content } })
ok(!(await tgOps.execute({}, exec)).ownerPostId, '重放上轮正文和请求号没有权限')
emitAll(mainAgent.session, { type: 'turn/end' })
tg.close()
ok(!registered.has('session-main/telegram') && !(await tgOps.execute({}, exec)).ok, '断开后不再能调用旧账号')

for (const dispose of effects) if (typeof dispose === 'function') dispose()
const b2 = new ChatBridge(); await b2.dispatchFollowup('private:111111111', 'y', 'admin', '白兔')
ok(b2.dispatched.length === 1 && b2.steerMessage('private:111111111', 'z') === false, 'r) 插件停用后 onebot 两个方法都还原')
globalThis.setInterval = realSetInterval
process.exit()
