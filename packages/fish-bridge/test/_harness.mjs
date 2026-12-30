// 测试的假宿主：把 dist/fish-bridge.mjs 拷进临时目录，当插件装进一个只有几样钩子的假 DSH，号码、名字、路径全是编的。
// 只碰系统临时目录里自己建的那个目录；不出网（fetch 换成抛错）；不碰真的 DSH、QQ、证据账。
// 进程级的环境变量（DSH_HOME、FISH_BRIDGE_TEST 这些）桥在第一次 apply 时读一次，所以每次 mount 都拷一份新的桥（新的模块实例）。
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const PKG = resolve(HERE, '..')
export const DIST = process.env.FISH_BRIDGE_FILE ? resolve(process.env.FISH_BRIDGE_FILE) : join(PKG, 'dist', 'fish-bridge.mjs')

// 编的号（都在 fish-sessionless 的 tools/privacy-scan/fake-ids.json 登记的号段里）
export const OWNER = '10001' // 主人
export const GUEST = '10002' // 群友
export const SELF = '20000' // 她
export const GROUP = '20000001'
export const GROUP2 = '20000002'
export const LABEL = '兔' // 测试里主人的叫法
export const MAIN_SESSION = 'session-main'

// ---- 断言 ----
let pass = 0
let fail = 0
export const ok = (cond, msg) => {
  console.log((cond ? 'PASS ' : 'FAIL ') + msg)
  if (cond) pass += 1
  else fail += 1
}
export const done = (tmp) => {
  console.log(`-- pass ${pass} fail ${fail} --`)
  if (tmp !== undefined && process.env.FISH_BRIDGE_TEST_KEEP !== '1') { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 留着也无妨 */ } }
  process.exit(fail === 0 ? 0 : 1)
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms
  for (;;) {
    let v
    try { v = await fn() } catch { v = undefined }
    if (v) return v
    if (Date.now() > end) return v
    await sleep(20)
  }
}

/** 系统临时目录里新建一个带记号的目录 */
export const scratch = (name) => mkdtempSync(join(tmpdir(), `fish-bridge-test-${name}-`))

// ---- 身份配置（schema 2） ----
let CONFIG = null
export const config = async () => (CONFIG ??= await import('@mochi-fish/config'))
export const identity = async ({ features = {}, label = LABEL, privateDirs = [], groups, extra = {} } = {}) => {
  const C = await config()
  const f = Object.fromEntries(C.BRIDGE_FEATURES.map((k) => [k, false]))
  return {
    schema: 2,
    owner: { displayName: label, ids: { qq: [OWNER] } },
    companion: { name: '大肥鱼', ids: { qq: [SELF] } },
    bridge: {
      profile: 'desktop',
      ownerLabel: { fallback: label },
      groups: groups ?? { allow: [GROUP, GROUP2], example: GROUP },
      privacy: { blockBridgeDir: true },
      privateDirs,
      features: { ...f, ...features },
      ...extra,
    },
  }
}

