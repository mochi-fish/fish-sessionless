// 审批面板的离线预览：不碰 DSH、不碰真 QQ、不连网。
//
// 在系统临时目录里起一份桥的拷贝（假 onebot、假会话、编的身份配置），把 /api/fish-bridge/teach 接到桥自己挂的路由上；
// 页面用假的 __ModuleLoader__ 和 slots 渲染 ../../ui/client.js。不进 npm 包。
//
// 用法：node server.mjs [--bridge <桥文件>] [--port <端口>] [--identity <身份配置>] [--no-seed]
//   --bridge    缺省先看环境变量 FISH_BRIDGE_FILE，再看 ../../dist/fish-bridge.mjs（构建出来的单文件）。源文件只读，跑的是拷贝。
//   --port      缺省 47811；给 0 就随便找一个空的。起来以后标准输出打一行「READY <端口>」。
//   --identity  缺省用这里现写的一份编的身份配置（@mochi-fish/config 0.2.0 的 schema 2：主人 10001、owner.displayName「兔」、
//               bridge.ownerLabel.fullName「兔兔」，她 20000，群 20000001，功能只开 teach）。起桥之前先用 @mochi-fish/config 核一遍，
//               bridgeView 不是 ok 就退 2 并说是哪一处（桥那边认不出的配置等于没有主人、功能全关，面板的接口根本不挂）。
// 依赖：桥 import @mochi-fish/*。拷贝在临时目录里解析不到，所以这里注册 ../../tools/_lib/deps.mjs 的钩子：
//       到环境变量 FISH_DEPS_DIR 或仓库的 packages/ 下找 config、audience、reldate、ledger-core。
//   --no-seed   不往队列里种例子。
// 调试：GET /debug → 桥发出去的 QQ 消息、送进她会话的消息、桥挂的路由（都是假的）；
//       POST /debug/im_send {chat, zh, ja}、POST /debug/im_review {...} 替她调工具；POST /debug/quit 退出并删掉临时目录。
//
// 预览宿主照 DSH alpha.2 的样子派发：只派发写明 auth: 'required' 的路由，handler 第三个参数是认出来的 peer。
// 测鉴权的几条路（只有这个预览认，真的 DSH 不认这些头）：
//   x-preview-peer: owner（缺省）| guest | aborted | bad | none（不交 peer，让桥自己找 connection.admit）
//   x-preview-admit: owner（缺省）| guest | 401 | throw      —— connection.admit 怎么答
//   x-preview-conn: none                                    —— 这次请求时宿主拿不出 connection
import http from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { copyBridge, makeScratch, refuseInstalled } from '../../tools/_lib/scratch.mjs'
import { loadConfigPkg } from '../../tools/_lib/deps.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, '..', '..')
const argv = process.argv.slice(2)
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const SRC = resolve(opt('--bridge') ?? process.env.FISH_BRIDGE_FILE ?? join(PKG, 'dist', 'fish-bridge.mjs'))
const PORT = Number(opt('--port') ?? 47811)
// 本机上别的东西在用的口，预览不碰
const NO_PORTS = new Set([3080, 8765, 9000, 9001, 25568, 25580, 25592])
for (let p = 18780; p <= 18799; p++) NO_PORTS.add(p)
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535 || NO_PORTS.has(PORT)) { console.error(`端口不行：${opt('--port')}`); process.exit(2) }
if (!existsSync(SRC)) { console.error(`找不到桥：${SRC}\n先构建（dist/fish-bridge.mjs），或者用 --bridge / FISH_BRIDGE_FILE 指一份。`); process.exit(2) }
refuseInstalled(SRC, argv.includes('--allow-installed'))

