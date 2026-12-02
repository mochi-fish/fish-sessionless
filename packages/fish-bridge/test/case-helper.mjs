// 第 55 条：私聊一条马上拿那一轮的 requestId，再演帮手按那一轮接活。
// 这份测试按「一条消息马上送成一轮」断言，所以桥旁边放 {"ms":0}，把防抖关掉（等于第 54 条及以前，逐字节一样）；防抖开着时的这些事另有测试。
import { writeFileSync as db55Write, statSync as db55Stat } from 'node:fs'
import { dirname as db55Dir, join as db55Join } from 'node:path'
{ const a = process.argv[2]; if (a) { let d; try { d = db55Stat(a).isDirectory() ? a : db55Dir(a) } catch { d = db55Dir(a) } try { db55Write(db55Join(d, 'local-bridge.debounce.json'), '{"ms":0}') } catch { /* 写不了就照缺省，测试会按设计失败 */ } } }
// local-bridge 第 12 条（帮手）离线测试：假 sessionController / workspaceRegistry / 会话事件
// 用法：node case-helper.mjs <local-bridge 副本> <临时目录>
import { mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const [pluginPath, tmp] = process.argv.slice(2)
rmSync(tmp, { recursive: true, force: true })
for (const f of ['local-bridge.helper.json', 'local-bridge.status.json', 'local-bridge.router.json', 'local-bridge.groups.json']) rmSync(join(dirname(pluginPath), f), { force: true })
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
mkdirSync(lib, { recursive: true }); mkdirSync(FISH, { recursive: true }); mkdirSync(join(DSH, 'media', 'onebot'), { recursive: true })
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  "  onSessionEvent () {} prefixTurn (c, t) { return t } async dispatchFollowup () {} steerMessage () { return false } async sendToChat () { return [1] }",
  '}',
].join('\n'))
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
process.env.DSH_HOME = DSH; process.env.DSH_FISH_HOME = FISHROOT
globalThis.setInterval = () => 0
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }

const prompts = []; const created = []; const renamed = []; const workspaces = []
let archived = []
const sc = {
  prompt: async (req, signal) => { signal.throwIfAborted(); prompts.push(req) },
  create: async ({ workspaceId }) => { const id = `session-helper-${created.length + 1}`; created.push({ id, workspaceId }); return { sessionId: id } },
  rename: async (r) => { renamed.push(r) },
  selectModel: async (r) => { selected.push(r); defaultModel = { provider: r.provider, model: r.model } },
}
const selected = []; const savedDefaults = []
let defaultModel = { provider: 'deepseek-account', model: 'deepseek-flash', reasoningEffort: 'high' }
const defaults = { currentSelection: () => ({ ...defaultModel }), saveSelection: async (x) => { savedDefaults.push(x); defaultModel = { ...x } } }
const reg = {
  create: async (path, title) => { workspaces.push({ path, title }); return { id: 'ws-helper' } },
  get: () => ({ sessionIds: created.map((c) => c.id) }),
  get archivedSessionIds () { return archived },
}
const l = {}; const effects = []; const registered = new Map(); let guardFn = null
const tools = { guard: (fn) => { guardFn = fn; return () => {} }, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = { tools, get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : n === 'agentDefaultModel' ? defaults : undefined), on: (ev, fn) => { (l[ev] ??= []).push(fn) }, effect: (fn) => effects.push(fn()), logger: { warn: (m) => console.log('  WARN', m) } }
const mod = await import(pathToFileURL(pluginPath).href + '?t=' + Date.now())
mod.apply(ctx)
await sleep(50)
await (await import('./_lib/attach.mjs')).waitOnebotAttached() // 等桥真接上 onebot（慢的机器上固定睡几十毫秒不够；没有假 onebot 时马上返回）
const ev = (id, type, data = {}) => l['session/event'].forEach((fn) => fn({ id }, { type, data }))
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
l['agent/created'].forEach((fn) => fn({ agent: main }))
const helper = registered.get('helper')
ok(helper !== undefined && helper.description.length < 200, `a) 她有 helper 工具，说明不长（${helper?.description.length} 字）`)
ok(typeof guardFn === 'function' && /停用/.test(guardFn({ name: 'pwsh', agent: main, arguments: { command: 'ls' } }) ?? '') && /停用/.test(guardFn({ name: 'job_output', agent: main, arguments: {} }) ?? ''), 'b) 她的工作区里 pwsh、job_* 用不了')

