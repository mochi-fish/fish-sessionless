// 第 33 条（VRChat）公开版多出来的几样：功能开关 vrc、配置文件、身体命令只由配置给、叫法跟身份配置走；
// 还有工具的门（第 52 条，@mochi-fish/audience ≥ 1.4.4 认 vrc）在 vrc 工具上的判法。
// 全是假的：号是假号段的，叫法是「兔」，不起 VRChat、不起身体、不起动作服务器（进程列表用 node 回一个空表）。
// 用法：node case-vrc-public.mjs <桥副本> <临时目录>（test-bridge-suite.mjs 找得到 packages/fish-ledger 时自动给 FISH_LEDGER_PLUGIN、FISH_LEDGER_TEST=1）
//   要 FISH_BRIDGE_TEST=1；@mochi-fish/* 要解析得到（桥 import 的那几个）。
//   FISH_LEDGER_PLUGIN=<@mochi-fish/fish-ledger 的 index.mjs 的绝对路径>：门那一段再多跑一遍「插件 + 桥」（插件在 tools/pre-execute 里先判，桥在 guard 里兜底）；不给就只跑桥自己判的那一遍。
//   装着的 audience 不是 1.4.4 时，门那一段只断言第 33 条启动时的自核（status.vrc.gate 是 audience-old、日志里有一句），
//   别的判定、status、日志照实打成 NOTE 行（看没认 vrc 的版本会怎样）。
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [bridgeSrc, tmp] = process.argv.slice(2)
if (process.env.FISH_BRIDGE_TEST !== '1') throw new Error('要 FISH_BRIDGE_TEST=1')
rmSync(tmp, { recursive: true, force: true })
const node = process.execPath
globalThis.setInterval = () => 0 // 这里只看接不接、拒的话、门的判定，不跑定时的检查
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) process.exitCode = 1 }
const note = (msg) => console.log('NOTE ' + msg)
const VALID = { mode: 'attach', procList: [node, '-e', 'process.stdout.write("[]")'], body: [node, '-e', '0'], motionServer: { start: null } }
const AUD = await import('@mochi-fish/audience') // 和桥 import 的是同一份
const V144 = Array.isArray(AUD.AUDIENCE_KINDS) && AUD.AUDIENCE_KINDS.includes('vrc')
const PLUGIN = process.env.FISH_LEDGER_PLUGIN ?? ''
const VERDICTS = Symbol.for('fish-ledger/gate-verdicts')
const PLUGIN_TEST = Symbol.for('fish-ledger/test')