// ---- 临时目录：桥的拷贝、状态目录、假 DSH、假 dsh-fish、假家目录 ----
const { dir: tmp, cleanup } = makeScratch('fish-bridge-ui-')
const STATE = join(tmp, 'state') // 桥的拷贝就放在状态目录里：老写法「状态文件在桥旁边」和新写法 stateDir 都落在这里
mkdirSync(STATE, { recursive: true })
const pluginPath = copyBridge(SRC, STATE, 'fish-bridge.mjs')
const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home'), HOME = join(tmp, 'home')
const lib = join(DSH, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
for (const d of [lib, FISH, HOME, join(DSH, 'media', 'onebot')]) mkdirSync(d, { recursive: true })

const SELF = '20000', OWNER = '10001', GROUP = '20000001'
writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed (gid, p) { return p.groupAllowFrom.includes(gid) }\n')
writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 () { return null }\n')
writeFileSync(join(lib, 'connection.js'), "export class OneBotConnection { onFrame () { return 'handled' } }\n")
writeFileSync(join(lib, 'cq.js'), 'export function segmentText () { return "" }\n')
writeFileSync(join(lib, 'media.js'), 'export class MediaStore {}\n')
writeFileSync(join(lib, 'bridge.js'), [
  'export class ChatBridge {',
  `  constructor () { this.sent = []; this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: ['${GROUP}'] }, connection: { selfId: '${SELF}' } } }`,
  '  onSessionEvent () {} prefixTurn (c, t) { return t } steerMessage () { return false }',
  `  async processInbound (m) { if (m.kind === 'group' && !m.text.includes('@${SELF}')) return; await this.dispatchFollowup(m.chatId, m.text, m.kind === 'private' ? 'admin' : 'member', m.nickname) }`,
  '  async dispatchFollowup () {}',
  '  async sendToChat (chatId, text) { this.sent.push({ at: Date.now(), chatId, text }); return [String(this.sent.length)] }',
  '  async buildBody (text) { return text }',
  '  async sendSegments (chatId, segments) { this.sent.push({ at: Date.now(), chatId, text: segments[0].data.text }); return String(this.sent.length) }',
  "  async guardedConnectionCall (action) { if (action === 'get_group_msg_history') return { messages: [] }; return {} }",
  '}',
].join('\n') + '\n')
writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')

// 编的身份配置（照 @mochi-fish/config 0.2.0 的 SCHEMA.md）。写死的叫法是 owner.displayName「兔」，全名是 bridge.ownerLabel.fullName「兔兔」
// （要先写 displayName 才认 fullName）：面板上那句应该写「兔兔觉得这样表达更好」
const IDENTITY = opt('--identity') ? resolve(opt('--identity')) : join(tmp, 'identity.json')
if (!opt('--identity')) {
  writeFileSync(IDENTITY, JSON.stringify({
    schema: 2,
    owner: { displayName: '兔', ids: { qq: [OWNER] } },
    companion: { name: '大肥鱼', ids: { qq: [SELF] } },
    mainSession: { by: 'fish-home', file: join(FISHROOT, 'home.json') },
    bridge: {
      profile: 'desktop',
      ownerLabel: { fallback: '兔', fullName: '兔兔' },
      groups: { allow: [GROUP], example: GROUP },
      features: { teach: true },
    },
  }, null, 2) + '\n')
}
// 起桥之前先核：认不出的配置桥那边等于没有主人、功能全关（面板的接口不挂），在这里就说清楚是哪一处。
// 缺省那份不认就退 2；--identity 给的那份只提醒（拿它看「不认时面板什么样」也是一种用法）
{
  const { mod: C, why } = await loadConfigPkg()
  if (C === null) { console.error(`解析不到 @mochi-fish/config（设 FISH_DEPS_DIR 指到放着 config/ 的目录）：${why}`); cleanup(); process.exit(2) }
  const view = C.bridgeView(C.loadIdentity({ file: IDENTITY }))
  const bad = view?.ok !== true ? `身份配置桥那边不认（bridgeView.why = ${view?.why}）：照 @mochi-fish/config 的 SCHEMA.md 改`
    : view.features?.teach !== true ? '身份配置里 bridge.features.teach 没开：面板的接口不会挂' : null
  if (bad !== null && !opt('--identity')) { console.error(bad); cleanup(); process.exit(2) }
  if (bad !== null) console.error(`提醒：${bad}`)
}

Object.assign(process.env, {
  DSH_HOME: DSH, DSH_FISH_HOME: FISHROOT, DSH_MEME_HOME: tmp, DSH_PROFILE: 'desktop',
  FISH_IDENTITY_FILE: IDENTITY, FISH_BRIDGE_TEST: '1', HOME, USERPROFILE: HOME,
})
const realInterval = globalThis.setInterval
globalThis.setInterval = () => 0 // 桥自己的定时器（主动找人、夜里、desk…）在预览里都不跑

// ---- 预览宿主 ----
const prompts = []
const sc = { prompt: async (req) => { prompts.push({ at: Date.now(), requestId: req.requestId, text: req.content?.[0]?.text ?? '' }) } }
const listeners = {}
const registered = new Map()
const routes = []
let current = null // 正在派发的请求：connection 怎么答看它的头
const mkPeer = (kind) => (kind === 'bad' ? {} : { principal: { kind: kind === 'aborted' ? 'owner' : kind }, signal: { aborted: kind === 'aborted' } })
const conn = {
  admit: ({ headers }) => {
    const m = String(headers?.['x-preview-admit'] ?? 'owner')
    if (m === 'throw') throw new Error('预览：admit 出错')
    if (m === '401') return { rejection: 401 }
    return { peer: mkPeer(m) }
  },
}
const inner = {
  webServer: { register: (o) => { routes.push(o); return () => { const i = routes.indexOf(o); if (i >= 0) routes.splice(i, 1) } } },
  effect: (fn) => fn(),
  get: (n) => (n === 'connection' && current?.headers?.['x-preview-conn'] !== 'none' ? conn : undefined),
}
const tools = { guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} }
const ctx = {
  tools,
  get: (n) => (n === 'sessionController' ? sc : undefined),
  on: (ev, fn) => { (listeners[ev] ??= []).push(fn) },
  effect: (fn) => fn(),
  logger: { warn: (m) => console.error('WARN', m), info: () => {}, debug: () => {} },
  inject: (deps, fn) => { if (deps.length === 1 && deps[0] === 'webServer') fn(inner) },
}
const mod = await import(pathToFileURL(pluginPath).href)
mod.apply(ctx, { identityFile: IDENTITY, stateDir: STATE, fishHome: FISH })
await (await import('../_lib/attach.mjs')).waitOnebotAttached(lib)
const { ChatBridge } = await import(pathToFileURL(join(lib, 'bridge.js')).href)
const b = new ChatBridge()
b.onSessionEvent()
const main = { session: { id: 'session-main', header: { cwd: FISH } } }
main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t), restrict: () => () => {} }, on: () => {} }
for (const fn of listeners['agent/created'] ?? []) fn({ agent: main })
let mid = 1
const say = (uid, nick, text) => b.processInbound({ kind: 'group', userId: String(uid), groupId: GROUP, chatId: `group:${GROUP}`, text, media: [], messageId: String(++mid), nickname: nick })
// 两种 im_send 写法都给：双语开着时桥认 text_zh_cn / text_ja_jp，关着时认 text
const imSend = (chat, zh, ja) => registered.get('im_send').execute({ chat, text: zh, text_zh_cn: zh, text_ja_jp: ja }, { agent: main })