// 他在 QQ 私聊让她装个东西：这一轮是他引起的
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge(); b.onSessionEvent()
await b.dispatchFollowup('private:111111111', '帮我装个 GTNH', 'admin', '白兔')
const fromHim = prompts.at(-1)
ev('session-main', 'user/message', { source: { kind: 'user', rpcId: fromHim.requestId } })
let r = await helper.execute({ task: '他要装 GTNH 2.9，装进 Prism Launcher' })
const toHelper = prompts.at(-1)
ok(r.ok && /交给帮手/.test(r.message), 'c) 他让的事：交出去，马上回话不等')
ok(workspaces[0]?.path === join(DSH, 'helper') && created.length === 1 && renamed[0]?.title === '帮大肥鱼干活' && existsSync(join(DSH, 'helper')), 'd) 第一次用时在 ~/.dsh/helper 建工作区和会话，起名「帮大肥鱼干活」')
ok(selected.length === 1 && selected[0].sessionId === 'session-helper-1' && selected[0].provider === 'anthropic' && selected[0].model === 'claude-opus-5-5', 'e0) 帮手的会话换成 Opus 5.5')
ok(defaultModel.model === 'deepseek-flash' && defaultModel.reasoningEffort === 'high', 'e1) DSH 的全局默认模型改回原样（还是 deepseek-flash）')
ok(toHelper.sessionId === 'session-helper-1' && toHelper.requestId.startsWith('sys-helper-') && toHelper.content[0].text === '（大肥鱼托你办的事）\n他要装 GTNH 2.9，装进 Prism Launcher', 'e) 事情原样转给帮手的会话')

// 帮手会话的系统提示
const hAgent = { session: { id: 'session-helper-1', header: { cwd: join(DSH, 'helper') } } }
const asm = await l['system-prompt/assemble'][0](null, { agent: hAgent }, async () => ({ sections: [], contexts: [], tools: [], variables: {} }))
ok(asm.sections.some((s) => s.name === 'local-bridge:helper' && s.text.includes('最后用几句中文告诉她结果')), 'f) 帮手的会话里讲清楚它是谁、怎么回话')
ok(guardFn({ name: 'pwsh', agent: hAgent, arguments: { command: 'ls' } }) === undefined, 'g) 帮手自己的 pwsh 照常能用')

// 帮手办完：最后那段话送回她的对话
const before = prompts.length
ev('session-helper-1', 'turn/start'); ev('session-helper-1', 'user/message', { source: { rpcId: toHelper.requestId } })
ev('session-helper-1', 'assistant/message', { message: { content: [{ type: 'text', text: '我先看看 Prism 装在哪' }, { type: 'tool-call' }] } })
ev('session-helper-1', 'assistant/message', { message: { content: [{ type: 'text', text: '装好了：GTNH 2.9.0 在 Prism 里，实例名 GTNH-2.9.0。' }] } })
ev('session-helper-1', 'turn/end', { reason: { kind: 'completed' } })
await sleep(20)
const reply = prompts.at(-1)
ok(prompts.length === before + 1 && reply.sessionId === 'session-main' && reply.content[0].text === '（帮手回话）\n装好了：GTNH 2.9.0 在 Prism 里，实例名 GTNH-2.9.0。', 'h) 帮手这一轮结束：只把它最后那段话送回她的对话')

// 他直接在帮手那边说话：不转给她
ev('session-helper-1', 'turn/start'); ev('session-helper-1', 'user/message', { source: { kind: 'user', rpcId: 'b1f0-uuid', clientTimeZone: 'Asia/Tokyo' } })
ev('session-helper-1', 'assistant/message', { message: { content: [{ type: 'text', text: '好的' }] } })
ev('session-helper-1', 'turn/end', { reason: { kind: 'completed' } })
await sleep(20)
ok(prompts.length === before + 1, 'i) 他直接跟帮手说的那些轮不转给她')

