// local-bridge 第 18 条：杀戮尖塔2。假的 STS2-Agent（MCP Streamable HTTP + /events/stream），不开游戏
// 用法：node case-sts.mjs <local-bridge 副本> <临时目录>
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.sts.json', 'local-bridge.reach.json', 'local-bridge.night.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
for (const d of [FISH, join(DSH, 'media', 'onebot')]) mkdirSync(d, { recursive: true })
// 假的 onebot：接上 QQ 渠道，「主动找他」才会走到看她在不在打游戏那一步
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true })
writeFileSync(join(lib, 'chat.js'), "export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n")
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: [] }, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {}',
  '  async sendToChat () { return [1] }',
  '  async guardedConnectionCall () { return {} }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
const ticks = []
globalThis.setInterval = (fn, ms) => { if (ms === 60_000) ticks.push(fn); return 0 }
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const STS_HEAD = '（杀戮尖塔 · sts:game）' // 桥给尖塔消息写的抬头
const STS_TURN = '（轮到你出牌了）'
const STS_GONE = '（这一份局面已经过去了，省略）' // 更早的局面换成的那一行
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- 假的 STS2-Agent ----
// 照真实格式：带版本号、空块、整张地图
const combat = (turn, hand) => ({
  version: 2,
  run_id: 'RUN123',
  shop: null,
  map: { open: false, current: '1,0', local_vote: null, boss_node: '15,3', nodes: [{ coord: '0,3', node_type: 'Ancient' }, { coord: '1,0', node_type: 'Monster' }] },
  session: { mode: 'multiplayer', phase: 'run' },
  screen: 'COMBAT',
  available_actions: ['play_card', 'end_turn', 'use_potion'],
  in_combat: true,
  multiplayer: { is_multiplayer: true, local_player_id: '1101' },
  glossary: { 易伤: '受到的伤害增加 50%' },
  combat: {
    turn, energy: 3,
    hand: hand.map((id, i) => ({ i, card_id: id, line: `${id} [1费]`, energy_cost: 1, star_cost: 0, playable: true, can_play_result: true, unplayable_reason: null, unplayable_reason_raw: null, upgraded: false, keywords: [], mods: [] })),
    player: { hp: '70/80', block: 0, energy: 3, orbs: [], pets: [] },
    enemies: [{ enemy_id: 'jaw_worm', hp: 40, intent: 'attack 11', intents: [{ intent_type: 'Attack', damage: 11, status_card_count: null }] }],
    draw: [{ card_ids: ['bash'] }, { card_ids: ['defend'] }], discard: [], card_value_note: '数值已含力量',
    action_readiness: { can_use_combat_actions: true, reason: null, detail: '长长的说明' }, lethal_risks: [],
    foresight: { random_enemy: [0, 0] },
  },
  run: {
    character: '铁甲战士', floor: 3, hp: '70/80', gold: 99, max_energy: 3, relics: ['燃烧之血'],
    deck: [{ card_id: 'strike' }, { card_id: 'bash' }], ascension_effects: [{ id: 'LEVEL_01', name: '精英蜂拥' }],
    players: [{ player_id: '1', is_local: false, character_name: '故障机器人', current_hp: 68, max_hp: 75, is_alive: true, deck: [{ card_id: 'zap' }] }, { player_id: '1101', is_local: true, deck: [] }],
    potions: [{ i: 0, potion_id: null }, { i: 1, potion_id: 'FIRE_POTION', line: '火焰药水' }], piles: { draw: [] },
  },
  foresight: { draw_next: ['defend', 'strike'] },
})
let state = combat(1, ['strike', 'defend'])
let session = 0; let inits = 0; let expireNext = false; let sseReply = false; let garbleNext = 0; let settleNext = false; let busy = null; let wrapNext = false
const calls = []; const streams = []
const reply = (res, id, result) => {
  const msg = JSON.stringify({ jsonrpc: '2.0', id, result })
  if (sseReply) { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.end(`event: message\ndata: ${msg}\n\n`) }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(msg)
}
const text = (v, isError = false) => ({ content: [{ type: 'text', text: JSON.stringify(v) }], ...(isError ? { isError: true } : {}) })
const server = createServer(async (req, res) => {
  if (req.url === '/events/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(': hello\n\n')
    streams.push(res)
    req.on('close', () => streams.splice(streams.indexOf(res), 1))
    return
  }
  if (req.url !== '/mcp' || req.method !== 'POST') { res.writeHead(404); return res.end() }
  let body = ''; for await (const c of req) body += c
  const m = JSON.parse(body)
  if (m.method === 'initialize') {
    inits += 1; session += 1
    res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': `s${session}` })
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, instructions: '一万两千字的玩法说明' } }))
  }
  if (m.method === 'notifications/initialized') { res.writeHead(202); return res.end() }
  if (req.headers['mcp-session-id'] !== `s${session}` || expireNext) { expireNext = false; session += 1; res.writeHead(404); return res.end() }
  const { name, arguments: args } = m.params
  calls.push({ name, args })
  // 像 Avast 那样：头上写着分块，正文却不是分块格式
  if (garbleNext > 0) {
    garbleNext -= 1
    res.socket.write('HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ntransfer-encoding: chunked\r\n\r\n{"jsonrpc":"2.0","id":1,"result":{}}')
    return res.socket.end()
  }
  // 两人共用的动作队列正忙（他的牌在结算）：动作列表暂时是空的，等一下就能动
  if (busy && name === 'get_game_state') return reply(res, m.id, text({ ...state, available_actions: [], combat: { ...state.combat, action_readiness: { can_use_combat_actions: false, reason: busy.reason } } }))
  if (busy && name === 'wait_until_actionable') {
    const b = busy; busy = null
    if (b.nextTurn) state = combat(state.combat.turn + 1, state.combat.hand.map((c) => c.card_id))
    return reply(res, m.id, text(state))
  }
  if (name === 'get_game_state' || name === 'wait_until_actionable') return reply(res, m.id, text(state))
  if (name === 'get_relevant_game_data') return reply(res, m.id, text({ cards: [{ id: 'strike', text: '造成 6 点伤害' }] }))
  if (name === 'act') {
    if (busy && ['play_card', 'end_turn'].includes(args.action)) return reply(res, m.id, text({ error: { code: 'invalid_action', message: 'Action is not in available_actions.', details: { action: args.action, available_actions: [] }, retryable: false, status_code: 409 }, action: args.action, available_actions: [] }, true))
    if (args.action === 'play_card' && args.card_index > 1) return reply(res, m.id, text({ error: 'invalid_target', valid_indices: [0, 1] }, true))
    if (args.action === 'end_turn') return reply(res, m.id, text({ status: 'pending' }))
    // 联机选路：act 回来的那份还没记上这一票，0.7 秒后才有
    if (args.action === 'choose_map_node') {
      const before = state
      setTimeout(() => { state = { ...before, map: { ...before.map, local_vote: '1,1', votes: [{ player_id: '1101', local: true, coord: '1,1' }] } } }, 700)
      return reply(res, m.id, text({ action: 'choose_map_node', status: 'completed', stable: true, message: 'Action completed.', state: before }))
    }
    if (args.action === 'play_card') state = combat(state.combat.turn, state.combat.hand.filter((_, i) => i !== args.card_index).map((c) => c.card_id))
    // 实测：出完牌回来的那一刻游戏还在结算（snapshot_stabilizing），能做的动作是空的
    if (settleNext) {
      settleNext = false
      return reply(res, m.id, text({ status: 'completed', stable: true, state: { ...state, available_actions: [], combat: { ...state.combat, action_readiness: { can_use_combat_actions: false, reason: 'snapshot_stabilizing' } } } }))
    }
    // Mod 自己等落定（NativeMcpServer.Tools.cs）：原来那份结果整个放进 previous，里面是没精简的局面
    if (wrapNext) {
      wrapNext = false
      return reply(res, m.id, text({ action: 'play_card', status: 'completed', stable: true, previous: { action: 'play_card', status: 'completed', stable: false, message: 'Card selection opened.', state }, state }))
    }
    return reply(res, m.id, text({ status: 'ok', seq: calls.length, state }))
  }
  reply(res, m.id, text({ error: 'unknown tool' }, true))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`
const emit = (type, data) => {
  // 一帧 JSON 拆成多行 data:
  const lines = JSON.stringify({ type, ...data }, null, 1).split('\n').map((l) => `data: ${l}`).join('\n')
  for (const s of streams) s.write(`event: ${type}\n${lines}\n\n`)
}

// ---- 假宿主 ----
const prompts = []
const sc = { prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req.content[0].text) } }
const l = {}; const registered = new Map(); const effects = []
let hook = null; const sent = []
const inner = { on: (ev, fn) => { if (ev === 'llm/stream') hook ??= fn }, llm: { stream: (o) => { sent.push(o); return 'streamed' } } }
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) }, inject: (_d, fn) => fn(inner) }
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
const newAgent = () => { const reg = new Map(); return { reg, agent: { ...main, ctx: { tools: { ...tools, register: (t) => reg.set(t.name, t) }, on: () => {} } } } }
const ev = (type, data = {}) => { for (const fn of l['session/event']) fn({ id: 'session-main' }, { type, data }) }
const assemble = async () => (await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))).sections
const hasSection = async () => (await assemble()).some((s) => s.name === 'local-bridge:sts' && s.text !== '') // 空的那份是用来撤掉以前的
const until = async (cond, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (cond()) return true; return cond() }

// 没有 local-bridge.sts.json：不接，也不给她工具
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(100)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
new ChatBridge().onSessionEvent()
{
  const { reg, agent } = newAgent()
  l['agent/created'][0]({ agent })
  ok(!reg.has('sts') && reg.has('im_send') && streams.length === 0, 'a) 没有 local-bridge.sts.json：不连游戏，她也看不到 sts')
}
writeFileSync(join(PDIR, 'local-bridge.sts.json'), JSON.stringify({ url: BASE + '/' }))
const { reg, agent } = newAgent()
l['agent/created'][0]({ agent })
const sts = reg.get('sts'); const imSend = reg.get('im_send')
ok(sts !== undefined && sts.description.length < 600 && !sts.description.includes('一万两千字'), `b) 有了配置：她有一个 sts 工具，说明不长（${sts?.description.length} 字），不带 Mod 的玩法说明`)

// 每分钟那一下：连上事件流；正在一局里，就算她在玩、看一眼局面
for (const fn of ticks) await fn()
await until(() => prompts.length > 0)
ok(streams.length === 1 && inits === 1, 'c) 连上事件流，MCP 握手一次')
ok(prompts.length === 1 && prompts[0].startsWith(STS_HEAD + '\n' + STS_TURN + '\n{') && prompts[0].includes('jaw_worm') && !prompts[0].includes('foresight') && !prompts[0].includes('draw_next'), 'd) 接上时已经在一局里、在等她：送一条进来，附着局面，没有预知')
ok(await hasSection(), 'e) 玩着的时候系统提示里有「杀戮尖塔2」那一段')
writeFileSync(join(PDIR, 'local-bridge.reach-now'), '')
for (const fn of ticks) await fn()
await sleep(100)
const reachSkip = JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8')).reach.lastSkip
ok(prompts.length === 1 && reachSkip.includes('杀戮尖塔'), 'e2) 打着的时候「主动找他」跳过（连手动叫也跳过）')
rmSync(join(PDIR, 'local-bridge.reach-now'), { force: true })

emit('player_action_window_opened', { player: 1 })
await sleep(1800)
ok(prompts.length === 1, 'f) 同一个出手点再来一次事件：不重复送')

// 她出手
let r = await sts.execute({ action: 'look' })
const seen = JSON.parse(r.message)
ok(r.ok && seen.combat.hand.length === 2 && !('foresight' in seen) && !('foresight' in seen.combat), 'g) look：局面给她，哪一层的预知都拿掉')
ok(!('version' in seen) && !('run_id' in seen) && !('shop' in seen) && !('map' in seen) && !('multiplayer' in seen) && !('glossary' in seen), 'g2) 平时那份：去掉版本号、空块、房间信息、术语表；不在地图画面不带地图')
ok(JSON.stringify(Object.keys(seen.run)) === '["character","floor","hp","gold","max_energy","relics","potions"]' && seen.run.potions.length === 1,
  'g3) run 只留角色、层数、血量、金币、能量上限、遗物名字和有东西的药水；牌组、两边的完整信息、牌堆、进阶规则不给')
ok(seen.combat.draw_count === 2 && seen.combat.discard_count === 0 && !('draw' in seen.combat) && !('card_value_note' in seen.combat) && !('action_readiness' in seen.combat) && !('lethal_risks' in seen.combat)
  && JSON.stringify(Object.keys(seen.combat.hand[0])) === '["i","card_id","line","energy_cost","playable"]', 'g4) 战斗里：牌堆只给张数；能动的时候不说为什么能动；手牌每张只留有用的字段')
r = await sts.execute({ action: 'look', full: true })
const whole = JSON.parse(r.message)
ok(r.ok && whole.map.nodes.length === 2 && whole.run.deck.length === 2 && whole.run.ascension_effects.length === 1 && whole.combat.draw.length === 2 && !('foresight' in whole) && !('version' in whole), 'g5) look 带 full：整份给（地图、牌组、进阶规则、牌堆都在），预知照样不给')
r = await sts.execute({ action: 'play_card', card_index: 0, target_index: 0, reason: '先打一下' })
const actCall = calls.filter((c) => c.name === 'act').at(-1)
ok(r.ok && actCall.args.card_index === 0 && actCall.args.target_index === 0 && actCall.args.reason === '先打一下' && !r.message.includes('foresight'), 'h) 出牌：动作名、索引、理由原样交给 act，带回新局面')
const acted = JSON.parse(r.message)
ok(acted.status === 'ok' && acted.state.combat.hand.length === 1 && !('version' in acted.state) && acted.state.map === undefined, 'h2) act 包在 state 里的局面也一样压过')
ok(!('orbs' in acted.state.combat.player) && acted.state.combat.player.block === 0 && !('status_card_count' in acted.state.combat.enemies[0].intents[0]), 'h3) 战斗块里一层层的空值、空列表去掉（0 留着）')
state = combat(1, ['strike', 'bash', 'defend'])
settleNext = true
r = await sts.execute({ action: 'play_card', card_index: 0, target_index: 0 })
const settledView = JSON.parse(r.message)
ok(r.ok && calls.at(-1).name === 'wait_until_actionable' && calls.at(-1).args.timeout_seconds === 3 && settledView.state.available_actions.includes('play_card') && !('action_readiness' in settledView.state.combat),
  'h4) 出完牌游戏还在结算（snapshot_stabilizing）：等它稳了，给她落定之后的手牌和动作')
state = combat(1, ['strike', 'bash', 'defend'])
wrapNext = true
r = await sts.execute({ action: 'play_card', card_index: 0, target_index: 0 })
const wrapped = JSON.parse(r.message)
ok(r.ok && JSON.stringify(wrapped.previous) === '{"status":"completed","message":"Card selection opened."}' && !r.message.includes('ascension') && !r.message.includes('"deck"') && wrapped.state.combat.hand.length === 2 && !('map' in wrapped.state),
  'h4b) Mod 等落定后把原来那份放在 previous：只留它的 status 和 message，没精简的局面（牌组、进阶规则、地图）不给')

// 他的牌在结算、她的动作暂时被拒：同一回合、同一张牌就等一下替她再试一次
const acts = () => calls.filter((c) => c.name === 'act')
state = combat(2, ['strike', 'bash'])
busy = { reason: 'hand_in_card_play' }
let a0 = acts().length
r = await sts.execute({ action: 'play_card', card_index: 0, target_index: 0 })
ok(r.ok && acts().length === a0 + 2 && calls.some((c) => c.name === 'wait_until_actionable' && c.args.timeout_seconds === 5) && JSON.parse(r.message).state.combat.hand.length === 1,
  'h5) 他的牌在结算、她的出牌暂时被拒：等能动了，替她再出一次，成了')
state = combat(2, ['strike'])
busy = { reason: 'hand_in_card_play', nextTurn: true }
a0 = acts().length
r = await sts.execute({ action: 'end_turn' })
ok(!r.ok && acts().length === a0 + 1, 'h6) 等完已经是下一回合了：不再替她结束回合（免得把新回合也结束了）')
state = combat(3, ['strike'])
busy = { reason: 'player_actions_disabled' }
a0 = acts().length
const w0 = calls.filter((c) => c.name === 'wait_until_actionable').length
r = await sts.execute({ action: 'play_card', card_index: 0 })
ok(!r.ok && acts().length === a0 + 1 && calls.filter((c) => c.name === 'wait_until_actionable').length === w0, 'h7) 她自己已经结束了回合（player_actions_disabled）：不等、不重试')
busy = null

// 一次交一串：出牌按 card_id 找那一刻的索引
state = combat(4, ['strike', 'bash', 'defend'])
a0 = acts().length
r = await sts.execute({ action: 'steps', steps: [{ action: 'play_card', card_id: 'BASH', target_index: 0, reason: '先上易伤' }, { action: 'play_card', card_id: 'defend' }, { action: 'end_turn' }] })
const sv = JSON.parse(r.message)
const sa = acts().slice(a0).map((c) => c.args)
ok(r.ok && sv.done === 3 && sv.of === 3 && JSON.stringify(sa.map((x) => [x.action, x.card_index ?? null])) === '[["play_card",1],["play_card",1],["end_turn",null]]' && sa[0].target_index === 0 && sa[0].reason === '先上易伤',
  's1) steps：出痛击、出防御、结束回合，一次交上来按顺序做；card_id 按那一刻的手牌找索引')
state = combat(5, ['strike', 'defend'])
a0 = acts().length
r = await sts.execute({ action: 'steps', steps: [{ action: 'play_card', card_id: 'strike', target_index: 0 }, { action: 'play_card', card_id: 'whirlwind' }, { action: 'end_turn' }] })
const sv2 = JSON.parse(r.message)
ok(!r.ok && sv2.done === 1 && sv2.stopped.includes('whirlwind') && acts().length === a0 + 1 && sv2.state.combat.hand.length === 1, 's2) 手里没有那张牌：做到那一步就停，带回停在哪和那时的局面')
a0 = acts().length
r = await sts.execute({ action: 'steps', steps: [{ action: 'abandon_run' }] })
ok(!r.ok && JSON.parse(r.message).stopped.includes('不能放在 steps 里') && acts().length === a0, 's3) steps 里放拦掉的动作：不做')

// 编号的写法：出牌之外游戏只认 option_index
r = await sts.execute({ action: 'select_deck_card', index: 2 })
ok(acts().at(-1).args.option_index === 2 && !('index' in acts().at(-1).args), 'p4) 她写 index：换成 option_index，不再悄悄丢掉')
r = await sts.execute({ action: 'choose_reward_card', card_index: 1 })
ok(acts().at(-1).args.option_index === 1 && !('card_index' in acts().at(-1).args), 'p5) 选奖励卡写成 card_index：换成 option_index')
r = await sts.execute({ action: 'use_potion', option_index: 0, target_index: 1 })
ok(acts().at(-1).args.option_index === 0 && acts().at(-1).args.target_index === 1, 'p6) 用药水：药水栏位和目标都原样留着')
state = combat(1, ['strike', 'bash', 'defend'])
r = await sts.execute({ action: 'play_card', card_index: 5 })
ok(!r.ok && r.message.includes('valid_indices'), 'i) 索引不对：把 Mod 给的结构化错误给她（哪些索引能用）')
const before = calls.length
r = await sts.execute({ action: 'abandon_run' })
ok(!r.ok && calls.length === before && r.message.includes('跟兔说'), 'j) 放弃这一局：拦掉，不交给游戏')
r = await sts.execute({ action: 'return_to_main_menu' })
ok(!r.ok && calls.at(-1).name === 'get_game_state' && !calls.slice(before).some((c) => c.name === 'act'), 'j2) 打着的时候回主菜单：拦掉')
const fighting = state
state = { session: { mode: 'multiplayer', phase: 'run' }, screen: 'GAME_OVER', available_actions: ['return_to_main_menu'], game_over: { victory: false } }
r = await sts.execute({ action: 'return_to_main_menu' })
ok(r.ok && calls.at(-1).name === 'act' && calls.at(-1).args.action === 'return_to_main_menu', 'j3) 一局打完到了收场那一屏：回主菜单放行')
state = fighting
r = await sts.execute({ action: 'end_turn' })
ok(calls.at(-1).name === 'wait_until_actionable' && calls.at(-1).args.timeout_seconds === 10 && r.ok, 'k) 结束回合还在路上（pending）：不重发，等到能接着操作')

// 她正忙：事件先记着，这一轮结束再看
ev('turn/start')
state = combat(2, ['bash', 'strike', 'defend'])
emit('player_action_window_opened', { player: 1 })
await sleep(1800)
ok(prompts.length === 1, 'l) 她正在一轮里：先不送')
ev('turn/end', { reason: { kind: 'completed' } })
await until(() => prompts.length > 1)
ok(prompts.length === 2 && prompts[1].includes('bash') && prompts[1].includes('"turn":2'), 'm) 这一轮结束：送新的局面（第 2 回合）')

// 只剩喝药这类一直都在的动作：不算等她
state = { ...combat(2, []), available_actions: ['use_potion', 'unready'] }
emit('player_action_window_opened', {})
await sleep(1800)
ok(prompts.length === 2, 'n) 只剩喝药、取消准备：不叫她')
state = { session: { mode: 'multiplayer', phase: 'run' }, screen: 'GAME_OVER', available_actions: ['return_to_main_menu'], game_over: { victory: false } }
emit('screen_changed', {})
await until(() => prompts.length > 2)
ok(prompts.length === 3 && prompts[2].includes('（这一局结束了）'), 'n2) 到了收场那一屏：告诉她这一局结束了')

// MCP 会话过期、回的是 SSE：都接得住
expireNext = true
state = combat(3, ['strike'])
r = await sts.execute({ action: 'look' })
ok(r.ok && inits === 2 && r.message.includes('"turn":3'), 'o) MCP 会话过期（404）：重新握手再来一次')
sseReply = true
r = await sts.execute({ action: 'data' })
ok(r.ok && r.message.includes('造成 6 点伤害'), 'p) 回复是 SSE 格式也能读；data 查眼下相关的资料')
sseReply = false

// 回环上的回复被搅坏（本机 Avast）：看局面重来一次；动作不重发，让她先看
garbleNext = 1
let c0 = calls.length
r = await sts.execute({ action: 'look' })
ok(r.ok && calls.length === c0 + 2 && r.message.includes('"turn":3'), 'p2) 看局面时回复坏了：再要一次，拿到了')
garbleNext = 1
c0 = calls.length
r = await sts.execute({ action: 'play_card', card_index: 0, target_index: 0 })
ok(!r.ok && calls.length === c0 + 1 && r.message.includes('先 look'), 'p3) 出牌时回复坏了：不重发，告诉她先看一眼')

// 游戏里不能打字
r = await imSend.execute({ chat: 'sts:game', text_ja_jp: 'テスト', text_zh_cn: '我先打了' }, { agent: main })
ok(!r.ok && r.message.includes('qq:private:111111111'), 'q) im_send 到 sts:game：告诉她游戏里没法打字，往他的私聊发')

// 她的上下文：只留最近两份完整局面
const filler = Array.from({ length: 20 }, (_, i) => ({ id: 'f' + i, role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: '旧话' + i }] }))
const big = JSON.stringify(combat(1, ['strike']))
const msgs = [
  { id: 'u0', role: 'user', content: [{ type: 'text', text: '（QQ 私聊 · 他 · qq:private:111111111）\n来打尖塔' }] },
  ...filler,
  { id: 'r1', role: 'user', content: [{ type: 'text', text: `${STS_HEAD}\n${STS_TURN}\n${big}` }] },
  { id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'sts', arguments: '{"action":"play_card","card_index":0}' }] },
  { id: 't1', role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: big }] },
  { id: 'a2', role: 'assistant', content: [{ type: 'tool-call', id: 'c2', name: 'im_send', arguments: '{}' }] },
  { id: 't2', role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: '已发到' }] },
  { id: 'a3', role: 'assistant', content: [{ type: 'tool-call', id: 'c3', name: 'sts', arguments: '{"action":"end_turn"}' }] },
  { id: 't3', role: 'tool', toolCallId: 'c3', content: [{ type: 'text', text: big }] },
  { id: 'r2', role: 'user', content: [{ type: 'text', text: `${STS_HEAD}\n${STS_TURN}\n${big}` }] },
]
hook(Object.freeze({ provider: 'deepseek-account', messages: msgs }), () => { sent.push(null); return 'next' })
const out = sent.at(-1)?.messages ?? []
const byId = (id) => out.find((m) => m.id === id)
ok(byId('r1')?.content[0].text === STS_HEAD + '\n' + STS_TURN + '\n' + STS_GONE && byId('t1')?.content[0].text === '（这一份局面已经过去了，省略）',
  'r) 更早的局面换成一行：送进来的留下标签和那一句，工具结果整份换掉')
ok(byId('t3')?.content[0].text === big && byId('r2')?.content[0].text.endsWith(big) && byId('a1')?.content[0].arguments.includes('play_card') && byId('t2')?.content[0].text === '已发到' && out.length === msgs.length,
  's) 最近两份原样留着；她下过的动作、别的工具结果、消息条数都不动')
ok(msgs.find((m) => m.id === 'r1').content[0].text.endsWith(big) && msgs.find((m) => m.id === 't1').content[0].text === big, 't) 原来的消息没被改')

// 联机开局的选角色（实测阶段叫 character_select）
const lobby = (actions) => ({ version: 2, session: { mode: 'multiplayer', phase: 'character_select' }, screen: 'CHARACTER_SELECT', available_actions: actions, character_select: { characters: ['ironclad', 'silent'] }, combat: null })
const n0 = prompts.length
state = lobby(['close_main_menu_submenu', 'select_character', 'embark'])
emit('screen_changed', {})
await until(() => prompts.length > n0)
ok(prompts.length === n0 + 1 && prompts.at(-1).includes('（在兔开的房间里，选好角色、准备好就开打）') && !prompts.at(-1).includes('"version"'), 'y) 选角色界面在等她：送进来（送的局面也压过）')
state = lobby(['close_main_menu_submenu', 'unready'])
emit('screen_changed', {})
await sleep(1800)
ok(prompts.length === n0 + 1, 'y2) 她准备好了（只剩返回键和取消准备）：不再叫她')
const cBack = calls.length
r = await sts.execute({ action: 'close_main_menu_submenu' })
ok(!r.ok && calls.slice(cBack).every((c) => c.name !== 'act'), 'y3) 房间里的返回键：拦掉（会离开房间）')
state = { session: { mode: 'multiplayer', phase: 'multiplayer_lobby' }, screen: 'MULTIPLAYER_LOAD', available_actions: ['close_main_menu_submenu', 'embark'] }
emit('screen_changed', {})
await until(() => prompts.length > n0 + 1)
ok(prompts.length === n0 + 2 && prompts.at(-1).includes('又开了这一局的存档'), 'y4) 他断了又开存档（读档大厅）：告诉她准备好就接着打')
state = { session: { mode: 'singleplayer', phase: 'menu' }, screen: 'MODAL', available_actions: ['confirm_modal'], modal: { type: 'NErrorPopup', can_confirm: true, can_dismiss: false } }
emit('screen_changed', {})
await until(() => prompts.length > n0 + 2)
ok(prompts.length === n0 + 3 && prompts.at(-1).includes('先点掉（confirm_modal）'), 'y5) 断线弹窗盖着（session 显示成主菜单）：也叫她，告诉她先点掉')
state = { session: { mode: 'singleplayer', phase: 'menu' }, screen: 'MAIN_MENU', available_actions: ['open_character_select', 'continue_run'] }
emit('screen_changed', {})
await sleep(1800)
ok(prompts.length === n0 + 3, 'y6) 真的在主菜单：不叫她')

// 地图：她投过票就是在等他
const mapState = (vote) => ({ session: { mode: 'multiplayer', phase: 'run' }, screen: 'MAP', available_actions: ['choose_map_node'], map: { current: '0,3', local_vote: vote, boss_node: '15,3', nodes: [{ coord: '0,3', node_type: 'Ancient', visited: true, children: ['1,0', '1,1'] }, { coord: '1,0', node_type: 'Monster', visited: false, children: ['2,0'] }, { coord: '1,1' }] }, run: { floor: 1 } })
state = mapState('1,0')
emit('route_decision_required', {})
await sleep(1800)
ok(prompts.length === n0 + 3, 'z) 地图上她已经投过票（local_vote 有值）：不叫她')
state = mapState(null)
emit('route_decision_required', {})
await until(() => prompts.length > n0 + 3)
ok(prompts.length === n0 + 4 && prompts.at(-1).includes('要选下一步去哪了') && prompts.at(-1).includes('"1,1"') && prompts.at(-1).includes('"0,3 Ancient（去过） → 1,0 1,1"') && prompts.at(-1).includes('"1,0 Monster → 2,0"'), 'z2) 还没投：叫她，地图画面上整张地图都给（每个节点写成一行）')
r = await sts.execute({ action: 'choose_map_node', option_index: 1 })
const voted = JSON.parse(r.message)
ok(r.ok && voted.status === 'completed' && voted.state.map.local_vote === '1,1' && voted.state.map.votes.length === 1 && voted.state.map.nodes.length === 3, 'z3) 投完票：等局面记上这一票再给她，不让她以为没投进去')

// 先不玩了
const n1 = prompts.length
r = await sts.execute({ action: 'leave' })
const left = (await assemble()).find((s) => s.name === 'local-bridge:sts')
ok(r.ok && left?.text === '' && left.replacement !== '', 'u) leave：系统提示那一段撤掉（推一份空的，光是不推，DSH 会当它还算数）')
state = combat(4, ['strike', 'bash'])
emit('player_action_window_opened', {})
await sleep(1800)
ok(prompts.length === n1, 'u2) leave 之后的事件：不再送进来')
emit('session_started', {})
await until(() => prompts.length > n1)
ok(prompts.length === n1 + 1 && (await hasSection()), 'v) 他又开了房（session_started）：算她在玩，接着送')

// 游戏关了
for (const s of streams.slice()) s.destroy()
server.close(); server.closeAllConnections?.()
await sleep(200)
r = await sts.execute({ action: 'look' })
ok(!r.ok && r.message.includes('连不上游戏'), 'w) 游戏没在跑：告诉她连不上')
r = await sts.execute({ action: 'return_to_main_menu' })
ok(!r.ok && r.message.includes('连不上游戏') && !r.message.includes('带掉'), 'w2) 游戏没在跑时按回主菜单：说连不上，不说会把这一局带掉')
for (const fn of ticks) await fn()
await sleep(200)
ok(!(await hasSection()), 'x) 事件流也连不上：不算她在玩了')
rmSync(join(PDIR, 'local-bridge.sts.json'), { force: true })
process.exit()
