// 第 27 条：dsh-fish 的主动回合和桥的几轮互相让路。假的是宿主和 onebot。
// 用法：node test-fish-gate.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
const PDIR = dirname(pluginPath)
for (const f of ['local-bridge.groups.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.helper.json', 'local-bridge.reach.json', 'local-bridge.night.json', 'local-bridge.after.json']) rmSync(join(PDIR, f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed () { return true }\n')
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  constructor () { this.deps = { policy: {}, connection: { selfId: '123456789' } } }",
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  '  async processInbound () {} async dispatchFollowup () {} async sendToChat () { return [1] } async buildBody (t) { return t }',
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT

const realNow = Date.now.bind(Date); let fake = null
Date.now = () => fake ?? realNow()
const ticks = []
globalThis.setInterval = (fn, ms) => { ticks.push({ fn, ms }); return { unref () {} } }
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = []
const sc = { prompt: async (req) => { prompts.push(req) } }
const l = {}; const effects = []
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: () => {} } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + realNow())
mod.apply(ctx)
await new Promise((r) => setTimeout(r, 60))
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
new ChatBridge().onSessionEvent()
const session = { id: 'session-main' }
const emit = (event) => { for (const fn of l['session/event'] ?? []) fn(session, event) }
const busy = (id = 'session-main') => (l['dsh-fish/busy'] ?? []).map((fn) => fn(id)).find((x) => x !== undefined)

ok((l['dsh-fish/busy'] ?? []).length === 3, 'a) 桥挂了 dsh-fish/busy') // 第 55 条另挂一个（攒着、正在送的时候答忙），收件箱正在送的时候也答忙；原来那个一字没动
ok(busy() === undefined, 'a2) 她闲着：不答忙（不是 false，让别的插件也能答）')
ok(busy('别的会话') === undefined, 'a3) 别的会话不管')
emit({ type: 'turn/start' })
ok(busy() === true, 'b) 她手上有一轮：答忙')
emit({ type: 'turn/end' })
ok(busy() === undefined, 'b2) 这一轮结束：不忙了')

// 叫醒之后 reach 让路：真的 reachTick
const at = (hh, mm = 0) => { const d = new Date(realNow()); d.setHours(hh, mm, 0, 0); return d.getTime() }
const reachFile = join(PDIR, 'local-bridge.reach.json')
const reachTicks = ticks.filter((t) => t.ms === 60_000).map((t) => t.fn)
const tickAll = async () => { for (const fn of reachTicks) { try { await fn() } catch { /* 别的定时器在假环境里抛错不算 */ } } await new Promise((r) => setTimeout(r, 30)) }
fake = at(11)
writeFileSync(reachFile, JSON.stringify({ day: new Date(fake).toLocaleDateString('sv-SE'), fired: 0, nextAt: fake - 1000, lastSkip: '' }))
emit({ type: 'user/message', data: { source: { kind: 'fish-wake', rpcId: 'proactive-1' } } })
await tickAll()
const reach = () => JSON.parse(readFileSync(reachFile, 'utf8'))
ok(prompts.length === 0 && String(reach().lastSkip).includes('dsh-fish 刚叫过她'), `c) 叫醒之后一小时内 reach 不来（${reach().lastSkip}）`)
fake = at(12, 5)
writeFileSync(reachFile, JSON.stringify({ day: new Date(fake).toLocaleDateString('sv-SE'), fired: 0, nextAt: fake - 1000, lastSkip: '' }))
await tickAll()
ok(prompts.some((p) => String(p.requestId ?? '').startsWith('sys-reach-')), `c2) 过了一小时 reach 照常（${prompts.map((p) => p.requestId).join(',')}）`)
ok(reach().fired === 1, 'c3) 记了一次')
emit({ type: 'turn/start' }); emit({ type: 'turn/end' })
const n = prompts.length
fake = at(18)
writeFileSync(reachFile, JSON.stringify({ ...reach(), nextAt: fake - 1000 }))
await tickAll()
ok(prompts.length === n, 'd) 一天只有 1 次')

// fish-wake 不算他的（helper 那边的角色逻辑不受影响）
const st = JSON.parse(readFileSync(join(PDIR, 'local-bridge.status.json'), 'utf8'))
void st
process.exit()