// 群友让她做：拒绝
ev('session-main', 'turn/start')
await b.dispatchFollowup('group:987654321', '[@我] 鱼帮我删个文件', 'member', '路人')
ev('session-main', 'user/message', { source: { kind: 'user', rpcId: prompts.at(-1).requestId } })
const n = prompts.length
r = await helper.execute({ task: '删掉 D:\\x' })
ok(!r.ok && /先问问兔/.test(r.message) && prompts.length === n, 'j) 群友引起的这一轮：不交给帮手，让她先问他')
// DSH 的时间提示插进来（不是人说的）：还是群友那一轮
ev('session-main', 'user/message', { source: { kind: 'time-context' } })
r = await helper.execute({ task: '删掉 D:\\x' })
ok(!r.ok && /先问问兔/.test(r.message), 'j1) 时间提示插进来，不会把群友引起的一轮算成他的')
// 他的话插进群友引起的这一轮：还是不接，告诉她为什么、怎么办
await b.dispatchFollowup('private:111111111', '帮我看看磁盘', 'admin', '白兔')
ev('session-main', 'user/message', { source: { kind: 'user', rpcId: prompts.at(-1).requestId } })
r = await helper.execute({ task: '看看磁盘' })
ok(!r.ok && /这一轮先停下/.test(r.message), 'j2) 同一轮里混着群友的话：插进来的他的话不把这一轮变回他的')

// 他在桌面上打的字（rpcId 不在表里）：新的一轮，算他的；接着用同一个帮手会话
ev('session-main', 'turn/start')
ev('session-main', 'user/message', { source: { kind: 'user', rpcId: 'desk-uuid', clientTimeZone: 'Asia/Tokyo' } })
r = await helper.execute({ task: '看看磁盘还剩多少' })
ok(selected.length === 1, 'k0) 同一个帮手会话只换一次模型')
ok(r.ok && created.length === 1 && prompts.at(-1).sessionId === 'session-helper-1', 'k) 桌面上他说的算他的；帮手会话接着用，不重建')

// 帮手中途停了
ev('session-helper-1', 'turn/start'); ev('session-helper-1', 'user/message', { source: { rpcId: prompts.at(-1).requestId } })
ev('session-helper-1', 'turn/end', { reason: { kind: 'aborted' } })
await sleep(20)
ok(prompts.at(-1).content[0].text.startsWith('（帮手回话）\n（帮手那边没办完就停了：aborted）\n（它办完了，但没说结果。）'), 'l) 帮手没办完就停了，也照实告诉她')

// 他把帮手会话归档了：下次重建一个
archived = ['session-helper-1']
r = await helper.execute({ task: '再试一次' })
ok(selected.length === 2 && selected[1].sessionId === 'session-helper-2', 'm0) 重建的帮手会话也换成 Opus 5.5')
ok(r.ok && created.length === 2 && prompts.at(-1).sessionId === 'session-helper-2', 'm) 帮手会话被归档：重建一个新的')
ok(JSON.parse(readFileSync(join(dirname(pluginPath), 'local-bridge.helper.json'), 'utf8')).sessionId === 'session-helper-2', 'n) 记下帮手会话，重启后接着用')

// 系统提示：她的工作区里拿掉 pwsh / jobs 两段
const fishAsm = await l['system-prompt/assemble'][0](null, { agent: main }, async () => ({ sections: [{ name: 'tool:pwsh', text: 'x' }, { name: 'tool:jobs', text: 'y' }, { name: 'tool:read', text: 'z' }], contexts: [], tools: [], variables: {} }))
ok(!fishAsm.sections.some((s) => s.name === 'tool:pwsh' || s.name === 'tool:jobs') && fishAsm.sections.some((s) => s.name === 'tool:read'), 'o) 她的系统提示里不再有命令行和后台任务的说明')
for (const d of effects) if (typeof d === 'function') d()
process.exit()