const routeFor = (path) => routes.find((r) => r.kind === 'prefix' && (path === r.path || path.startsWith(r.path + '/') || path.startsWith(r.path + '?')))
const local = async (method, path, body) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/fish-bridge/teach${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.json()
}
// 种几条：开教学模式，群里有人说话，她交了三句（话都是编的）
const seed = async () => {
  await local('POST', '/mode', { on: true })
  await say(10002, '路人甲', '周末谁去爬山')
  await say(10003, '路人乙', '我去，顺便带上相机')
  await say(10002, '路人甲', `@${SELF} 大肥鱼一起吗`)
  await imSend(`qq:group:${GROUP}`, '好呀，不过我大概只能爬到半山腰', '行きたい、でも半分までかも')
  await imSend(`qq:private:${OWNER}`, '你还在忙吗\n我把明天要带的东西列好了', 'まだ忙しい？')
  await imSend(`qq:group:${GROUP}`, '润：山顶风大，记得带外套', '上着を忘れずに')
}

const readJson = (req) => new Promise((resolve) => {
  let data = ''
  req.on('data', (c) => { data += c })
  req.on('end', () => { try { resolve(JSON.parse(data || '{}')) } catch { resolve({}) } })
})
const sendJson = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj, null, 1)) }
const PAGE = join(HERE, 'page.html')
const CLIENT = join(PKG, 'ui', 'client.js')
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const route = routeFor(url.pathname)
  if (route) {
    if (route.auth !== 'required') return sendJson(res, 500, { ok: false, error: '预览宿主只派发写明 auth: \'required\' 的路由' })
    const how = String(req.headers['x-preview-peer'] ?? 'owner')
    current = req
    try {
      return how === 'none' ? await route.handler(req, res) : await route.handler(req, res, mkPeer(how))
    } finally { current = null }
  }
  if (url.pathname === '/client.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }); return res.end(readFileSync(CLIENT, 'utf8')) }
  if (url.pathname === '/debug') {
    let pairs = ''
    try { pairs = readFileSync(join(FISH, '表达对照.md'), 'utf8') } catch { /* 还没有 */ }
    return sendJson(res, 200, { sent: b.sent, prompts, pairs, routes: routes.map((r) => ({ kind: r.kind, path: r.path, auth: r.auth ?? null })) })
  }
  if (url.pathname === '/debug/im_review' && req.method === 'POST') {
    const tool = registered.get('im_review')
    if (!tool) return sendJson(res, 404, { ok: false, error: '桥没给她 im_review' })
    return sendJson(res, 200, await tool.execute(await readJson(req), { agent: main }))
  }
  if (url.pathname === '/debug/im_send' && req.method === 'POST') {
    const a = await readJson(req)
    return sendJson(res, 200, await imSend(a.chat, a.zh, a.ja ?? 'テスト'))
  }
  // 测试用：好好退出（删掉临时目录）。Windows 上结束子进程不走信号处理，只能这样
  if (url.pathname === '/debug/quit' && req.method === 'POST') { sendJson(res, 200, { ok: true }); setImmediate(stop); return }
  if (url.pathname === '/' || url.pathname === '/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(readFileSync(PAGE, 'utf8')) }
  res.writeHead(404); res.end('not found')
})
const stop = () => { try { server.close() } catch { /* 已经关了 */ } cleanup(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('exit', () => { cleanup() })
server.listen(PORT, '127.0.0.1', async () => {
  const port = server.address().port
  console.error(`审批面板预览：http://127.0.0.1:${port}/（桥的拷贝在临时目录里，退出时删掉）`)
  if (!argv.includes('--no-seed')) await seed()
  console.log(`READY ${port}`)
})
realInterval(() => {}, 1 << 30) // 留着进程