// ---- 假的 dsh-onebot-qq（桥只用到这几样；调用记在 globalThis.__fakeOnebot 上） ----
export const writeFakeOnebot = (dshHome, profile = 'desktop') => {
  const lib = join(dshHome, 'profiles', profile, 'node_modules', 'dsh-onebot-qq', 'lib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(dirname(lib), 'package.json'), JSON.stringify({ name: 'dsh-onebot-qq', version: '0.0.0-fake', type: 'module' }))
  writeFileSync(join(lib, 'bridge.js'), [
    'const rec = (globalThis.__fakeOnebot ??= { sent: [], fellBack: [], frames: [] })',
    'export class ChatBridge {',
    '  constructor (opts = {}) {',
    `    this.deps = { policy: { groupPolicy: 'allowlist', groupAllowFrom: opts.groups ?? [], adminUsers: opts.admins ?? [] }, connection: { selfId: opts.selfId ?? '0' } }`,
    '  }',
    '  onSessionEvent () {}',
    '  prefixTurn (chatId, text) { return text }',
    '  steerMessage (chatId, text) { rec.fellBack.push({ via: "steer", chatId, text }); return true }',
    '  async handleInbound (ev) { const x = rec.normalize?.(ev); if (x) await this.processInbound(x) }',
    '  async processInbound (x) { return rec.processInbound ? rec.processInbound.call(this, x) : x }',
    '  async dispatchFollowup (chatId, text, role) { rec.fellBack.push({ via: "dispatch", chatId, text, role }) }',
    '  async sendToChat (chatId, text) { rec.sent.push({ chatId, text }); return [1] }',
    '  async guardedConnectionCall () { return { messages: [] } }',
    '}',
  ].join('\n'))
  writeFileSync(join(lib, 'chat.js'), 'export function groupAllowed () { return true }\n')
  writeFileSync(join(lib, 'inbound.js'), 'export function normalizeOneBot11 (ev) { return globalThis.__fakeOnebot?.normalize?.(ev) ?? null }\n')
  writeFileSync(join(lib, 'connection.js'), [
    'const rec = (globalThis.__fakeOnebot ??= { sent: [], fellBack: [], frames: [] })',
    'export class OneBotConnection {',
    '  onFrame (data) { rec.frames.push(typeof data === "string" ? data : data.toString()) }',
    '}',
  ].join('\n'))
  return lib
}

/**
 * 装一份桥。opts：
 *   name          临时目录名里的记号
 *   identity      身份配置对象（写成文件、经插件配置 identityFile 交给桥）；null = 不给
 *   test          true（缺省）= FISH_BRIDGE_TEST=1（测试副本：状态写在桥旁边）
 *   config        插件配置（apply 的第二个参数）；缺省 { identityFile }（有身份时）
 *   bridgeAt      桥拷到哪儿（相对临时目录）；缺省 bridge/fish-bridge.mjs
 *   onebot        写不写假 onebot（缺省写）
 *   webServer     给 ctx.inject(['webServer']) 的东西（缺省不给）
 *   connection    ctx.get('connection') 回什么
 *   env           再加的环境变量
 *   homeJson      false = 不写 dsh-fish 的 home.json（她还没有会话）
 *   profileContext、agents  ctx.get 这两样回什么（缺省没有）
 *   hostTools     宿主里有的工具名（数组）：她会话上的 restrict 就真的藏、真的能撤，藏了的不在 view 里（缺省 restrict 只记下来）
 */
export async function mount (opts = {}) {
  const tmp = opts.tmp ?? scratch(opts.name ?? 'm')
  const home = join(tmp, 'home')
  const dsh = join(tmp, 'dsh')
  const fishRoot = join(tmp, 'fish')
  const fishHome = join(fishRoot, 'home')
  for (const d of [home, dsh, fishHome, join(dsh, 'media', 'onebot'), join(tmp, 'localappdata')]) mkdirSync(d, { recursive: true })
  if (opts.homeJson !== false) writeFileSync(join(fishRoot, 'home.json'), JSON.stringify({ sessionId: MAIN_SESSION }))
  writeFileSync(join(fishHome, '她的身份.md'), '编的身份\n')
  if (opts.onebot !== false) writeFakeOnebot(dsh)

  const bridgeFile = join(tmp, ...(opts.bridgeAt ?? 'bridge/fish-bridge.mjs').split('/'))
  mkdirSync(dirname(bridgeFile), { recursive: true })
  copyFileSync(DIST, bridgeFile)

  let identityFile = null
  if (opts.identity !== undefined && opts.identity !== null) {
    identityFile = join(tmp, 'identity.json')
    writeFileSync(identityFile, JSON.stringify(opts.identity, null, 2))
  }
  for (const k of ['FISH_IDENTITY_FILE', 'FISH_LEDGER_DIR', 'FISH_LEDGER_TEST', 'DSH_PROFILE', 'LOCAL_BRIDGE_IDENTITY']) delete process.env[k]
  Object.assign(process.env, {
    DSH_HOME: dsh, DSH_FISH_HOME: fishRoot, DSH_MEME_HOME: tmp, USERPROFILE: home, HOME: home, LOCALAPPDATA: join(tmp, 'localappdata'),
    FISH_TOMBSTONES_DIR: join(tmp, 'tombstones'),
  })
  if (opts.test === false) delete process.env.FISH_BRIDGE_TEST
  else process.env.FISH_BRIDGE_TEST = '1'
  Object.assign(process.env, opts.env ?? {})
  globalThis.fetch = async () => { throw new TypeError('fish-bridge test: no network') }

  // ---- 假宿主 ----
  const listeners = {}
  const guards = []
  const registered = new Map() // 她会话上注册的工具
  const restricted = []
  const prompts = []
  const visible = new Map([
    ['qq_history', { description: 'qq_history' }],
    ['search_context', { description: 'search_context', parameters: { properties: { around: { type: 'string' } } } }],
    ['decompress', { description: 'decompress' }],
    ['her_recall', { description: 'her_recall' }],
    ['read_image', { description: 'read_image' }],
    ['web_fetch', { description: 'web_fetch' }],
    ...(opts.hostTools ?? []).map((n) => [n, { description: n }]),
  ])
  /** 会藏、会撤的那种工具表：names 是宿主里有的；藏或撤都照宿主那样广播 tools/change */
  const liveTools = (into, names) => {
    const layers = new Set()
    const seen = () => new Map([...names].filter((n) => ![...layers].some((l) => l.includes(n))).map((n) => [n, { name: n }]).concat([...into].map(([n, t]) => [n, t])))
    const changed = () => { for (const fn of [...(listeners['tools/change'] ?? [])]) fn() }
    return {
      guard: () => () => {},
      restrict: ({ deny }) => { const l = [...deny]; layers.add(l); restricted.push({ deny }); changed(); return () => { if (layers.delete(l)) changed() } },
      getAll: () => [...seen()].map(([name, t]) => ({ ...t, name })),
      get: (n) => seen().get(n),
      register: (t) => {
        if (into.has(t.name)) throw new Error(`已经有 ${t.name} 了`)
        into.set(t.name, t)
        return () => { if (into.get(t.name) === t) into.delete(t.name) }
      },
    }
  }
  const mkTools = (into) => ({
    guard: (fn) => { guards.push(fn); return () => {} },
    restrict: (x) => { restricted.push(x); return () => {} },
    view: () => ({ visible, restrictableNames: new Set() }),
    get: (n) => visible.get(n),
    register: (t) => { if (into && t?.name) into.set(t.name, t); return () => { if (into && into.get(t?.name) === t) into.delete(t.name) } },
  })
  const sc = {
    prompt: async (req) => { prompts.push(req) },
    create: async () => ({ sessionId: 'session-helper' }),
    rename: async () => {},
    selectModel: async () => {},
  }
  const reg = { create: async () => ({ id: 'ws-helper' }), get: () => ({ sessionIds: [] }), archivedSessionIds: [] }
  let llmStream = null
  const logs = [] // 桥写进宿主日志的：{ level, text }
  const effects = []
  const bareCtx = {
    [Symbol.for('cordis.root')]: {}, // 同一个宿主里每个插件的 ctx 都带着同一个根
    tools: mkTools(null),
    get: (n) => (n === 'sessionController' ? sc : n === 'workspaceRegistry' ? reg : n === 'connection' ? opts.connection : n === 'profileContext' ? opts.profileContext : n === 'agents' ? opts.agents : undefined),
    on: (ev, fn, o) => { const a = (listeners[ev] ??= []); if (o?.prepend) a.unshift(fn); else a.push(fn) },
    emit: (ev, ...args) => { for (const fn of [...(listeners[ev] ?? [])]) fn(...args) },
    effect: (fn) => { const off = fn(); if (typeof off === 'function') effects.push(off); return off },
    logger: { warn: (t) => { logs.push({ level: 'warn', text: String(t) }) }, info: (t) => { logs.push({ level: 'info', text: String(t) }) } },
    inject: (deps, fn) => {
      if (deps?.[0] === 'llm') return fn({ on: (ev, f) => { if (ev === 'llm/stream') llmStream = f }, llm: { stream: (o) => o } })
      if (deps?.[0] === 'webServer') {
        if (opts.webServer !== undefined) return fn(opts.webServer)
        ;(pendingInject.webServer ??= []).push(fn) // 服务晚到：provide() 时再交
      }
      return undefined
    },
  }
  // 真宿主的 ctx 上，没声明 inject 的名字一读就抛
  const ctx = new Proxy(bareCtx, {
    get (t, p, r) {
      if (typeof p === 'string' && !(p in t)) throw new Error(`cannot get property "${p}" without inject`)
      return Reflect.get(t, p, r)
    },
  })
  const pendingInject = {}
  /** 服务晚到（比桥晚加载的插件提供的）：这时才交给桥 inject 进来的回调 */
  const provide = (name, svc) => { const a = pendingInject[name] ?? []; pendingInject[name] = []; for (const fn of a) fn(svc) }
  /** 宿主卸载桥：后登记的先拆，监听和 guard 一起没了；她的会话还在。之后 mod.apply(ctx, 新配置) 就是改了插件配置重挂 */
  const unload = () => {
    for (const off of effects.splice(0).reverse()) off()
    for (const k of Object.keys(listeners)) delete listeners[k]
    guards.length = 0
  }
  const config = opts.config ?? (identityFile !== null ? { identityFile } : undefined)
  const origSetInterval = globalThis.setInterval
  globalThis.setInterval = () => ({ unref () {} }) // 桥自己的定时器不跑（测试里要的事件自己发）
  let mod
  try {
    mod = await import(pathToFileURL(bridgeFile).href + '?m=' + Date.now() + Math.random())
    if (typeof opts.beforeApply === 'function') await opts.beforeApply(ctx)
    mod.apply(ctx, config)
  } finally {
    globalThis.setInterval = origSetInterval
  }
  await sleep(60)
  const mainAgent = opts.agents?.main ?? { session: { id: MAIN_SESSION, header: { cwd: fishHome } }, ctx: { tools: Array.isArray(opts.hostTools) ? liveTools(registered, opts.hostTools) : mkTools(registered), on: () => {} } }
  for (const fn of listeners['agent/created'] ?? []) { try { fn({ agent: mainAgent }) } catch { /* 假宿主缺的不管 */ } }
  await sleep(30)

  const stateDir = (() => {
    const c = config?.stateDir
    if (typeof c === 'string' && c !== '') return c.startsWith('~') ? join(home, c.slice(2)) : c
    return opts.test === false ? join(dsh, 'fish-bridge') : dirname(bridgeFile)
  })()
  let seq = 0
  const emit = (type, data, agent = mainAgent) => {
    const ev = { type, seq: ++seq, time: Date.now(), data }
    for (const fn of listeners['session/event'] ?? []) fn(agent.session, ev)
  }
  const runGuards = (exec) => {
    const e = { agent: mainAgent, ...exec }
    for (const g of guards) {
      const r = g(e)
      if (r !== undefined) return r
    }
    return undefined
  }
  /** 一次工具调用：先走 tools/pre-execute（后注册的在外层），再走 guard；同一个 exec 对象（桥按它记解析结果） */
  const call = async (exec) => {
    const e = { agent: mainAgent, ...exec }
    const pre = listeners['tools/pre-execute'] ?? []
    const at = (i) => (i < 0 ? Promise.resolve({ kind: 'allow' }) : pre[i](e, () => at(i - 1)))
    const d = await at(pre.length - 1)
    if (d?.kind === 'deny' || d?.kind === 'cancel') return d
    for (const g of guards) {
      const r = g(e)
      if (r !== undefined) return r
    }
    return undefined
  }
  /** 桥 route() 送出的一条（sessionController.prompt 收到的）当成宿主开的一轮：turn/start + user/message（source 带 rpcId） */
  const deliver = (req, n) => {
    emit('turn/start', { turn: n })
    emit('user/message', { id: `u-${n}`, content: req.content, source: { kind: 'user', rpcId: req.requestId } })
  }
  const assemble = async (sections = []) => {
    let out = { sections: sections.map((s) => ({ ...s })), contexts: [], tools: [] }
    for (const fn of listeners['system-prompt/assemble'] ?? []) {
      const cur = out
      out = await fn({}, { agent: mainAgent }, async () => cur)
    }
    return out
  }
  const statusFile = join(stateDir, 'local-bridge.status.json')
  const readStatus = async () => {
    await assemble() // 拼一次系统提示：桥会把攒着的状态落盘
    return JSON.parse(readFileSync(statusFile, 'utf8'))
  }
  /** 主会话开一轮：kind 'owner-desk'（桌面打字）| { rpcId } | 自己给 source */
  const turn = (n, text, source) => {
    emit('turn/start', { turn: n })
    emit('user/message', { id: `u-${n}`, content: [{ type: 'text', text }], source })
  }
  const endTurn = (n) => emit('turn/end', { turn: n, reason: { kind: 'completed' } })
  const onebotLib = join(dsh, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq', 'lib')
  const ChatBridge = async () => (await import(pathToFileURL(join(onebotLib, 'bridge.js')).href)).ChatBridge
  return {
    tmp, home, dsh, fishRoot, fishHome, bridgeFile, stateDir, statusFile, identityFile, mod, ctx, listeners, guards, registered, restricted,
    prompts, mainAgent, emit, runGuards, call, deliver, provide, assemble, readStatus, turn, endTurn, onebotLib, ChatBridge, llmStream: () => llmStream,
    exists: (p) => existsSync(p), logs, unload, liveTools,
  }
}