let seq = 0
/** 起一份新的桥（每次一个新目录、一份新的身份配置），拿到她会话里注册的工具、guard、拒的话要用的几样。gate：门的档位（写进账本根的 gate.json）；plugin：同一个假宿主里再装上证据账插件 */
const mount = async ({ features = { vrc: true }, label = '兔', config = VALID, gate = null, plugin = false } = {}) => {
  const d = join(tmp, `c${++seq}`)
  const dsh = join(d, 'dsh')
  const fishRoot = join(d, 'fish')
  for (const x of [join(d, 'bridge'), join(fishRoot, 'home'), join(dsh, 'media', 'onebot')]) mkdirSync(x, { recursive: true })
  writeFileSync(join(fishRoot, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
  if (config !== null) {
    mkdirSync(join(dsh, 'vrchat'), { recursive: true })
    writeFileSync(join(dsh, 'vrchat', 'config.json'), typeof config === 'string' ? config : JSON.stringify(config))
  }
  let ledgerRoot = null
  if (gate !== null) {
    ledgerRoot = join(d, 'ledger')
    mkdirSync(ledgerRoot, { recursive: true })
    writeFileSync(join(ledgerRoot, 'gate.json'), JSON.stringify({ schema: 1, mode: gate, allowTools: ['acp_status'] }))
  }
  const owner = { ids: { qq: ['10051'] } }
  if (label !== null) owner.displayName = label
  const id = { schema: 2, owner, companion: { name: '大肥鱼', ids: { qq: ['10059'] } }, bridge: { profile: 'desktop', ownerLabel: { fallback: '主人' }, features: { bilingual: true, ...features } } }
  if (ledgerRoot !== null) id.ledgerRoot = ledgerRoot // 桥和插件按同一份身份配置定根
  const idFile = join(d, 'identity.json')
  writeFileSync(idFile, JSON.stringify(id))
  const br = join(d, 'bridge', 'fish-bridge.mjs')
  copyFileSync(bridgeSrc, br)
  process.env.FISH_IDENTITY_FILE = idFile
  process.env.DSH_HOME = dsh
  process.env.DSH_FISH_HOME = fishRoot
  const l = {}
  const warns = []
  const registered = new Map()
  const guards = []
  const effects = []
  const tools = {
    guard: (fn) => { guards.push(fn); return () => {} },
    restrict: () => () => {},
    view: () => ({ visible: new Map(), restrictableNames: new Set() }),
    get: (n) => registered.get(n), // 她看得到的工具（门第 2 步看这个：看不到的名字不判）
    register: () => () => {},
  }
  const sc = { prompt: async () => {} }
  const ctx = {
    tools,
    get: (n) => (n === 'sessionController' ? sc : undefined),
    on: (ev, fn, opts) => { const a = (l[ev] ??= []); if (opts?.prepend) a.unshift(fn); else a.push(fn); return () => {} },
    effect: (fn) => effects.push(fn()),
    logger: { warn: (m) => warns.push(String(m)), info: () => {} },
  }
  const mod = await import(pathToFileURL(br).href + '?t=' + seq)
  mod.apply(ctx)
  let plug = null
  if (plugin) {
    globalThis[PLUGIN_TEST] = { peek: (api) => { plug = api } }
    const pm = await import(pathToFileURL(PLUGIN).href + '?t=' + seq)
    pm.apply(ctx, { identityFile: idFile })
    for (let i = 0; i < 60 && !(plug !== null && plug.status()?.state === 'on'); i++) await sleep(50) // audience 是异步载的
  }
  const main = { session: { id: 'session-main', header: { cwd: join(fishRoot, 'home') } } }
  main.ctx = { tools: { ...tools, register: (t) => registered.set(t.name, t) }, on: () => {} }
  for (const fn of l['agent/created'] ?? []) fn({ agent: main })
  let eseq = 0
  const emit = (type, data) => {
    const ev = { type, seq: ++eseq, time: Date.now(), data }
    for (const fn of l['session/event'] ?? []) fn(main.session, ev)
  }
  emit('turn/start')
  let turnN = 0
  /** 结束上一轮、开新的一轮，这一轮进来几条消息（[正文, requestId]） */
  const turn = async (...msgs) => {
    emit('turn/end', { turn: turnN, reason: { kind: 'completed' } })
    await sleep(15) // 桥按毫秒比「这一轮开始以前」：上一轮结束和下一轮开始别落在同一毫秒
    turnN += 1
    emit('turn/start', { turn: turnN })
    for (const [i, [text, rpcId]] of msgs.entries()) emit('user/message', { id: `u${turnN}-${i}`, content: [{ type: 'text', text }], source: { kind: 'user', rpcId } })
  }
  let callSeq = 0
  /** 她调一次 vrc：插件装着就先走 tools/pre-execute 整条链（最里面放行），再走 guard。回插件的决定、桥 guard 的结果、插件留的判定 */
  const call = async (args) => {
    const exec = { name: 'vrc', arguments: args, agent: main, callId: `call-${++callSeq}` }
    let pre = null
    if (plugin) {
      const arr = [...(l['tools/pre-execute'] ?? [])]
      let i = 0
      const next = async () => (i < arr.length ? arr[i++](exec, next) : { kind: 'allow' })
      pre = await next()
    }
    let g
    for (const fn of guards) { g = fn(exec); if (g !== undefined) break }
    const pv = globalThis[VERDICTS] instanceof WeakMap ? globalThis[VERDICTS].get(exec) ?? null : null
    return { pre, g, pv }
  }
  const status = () => { try { return JSON.parse(readFileSync(join(d, 'bridge', 'local-bridge.status.json'), 'utf8')) } catch { return null } }
  const stop = () => { for (const e of effects) if (typeof e === 'function') try { e() } catch { /* 关过了 */ } }
  return { registered, warns, status, stop, emit, main, turn, call, plug: () => plug, ledgerRoot }
}

// ---- 开关关着：配置文件在也不接 ----
{
  const m = await mount({ features: { vrc: false } })
  ok(!m.registered.has('vrc'), 'p1) 开关关着、配置文件在：没有 vrc 工具')
  ok(m.status() !== null && m.status().vrc === undefined, 'p2) 开关关着：status 里没有 vrc')
  const r = await m.registered.get('im_send')?.execute({ chat: 'vrc:chatbox', text_ja_jp: 'x', text_zh_cn: '嗨' }, { agent: m.main })
  ok(r !== undefined && r.ok === false && !m.warns.some((w) => w.includes('VRChat')), `p3) 开关关着：没有 vrc 渠道，日志里也不提 VRChat（${r?.message}）`)
  m.stop()
}
// ---- 开关开着、没有配置文件：不接，说明原因 ----
{
  const m = await mount({ config: null })
  ok(!m.registered.has('vrc'), 'p4) 开关开着、没有配置文件：没有 vrc 工具')
  const v = m.status()?.vrc
  ok(v?.wired === false && v?.why === 'no-config' && v?.state === 'off', `p5) status 里写着为什么没接（${JSON.stringify(v)}）`)
  ok(m.warns.some((w) => w.includes('vrchat/config.json') && w.includes('不接')), 'p6) 日志里说一句为什么没接')
  m.stop()
}
// ---- 配置里没写身体怎么起：工具在，join 拒，说明原因 ----
{
  const m = await mount({ config: { ...VALID, body: undefined } })
  const vrc = m.registered.get('vrc')
  ok(vrc !== undefined, 'p7) 配置文件在：有 vrc 工具（改好配置不用重启）')
  ok(m.status()?.vrc?.config === 'invalid' && m.warns.some((w) => w.includes('body')), 'p8) 启动时就记下配置有问题（status、日志）')
  const r = await vrc.execute({ action: 'join' })
  ok(!r.ok && r.message.includes('body') && r.message.includes('另外装') && !/[A-Za-z]:[\\/]|\/home\/|\.venv|vrc-motion/.test(r.message), `p9) join 拒：说没写身体怎么起，不带本机路径（${r.message}）`)
  m.stop()
}
// ---- 配置读不出来：报错原文（可能带路径、配置里的字）不转给她 ----
{
  const m = await mount({ config: '{ "body": ["/opt/secret-body/run", ' })
  const r = await m.registered.get('vrc').execute({ action: 'join' })
  ok(!r.ok && r.message.includes('读不出来') && r.message.includes('不是合法的 JSON') && !r.message.includes('secret'), `p10) 配置不是合法的 JSON：照实说，不带配置里的字（${r.message}）`)
  m.stop()
}
// ---- 叫法跟身份配置走 ----
{
  const m = await mount()
  const vrc = m.registered.get('vrc')
  const OLD_LABELS = new RegExp(`[${String.fromCharCode(0x732b)}${String.fromCharCode(0x4ed6)}]`) // 私有版写死过的叫法、代称
  ok(vrc.description.includes('借兔的号') && vrc.description.includes('署的是兔的号') && !OLD_LABELS.test(vrc.description) && vrc.description.length < 600, `p11) 说明里是配置的叫法（${vrc.description.length} 字）`)
  const r = await vrc.execute({ action: 'join' })
  ok(!r.ok && r.message === '兔现在没开 VRChat', `p12) 拒的话里也是配置的叫法（${r.message}）`)
  m.emit('user/message', { source: { kind: 'user', rpcId: 'sys-im-qq-1-1-m' } })
  const r2 = await vrc.execute({ action: 'join' })
  ok(!r2.ok && r2.message === '这一轮不是兔或你自己引起的，先不接。', `p13) 别人引起的那一轮：不接（${r2.message}）`)
  m.stop()
}
{
  const m = await mount({ label: null })
  ok(m.registered.get('vrc')?.description.includes('借主人的号'), 'p14) 没写叫法：说明里用缺省的叫法')
  m.stop()
}
ok(!existsSync(join(tmp, 'c1', 'dsh', 'vrchat', 'body.log')), 'p15) 一个身体都没起')

// ---- 门（第 52 条）：enforce、带账本根 ----
// 几种轮的第一条消息照桥和 onebot 写的样子编（号都是假号段的）
const T0 = 1_764_200_000_000
const MSG = {
  group: ['（QQ 群 · qq:group:30001）\n10:01 阿明（QQ 20002，成员）在群里@了你：在吗', `sys-im-qq-${T0}-1-m`],
  guest: ['（QQ 私聊 · 阿明 · qq:private:20002）\n10:02 在吗', `sys-im-qq-${T0 + 1}-2-m`],
  vrc: ['（VRChat · vrc:chatbox）\n（「小林」进来了）', `sys-im-vrc-${T0 + 2}-3-m`],
  owner: ['（QQ 私聊 · 兔 · qq:private:10051）\n10:03 早', `sys-im-qq-${T0 + 3}-4-a`],
}
const ACTS = ['join', 'do', 'look', 'free', 'stop', 'leave']
const argsOf = (act) => (act === 'do' ? { action: 'do', motion: 'waves with the right hand' } : { action: act })
const bridgeDenied = (g) => g?.info?.name === AUD.GATE_INFO.name && g?.info?.code === AUD.GATE_CODES.bridge
const pluginDenied = (pre) => pre?.kind === 'deny' && pre?.info?.code === AUD.GATE_CODES.plugin
/** 一次调用的结果写成一个字：挡 / 放（插件装着时两层要说同一句，不然记成「不一」） */
const outcome = (r, withPlugin) => {
  const b = bridgeDenied(r.g)
  if (r.g !== undefined && !b) return `别的（${String(r.g?.reason ?? r.g).slice(0, 40)}）`
  if (!withPlugin) return b ? '挡' : '放'
  const p = pluginDenied(r.pre)
  if (r.pre?.kind !== 'deny' && r.pre?.kind !== 'allow') return `插件回了${String(r.pre?.kind)}`
  if (r.pv === null) return '插件没留判定'
  return p === b ? (b ? '挡' : '放') : `不一（插件${p ? '挡' : '放'}、桥${b ? '挡' : '放'}）`
}
const layers = [{ name: '桥自己判', plugin: false }]
if (PLUGIN !== '') layers.push({ name: '插件 + 桥', plugin: true })
else console.log('SKIP 没给 FISH_LEDGER_PLUGIN：门那一段只跑桥自己判的那一遍')
let gn = 0
const want = (cond, msg) => (V144 ? ok(cond, msg) : note(`${msg}：${cond ? '照 1.4.4 的判法' : '和 1.4.4 不同'}`))
for (const layer of layers) {
  const m = await mount({ gate: 'enforce', plugin: layer.plugin })
  const tag = `g${++gn}`
  const st0 = m.status()?.gate
  if (layer.plugin) {
    const ps = m.plug()?.status()
    want(ps?.state === 'on' && ps?.mode === 'enforce' && ps?.audience?.version === AUD.AUDIENCE_VERSION && ps?.selfTest === 'ok',
      `${tag}a) 插件的门起来了：on、enforce、audience ${ps?.audience?.version}、自检 ${ps?.selfTest}、根 ${ps?.root}`)
  }
  want(st0?.mode === 'enforce' && st0?.root === 'env' && st0?.audience?.version === AUD.AUDIENCE_VERSION && st0?.selfTest === 'ok',
    `${tag}b) [${layer.name}] 桥的门：${st0?.mode}、根 ${st0?.root}、audience ${st0?.audience?.version}（ok ${st0?.audience?.ok}）、自检 ${st0?.selfTest}`)
  // 启动时第 33 条自己核：门的 audience 认不认 vrc（status.vrc.gate、不认时日志里一句）。这一条在哪个版本上都断言
  const vg = m.status()?.vrc?.gate
  const oldWarn = m.warns.filter((w) => w.includes('不认 vrc'))
  if (V144) ok(vg === 'ok' && oldWarn.length === 0, `${tag}n) [${layer.name}] audience ${AUD.AUDIENCE_VERSION} 认 vrc：status.vrc.gate ${vg}，日志里没有「不认 vrc」那句`)
  else ok(vg === 'audience-old' && oldWarn.length === 1 && oldWarn[0].includes(AUD.AUDIENCE_VERSION) && oldWarn[0].includes('1.4.4'), `${tag}n) [${layer.name}] audience ${AUD.AUDIENCE_VERSION} 不认 vrc：status.vrc.gate ${vg}，日志里有一句（${oldWarn.length} 条）：${(oldWarn[0] ?? '').slice(0, 160)}`)
  const table = {}
  for (const kind of ['group', 'guest', 'vrc', 'owner']) {
    await m.turn(MSG[kind])
    table[kind] = {}
    for (const act of ACTS) table[kind][act] = outcome(await m.call(argsOf(act)), layer.plugin)
  }
  await m.turn(MSG.vrc, MSG.group) // 同一轮里 VRChat 送来的和群里的都有
  table.mixed = {}
  for (const act of ACTS) table.mixed[act] = outcome(await m.call(argsOf(act)), layer.plugin)
  const row = (kind) => ACTS.map((a) => `${a} ${table[kind][a]}`).join('，')
  const all = (kind, acts, w) => acts.every((a) => table[kind][a] === w)
  want(all('group', ['join', 'do', 'look'], '挡') && all('group', ['free', 'stop', 'leave'], '放'), `${tag}c) [${layer.name}] 群轮：${row('group')}`)
  want(all('guest', ['join', 'do', 'look'], '挡') && all('guest', ['free', 'stop', 'leave'], '放'), `${tag}d) [${layer.name}] 来客轮：${row('guest')}`)
  want(all('vrc', ACTS, '放'), `${tag}e) [${layer.name}] VRChat 送来的那一轮：${row('vrc')}`)
  want(all('mixed', ['join', 'do', 'look'], '挡') && all('mixed', ['free', 'stop', 'leave'], '放'), `${tag}f) [${layer.name}] VRChat 和群混在一轮：${row('mixed')}`)
  want(all('owner', ACTS, '放'), `${tag}g) [${layer.name}] 主人的轮（不受门管）：${row('owner')}`)
  // action 写错：没有、不是字符串、别的词、大小写不同、带空白都拒（原样比）；VRChat 那一轮里也一样
  await m.turn(MSG.vrc)
  const bad = [{}, { action: 1 }, { action: null }, { action: 'dance' }, { action: 'Do' }, { action: ' free' }, { action: 'FREE' }]
  const badOut = []
  for (const a of bad) badOut.push(outcome(await m.call(a), layer.plugin))
  want(badOut.every((x) => x === '挡'), `${tag}h) [${layer.name}] VRChat 那一轮里 action 写错一律挡：${badOut.join('，')}`)
  await m.turn(MSG.group)
  const badG = []
  for (const a of [{}, { action: 'Free' }, { action: 'leave ' }]) badG.push(outcome(await m.call(a), layer.plugin))
  want(badG.every((x) => x === '挡'), `${tag}i) [${layer.name}] 群轮里写错的交还也挡（原样比，不替她改写）：${badG.join('，')}`)
  m.emit('turn/end', { turn: 99, reason: { kind: 'completed' } }) // 桥在她主会话 turn/end 时当场把 status 落盘（第 58 条 mainTurnEnd；没有这一处的桥，下面 j、k 读到的是启动时那份）
  await sleep(20)
  const st = m.status()?.gate
  const byRule = st?.byRule ?? {}
  const rules = Object.keys(byRule).filter((k) => k.startsWith('vrc:') || k === 'table-miss').sort().map((k) => `${k}×${byRule[k]}`).join('，')
  want(st !== undefined && (st.tableMiss?.vrc ?? 0) === 0 && st.byKind?.vrc >= 1 && byRule['vrc:vrc-release'] > 0 && byRule['vrc:vrc-round'] > 0 && byRule['vrc:not-vrc-round'] > 0 && st.ownerMisblock === 0 && st.internalErrors === 0,
    `${tag}j) [${layer.name}] status.gate：byKind.vrc ${st?.byKind?.vrc}、tableMiss ${JSON.stringify(st?.tableMiss)}、规则 ${rules}、denied ${st?.denied}、noVerdict ${st?.noVerdict}、fallbackDenied ${st?.fallbackDenied}、disagree ${st?.disagree}、误挡主人 ${st?.ownerMisblock}、内部错 ${st?.internalErrors}`)
  if (layer.plugin) {
    const ps = m.plug()?.status()
    const pr = Object.keys(ps?.byRule ?? {}).filter((k) => k.startsWith('vrc:') || k === 'table-miss').sort().map((k) => `${k}×${ps.byRule[k]}`).join('，')
    want((ps?.tableMiss?.vrc ?? 0) === 0 && ps?.byKind?.vrc >= 1 && ps?.ownerMisblock === 0 && ps?.internalErrors === 0,
      `${tag}k) 插件的 status：byKind.vrc ${ps?.byKind?.vrc}、tableMiss ${JSON.stringify(ps?.tableMiss)}、规则 ${pr}、denied ${ps?.denied}、误挡主人 ${ps?.ownerMisblock}、内部错 ${ps?.internalErrors}`)
  } else {
    want(st?.noVerdict > 0 && st?.fallbackDenied > 0, `${tag}k) 没装插件：判定都是桥自己下的（noVerdict ${st?.noVerdict}，其中挡 ${st?.fallbackDenied}）`)
  }
  const gw = m.warns.filter((w) => /门|audience|第 52 条|gate/i.test(w))
  const short = (w) => w.split(/：|: /)[0].replace(/[A-Za-z]:[\\/][^\s'"]*|\/[^\s'"]*\//g, '<路径>').slice(0, 80) // 只留开头那句，不打印路径
  if (V144) ok(gw.length === 0, `${tag}l) [${layer.name}] 日志里没有门的警告（${gw.length} 条）`)
  else note(`${tag}l) [${layer.name}] 日志里门相关的警告 ${gw.length} 条${gw.length > 0 ? `：${gw.map(short).join(' | ')}` : ''}；警告一共 ${m.warns.length} 条${m.warns.length > 0 ? `：${m.warns.map(short).join(' | ')}` : ''}`)
  if (!V144) note(`${tag}m) [${layer.name}] status.gate 别的几样：audience ${JSON.stringify(st?.audience)}、selfTest ${st?.selfTest}、uncertain ${st?.uncertain}、uncertainKinds ${JSON.stringify(st?.uncertainKinds)}、byKind ${JSON.stringify(st?.byKind)}、state ${st?.state}、effective ${st?.effective}`)
  m.stop()
}
if (!V144) note(`门那一段装的是 audience ${AUD.AUDIENCE_VERSION}，没断言，只记了上面的 NOTE`)
process.exit()
