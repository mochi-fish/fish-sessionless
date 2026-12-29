// 聊完那一下（第 19 条）：她真聊过的一段静下来了，给她一轮自己的；处境写在那条消息里，不派活
// 用法：node case-after.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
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
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

// 假的 STS2-Agent：只要局面和事件流
let screen = 'MAIN_MENU' // 座位在主菜单等着，还没开局
const gameState = () => ({ session: { mode: 'multiplayer', phase: screen === 'MAIN_MENU' ? 'menu' : 'run' }, screen, available_actions: screen === 'COMBAT' ? ['play_card', 'end_turn'] : screen === 'GAME_OVER' ? ['return_to_main_menu'] : [] })
const streams = []
const server = createServer(async (req, res) => {
  if (req.url === '/events/stream') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(': hi\n\n'); streams.push(res); return }
  let body = ''; for await (const c of req) body += c
  const m = JSON.parse(body)
  if (m.method === 'initialize') { res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' }); return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} })) }
  if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end() }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(gameState()) }] } }))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
writeFileSync(join(PDIR, 'local-bridge.sts.json'), JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` }))

const day0 = new Date(); day0.setHours(0, 0, 0, 0)
const at = (clock, plusDays = 0) => { const [h, m] = clock.split(':').map(Number); const d = new Date(day0); d.setDate(d.getDate() + plusDays); d.setHours(h, m, 0, 0); return d.getTime() }
const realNow = Date.now
let fake = at('09:00')
Date.now = () => fake
const ticks = []
globalThis.setInterval = (fn, ms) => { if (ms === 60_000) ticks.push(fn); return 0 }
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req) } }
const l = {}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => { fn() }, logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow())
mod.apply(ctx)
await sleep(60)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
let mid = 0
const hear = (clock, nick, text, plusDays = 0) => { fake = at(clock, plusDays); return b.processInbound({ kind: 'group', userId: String(20000 + nick.length), groupId: '987654321', chatId: 'group:987654321', text, media: [], messageId: String(++mid), nickname: nick }) }
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const reg = new Map()
l['agent/created'][0]({ agent: { ...main, ctx: { tools: { ...tools, register: (t) => reg.set(t.name, t) }, on: () => {} } } })
const imSend = reg.get('im_send'); const sts = reg.get('sts')
const tick = async (clock, plusDays = 0) => { fake = at(clock, plusDays); for (const fn of ticks) await fn(); await sleep(30) }
const ev = (type, data = {}) => { for (const fn of l['session/event']) fn({ id: 'session-main' }, { type, data }) }
const turn = (clock, plusDays = 0, content = []) => { fake = at(clock, plusDays); ev('turn/start'); if (content.length > 0) ev('assistant/message', { message: { content } }); ev('turn/end', { reason: { kind: 'completed' } }) }
const say = async (clock, chat, plusDays = 0) => { fake = at(clock, plusDays); ev('turn/start'); const r = await imSend.execute({ chat, text_ja_jp: 'テスト', text_zh_cn: `嗯嗯 ${clock}` }, { agent: main }); ev('turn/end', { reason: { kind: 'completed' } }); return r }
const assemble = async () => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))).sections
const afters = () => prompts.filter((p) => p.requestId.startsWith('sys-after-'))
const status = () => JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).after
const afterState = () => { try { return JSON.parse(readFileSync(join(PDIR, 'local-bridge.after.json'), 'utf8')) } catch { return {} } }

// 白天「主动找他」会随机叫她一次：这里先把它今天的次数占满，免得搅进来（h 用手动那一下）
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const noReach = (plusDays, lastAt = null) => writeFileSync(join(PDIR, 'local-bridge.reach.json'), JSON.stringify({ day: ymd(at('12:00', plusDays)), fired: 99, nextAt: at('23:59', plusDays), lastAt }))
noReach(0)
ok(imSend !== undefined && sts !== undefined, '0) 她有 im_send 和 sts')

// 群里只接了一句：不算她聊过
await say('09:00', 'qq:group:987654321')
await tick('09:20')
ok(afters().length === 0, 'a) 只说了一句就走了：不叫')

// 和他私聊了一阵
const r1 = await say('10:00', 'qq:private:111111111')
await say('10:03', 'qq:private:111111111')
ok(r1.ok, 'b0) 话发出去了')
await tick('10:10')
ok(afters().length === 0, 'b) 才静了 7 分钟：不叫')
await tick('10:14')
const p = afters().at(-1)
const t = p?.content[0].text ?? ''
ok(afters().length === 1 && p.sessionId === 'session-main' && t.startsWith('（醒一醒）\n'), 'c) 静够 10 分钟、她也闲着：往她自己的会话里叫一声')
ok(t.includes('现在是 10:14') && t.includes('在「兔的私聊」说了 2 句（10:00–10:03）') && t.includes('是你自己的') && t.includes('什么都不做也可以'), 'c2) 消息里就是处境：几点、刚才在哪儿说了几句、这一轮是她的')
ok(!t.includes('接着说的是'), 'c2b) 私聊那一段不附群里的话')
{
  const qw = reg.get('qzone_write')
  ev('turn/start')
  ev('user/message', { source: { kind: 'user', rpcId: p.requestId } })
  const r0 = await qw.execute(Object.freeze({ what: 'post', text: '随便', visible: 'nobody' }), { agent: main })
  ok(r0.message.includes('visible'), 'c2c) 没带群友的话：门卫放行（走到了参数检查）')
  ev('turn/start')
}
ok(!/日记|想一想|复盘|记一笔|growth|回想/.test(t), 'c3) 不派活：没有日记、growth_commit、回想这类字眼')
ok(!(await assemble()).some((s) => /night|reach|after/.test(s.name) && s.text !== ''), 'c4) 不往系统提示里挂段落（免得历史里多一份系统提示）')
turn('10:15', 0, [{ type: 'tool-call', name: 'her_recall' }, { type: 'tool-call', name: 'growth_commit' }, { type: 'text', text: '……' }])
const st = status()
ok(st.lastOutcome === 'did' && st.lastTools.join(',') === 'her_recall,growth_commit' && st.fired === 1 && !JSON.stringify(st).includes('……'), 'd) 回合结束：只记她动了哪些工具和次数，不记写了什么')
await tick('10:40')
ok(afters().length === 1, 'd2) 那一段给过了：不再叫')

// 群里又聊了一阵：离上一次不到一小时，先等着
await say('10:30', 'qq:group:987654321')
await hear('10:30', '小明', '哈哈哈')
await hear('10:30', '图', '[图片:a.jpg]')
await say('10:31', 'qq:group:987654321')
await hear('10:32', '小红', '好像AI')
await hear('10:32', '小刚刚', '这段话也太长了吧'.repeat(8))
await hear('10:33', '小李李李', '第三句不算')
await hear('10:40', '小王', '隔太久了不算')
await tick('10:50')
ok(afters().length === 1, 'e) 离上一次自己的一轮不到一小时：先不叫')
await tick('11:16')
const gt = afters().at(-1)?.content[0].text ?? ''
ok(afters().length === 2 && gt.includes('在「QQ 群 987654321」说了 2 句（10:30–10:31）'), 'e2) 隔够一小时：叫，说的是群里那一段')
ok(gt.includes('「QQ 群 987654321」里你说完之后，接着说的是：\n小明：哈哈哈\n小红：好像AI\n小刚刚：这段话也太长了吧') && gt.includes('…'), 'e4) 附上她说完之后群里接着说的原话，太长的截断')
ok(!gt.includes('第三句不算') && !gt.includes('隔太久') && !gt.includes('a.jpg') && !/AI味|别|应该|注意/.test(gt.split('接着说的是')[1].split('这一轮')[0].replace(/好像AI/, '')), 'e5) 每句她的话后面只取头两句、3 分钟以内、不要只有图的；不加评语')
ok(gt.indexOf('接着说的是') < gt.indexOf('这一轮是你自己的'), 'e6) 最后一句还是「这一轮是你自己的」')
{
  // 第 30 条：这段里有群友的原话，门卫要算群友的（helper 走同一个门）
  const qw = reg.get('qzone_write')
  const rpc = afters().at(-1).requestId
  ev('turn/start')
  ev('user/message', { source: { kind: 'user', rpcId: rpc } })
  const refused = await qw.execute(Object.freeze({ what: 'post', text: '小明请客', visible: 'all' }), { agent: main })
  ok(refused.ok === false && refused.message.includes('不是兔或你自己'), 'e7) 带了群友原话的一轮不能发说说')
  ev('turn/start')
}
turn('11:17')
ok(status().lastOutcome === 'quiet', 'e3) 醒了什么也没做：记成 quiet')

// 她正在一轮里
await say('12:20', 'qq:private:111111111'); await say('12:21', 'qq:private:111111111')
fake = at('12:40'); ev('turn/start')
await tick('12:40')
ok(afters().length === 2, 'f) 她正忙着：不叫')
ev('turn/end', { reason: { kind: 'completed' } })
await tick('12:45')
ok(afters().length === 2, 'f2) 她刚结束一轮不到 10 分钟：不叫')
await tick('12:51')
ok(afters().length === 3, 'f3) 静够了：叫')
turn('12:52')

// 尖塔：打着的时候不叫，打完（收场那一屏）静下来才叫
await tick('13:00')
await sleep(200)
ok(streams.length === 1, 'g0) 连上了假的游戏')
screen = 'COMBAT'
fake = at('14:00'); await sts.execute({ action: 'look' })
fake = at('14:05'); await sts.execute({ action: 'play_card', card_index: 0 })
await tick('14:30')
ok(afters().length === 3, 'g) 一局还在打（静了 25 分钟也一样）：不叫')
screen = 'GAME_OVER'
fake = at('14:40'); await sts.execute({ action: 'look' })
turn('14:41')
await tick('14:50')
ok(afters().length === 3, 'g2) 打完才 10 分钟不到：不叫')
await tick('14:52')
const sp = afters().at(-1)?.content[0].text ?? ''
ok(afters().length === 4 && sp.includes('和兔打了一局杀戮尖塔（14:00–14:40）') && !sp.includes('说了'), 'g3) 打完、收场那一屏静够了：叫，说的是刚才那一局')
turn('14:53')

// 收场那一屏座位还开着：不再挡住主动找他、夜里那一轮
writeFileSync(join(PDIR, 'local-bridge.reach-now'), '')
await tick('15:00')
ok(prompts.some((q) => q.requestId.startsWith('sys-reach-')), 'h) 一局打完、座位还开着：主动找他不再被「在打杀戮尖塔」挡住')
rmSync(join(PDIR, 'local-bridge.reach-now'), { force: true })
turn('15:01')

// 夜里那一轮还没来：让给它；聊完那一下之后一小时内夜里那一轮也等一等
await say('22:40', 'qq:private:111111111'); await say('22:41', 'qq:private:111111111')
await tick('23:00')
ok(afters().length === 5, 'i) 23:00 聊完那一下照常')
turn('23:01')
await say('23:31', 'qq:group:987654321'); await say('23:32', 'qq:group:987654321')
await tick('23:55')
const nights = () => prompts.filter((q) => q.requestId.startsWith('sys-night-'))
ok(afters().length === 5 && nights().length === 0, 'i2) 23:55 在夜里那段、夜里那一轮还没来：不叫聊完那一下；夜里那一轮也等聊完那一下过一小时')
await tick('00:05', 1)
ok(nights().length === 1 && afters().length === 5, 'i3) 00:05 夜里那一轮来了')
turn('00:06', 1)

// 一天最多 6 次：到了就不叫，那几段也不留
noReach(1, JSON.parse(readFileSync(join(PDIR, 'local-bridge.reach.json'), 'utf8')).lastAt)
writeFileSync(join(PDIR, 'local-bridge.after.json'), JSON.stringify({ ...afterState(), fired: 6, lastAt: at('01:00', 1) }))
await say('10:00', 'qq:private:111111111', 1); await say('10:01', 'qq:private:111111111', 1)
// 新的一天从 03:00 算：上面写进去的是前一天的，先换成今天的
writeFileSync(join(PDIR, 'local-bridge.after.json'), JSON.stringify({ day: (() => { const d = new Date(at('12:00', 1)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })(), fired: 6, lastAt: at('05:00', 1) }))
await tick('10:20', 1)
ok(afters().length === 5 && afterState().lastSkip.includes('6 次') && status().talks === 0, 'j) 今天已经 6 次：不叫，那一段也不留')

// 聊完 3 小时还没轮上就不提了
writeFileSync(join(PDIR, 'local-bridge.after.json'), JSON.stringify({ ...afterState(), fired: 0, lastAt: at('09:30', 1) }))
await say('09:31', 'qq:private:111111111', 1)
await say('09:32', 'qq:private:111111111', 1)
await tick('13:00', 1)
ok(afters().length === 5, 'k) 聊完已经三个多小时：不提了')
// 群开关 at：聊完那一轮不附别人接的话，她自己说了几句还在
writeFileSync(join(PDIR, 'local-bridge.after.json'), JSON.stringify({ ...afterState(), fired: 0, lastAt: at('10:00', 1) }))
const swTool = reg.get('qq_group_switch')
const atSet = await swTool.execute({ chat: 'qq:group:987654321', mode: 'at' })
const aftersBefore = afters().length
await say('14:00', 'qq:group:987654321', 1)
await hear('14:00', '小明', '没叫她的话A', 1)
await say('14:01', 'qq:group:987654321', 1)
await hear('14:01', '小红', '没叫她的话B', 1)
await tick('14:15', 1)
const atText = afters().at(-1)?.content[0].text ?? ''
ok(atSet.ok && afters().length === aftersBefore + 1 && atText.includes('说了 2 句') && !atText.includes('接着说的是') && !atText.includes('没叫她的话'), 'l) 群开关 at：聊完那一轮只说她自己说了几句，不附别人接的话')
for (const f of ['local-bridge.after.json', 'local-bridge.sts.json', 'local-bridge.reach.json', 'local-bridge.group-switch.json']) rmSync(join(PDIR, f), { force: true })
process.exit()
