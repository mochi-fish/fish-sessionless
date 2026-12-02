#!/usr/bin/env node
// golden-request / run-one：把一份桥的拷贝当插件装进假宿主，拿一份编的历史过它的 llm/stream（请求期改写），把送出去的请求记成 JSON。
//
// 用法：node run-one.mjs <桥文件> <输出 json> [--identity <身份配置>] [--allow-installed]
//   <桥文件>      只读；跑的是拷进临时目录的那份。在 node_modules 或 .dsh/local-plugins 下面的（多半是装着在用的）不收，
//                 确实要拿它当输入加 --allow-installed（照样只读、只跑拷贝）。
//   <输出 json>   已经在的不覆盖；不许写在 node_modules 或 .dsh/local-plugins 下面。
//   --identity    给桥的身份配置（@mochi-fish/config 0.2.0 的 schema 2）。缺省现写一份编的：主人 10001、owner.displayName「兔」、
//                 bridge.ownerLabel.fullName「兔兔」，她 20000，群 20000001，可选功能全关。跑之前先用 @mochi-fish/config 核：
//                 缺省那份 bridgeView 必须 ok（不 ok 退 2）；--identity 给的那份照样跑，输出里 identity 记 ok 和 why。
//
// 依赖：桥 import @mochi-fish/*，拷贝在临时目录里解析不到，这里注册 ../_lib/deps.mjs 的钩子（FISH_DEPS_DIR → 仓库的 packages/）。
//
// 只用假数据：临时目录在系统临时目录下（名字 fish-bridge-golden-…，里面有记号文件），跑完就删；不读 ~/.dsh、不读任何人的文件；
// fetch 整个换成抛错（连回环也不放），只记下桥想连哪儿。输出里的临时目录一律换成 <TMP>，钟拨在一个固定的时刻，
// 所以同一份桥跑两遍，输出应该逐字节相同。
//
// 场景（id 的前缀就是类别）：
//   S1 / S2      她的会话、同一份历史发两次
//   S3 / S3b / S3c 历史长了一轮；收尾假调用先是最后一条、下一次后面多了一条
//   S4 / S4b     状态目录里放 local-bridge.context-hide.json（写 3 个 id），再删掉
//   S5 / S5b     provider 换成 anthropic
//   S6a/b/c      不像她的会话：历史太短；够长但没有一条带路由抬头；同一份后面来了第一条带抬头的
//   S7a/b/c      Mem 自动回忆：同一轮里、同一轮第二次、turn/end 之后（临时 profile 里放一份假的 nowledge 词表，见下面）
//   S8          长历史：连着的和零散的桌面打字夹在带抬头的消息中间
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { copyBridge, looksInstalled, makeScratch, normalizePaths, refuseInstalled } from '../_lib/scratch.mjs'
import { loadConfigPkg } from '../_lib/deps.mjs'

const USAGE = '用法：node run-one.mjs <桥文件> <输出 json> [--identity <身份配置>] [--allow-installed]'
const argv = process.argv.slice(2)
const positional = []
const opts = {}
for (let k = 0; k < argv.length; k++) {
  const a = argv[k]
  if (a === '--identity') { if (k + 1 >= argv.length) { console.error(USAGE); process.exit(2) } opts.identity = argv[++k] } else if (a === '--allow-installed') opts.allowInstalled = true
  else if (a === '-h' || a === '--help') { console.log(USAGE); process.exit(0) } else if (a.startsWith('--')) { console.error(`不认识的参数 ${a}\n${USAGE}`); process.exit(2) } else positional.push(a)
}
if (positional.length !== 2) { console.error(USAGE); process.exit(2) }
const SRC = resolve(positional[0])
const OUT = resolve(positional[1])
if (!existsSync(SRC)) { console.error(`桥文件不在：${SRC}`); process.exit(2) }
try { refuseInstalled(SRC, opts.allowInstalled === true) } catch (err) { console.error(err.message); process.exit(2) }
if (looksInstalled(OUT)) { console.error(`输出不许写在 node_modules 或 .dsh/local-plugins 下面：${OUT}`); process.exit(2) }
if (existsSync(OUT)) { console.error(`输出文件已经在了，不覆盖：${OUT}`); process.exit(2) }
if (opts.identity !== undefined && !existsSync(resolve(opts.identity))) { console.error(`身份配置不在：${opts.identity}`); process.exit(2) }

// ---- 钟：拨在 2030-01-01 12:00（UTC+8），每读一次走 1 毫秒（输出只跟代码路径有关，跟什么时候跑无关） ----
process.env.TZ = 'Asia/Shanghai'
const BASE_MS = Date.UTC(2030, 0, 1, 4, 0, 0)
let tick = 0
const RealDate = Date
class FakeDate extends RealDate {
  constructor (...args) { if (args.length === 0) super(BASE_MS + tick++); else super(...args) }
  static now () { return BASE_MS + tick++ }
}
globalThis.Date = FakeDate

// ---- 临时目录：桥的拷贝放在状态目录里（老写法「状态文件在桥旁边」和新写法 stateDir 都落在这里） ----
const { dir: tmp, cleanup } = makeScratch('fish-bridge-golden-')
let exitCode = 0
try {
  const STATE = join(tmp, 'state')
  mkdirSync(STATE, { recursive: true })
  const pluginPath = copyBridge(SRC, STATE, 'fish-bridge.mjs')
  const DSH = join(tmp, 'dsh'), FISHROOT = join(tmp, 'fish'), FISH = join(FISHROOT, 'home'), HOME = join(tmp, 'home')
  for (const d of [FISH, HOME, join(DSH, 'media', 'onebot')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(FISHROOT, 'home.json'), JSON.stringify({ sessionId: 'session-main' }))
  writeFileSync(join(DSH, 'media', 'onebot', 'chat-sessions.json'), '{}')
  // S7 要走「接回忆」那条路：桥的回忆词表是 apply 时从 profile 里装着的 nowledge 包现读 src/recall.js（读不到就一律不带回忆）。
  // 这里在临时 profile 里放一份假的，词表是编的小表（不是 nowledge 的原文），只要 S7 那句话对得上
  {
    const mem = join(DSH, 'profiles', 'desktop', 'node_modules', 'nowledge-mem-deepseek-harness')
    mkdirSync(join(mem, 'src'), { recursive: true })
    writeFileSync(join(mem, 'package.json'), JSON.stringify({ name: 'nowledge-mem-deepseek-harness', version: '0.0.0-golden', type: 'module' }) + '\n')
    writeFileSync(join(mem, 'src', 'recall.js'), "export const DEFAULT_PROMPT_RECALL_PATTERN = '记忆|之前'\n")
  }
  const OWNER = '10001', SELF = '20000', GROUP = '20000001'
  const IDENTITY = opts.identity !== undefined ? resolve(opts.identity) : join(tmp, 'identity.json')
  if (opts.identity === undefined) {
    writeFileSync(IDENTITY, JSON.stringify({
      schema: 2,
      owner: { displayName: '兔', ids: { qq: [OWNER] } },
      companion: { name: '大肥鱼', ids: { qq: [SELF] } },
      mainSession: { by: 'fish-home', file: join(FISHROOT, 'home.json') },
      bridge: { profile: 'desktop', ownerLabel: { fallback: '兔', fullName: '兔兔' }, groups: { allow: [GROUP], example: GROUP }, features: {} },
    }, null, 2) + '\n')
  }
  // 身份配置先核一遍（桥认不出就等于没有主人，golden 记下来的是另一条路）
  let identityView = { ok: null, why: 'no-config-package' }
  {
    const { mod: C, why } = await loadConfigPkg()
    if (C !== null) {
      const v = C.bridgeView(C.loadIdentity({ file: IDENTITY }))
      identityView = { ok: v?.ok === true, why: v?.ok === true ? null : String(v?.why ?? 'invalid') }
    } else identityView = { ok: null, why: 'no-config-package' } // 原因里有本机路径，不往输出里写
    if (opts.identity === undefined && identityView.ok === false) {
      throw Object.assign(new Error(`缺省身份配置桥那边不认（${identityView.why}）：照 @mochi-fish/config 的 SCHEMA.md 改 run-one.mjs`), { exit: 2 })
    }
  }
  Object.assign(process.env, {
    DSH_HOME: DSH, DSH_FISH_HOME: FISHROOT, DSH_MEME_HOME: tmp, DSH_PROFILE: 'desktop',
    FISH_IDENTITY_FILE: IDENTITY, FISH_BRIDGE_TEST: '1', HOME, USERPROFILE: HOME,
  })
  globalThis.setInterval = () => 0 // 桥自己的定时器在这里都不跑
  const fetchBlocked = []
  globalThis.fetch = async (input) => {
    try { const u = new URL(typeof input === 'string' ? input : (input?.url ?? String(input))); fetchBlocked.push(`${u.host}${u.pathname}`) } catch { fetchBlocked.push('?') }
    throw new TypeError('golden-request: no network')
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const stray = []
  process.on('unhandledRejection', (err) => { stray.push('unhandledRejection: ' + String(err?.message ?? err).slice(0, 200)) })
  process.on('uncaughtException', (err) => { stray.push('uncaughtException: ' + String(err?.message ?? err).slice(0, 200)) })

  // ---- 假宿主 ----
  const l = {}
  const streamHooks = []
  const sent = []
  const runStream = (options) => {
    const chain = [...streamHooks]
    const next = () => { const h = chain.shift(); return h ? h(options, next) : (sent.push(options), 'stream') }
    return next()
  }
  const llm = { stream: (options) => runStream(options) }
  const makeTools = () => ({ guard: () => () => {}, restrict: () => () => {}, view: () => ({ visible: new Map(), restrictableNames: new Set() }), get: () => undefined, register: () => () => {} })
  const ctx = {
    tools: makeTools(),
    get: () => undefined,
    on: (ev, fn, o) => { const arr = (l[ev] ??= []); if (o?.prepend) arr.unshift(fn); else arr.push(fn) },
    effect: (fn) => fn(),
    inject: (deps, cb) => { if (deps.includes('llm')) cb({ llm, on: (ev, fn, o) => { if (ev === 'llm/stream') { if (o?.prepend) streamHooks.unshift(fn); else streamHooks.push(fn) } } }) },
    logger: { warn: () => {}, info: () => {}, debug: () => {} },
  }
  const mod = await import(pathToFileURL(pluginPath).href)
  mod.apply(ctx, { identityFile: IDENTITY, stateDir: STATE, fishHome: FISH })
  await sleep(60)
  const her = { session: { id: 'session-main', header: { cwd: FISH } } }
  her.ctx = { tools: makeTools(), on: () => {} }
  for (const fn of l['agent/created'] ?? []) { try { fn({ agent: her }) } catch { /* 假宿主缺的东西不管 */ } }

  const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze) } return o }
  const send = (messages, { provider = 'deepseek-account', tools, toolHistory } = {}) => {
    const o = deepFreeze({ provider, model: 'm', sessionId: 'session-main', messages, ...(tools ? { tools } : {}), ...(toolHistory ? { toolHistory } : {}) })
    runStream(o)
    return sent.at(-1)
  }

  // ---- 编的历史：宿主存下来的原样（桥在请求期改写之前）。人、号、话全是编的 ----
  const T = (text) => ({ type: 'text', text })
  const QQ_EARLY = `（QQ 私聊 · 主人 · qq:private:${OWNER}）` // 早先落盘的抬头：那时还没定叫法，写的是缺省
  const QQ_NOW = `（QQ 私聊 · 兔 · qq:private:${OWNER}）` // 定了叫法以后落盘的抬头
  const DESK_AI = '（桌上的 AI（帮主人维护这套东西的，不是主人） · claude:desk）'
  let seq = 0
  const rpc = (ch, mark = 'a') => { seq += 1; return `sys-im-${ch}-${1893456000000 + seq}-${seq}-${mark}` }
  const routed = (id, text, ch = 'qq', mark = 'a') => ({ id, role: 'user', source: { kind: 'user', rpcId: rpc(ch, mark) }, content: [T(text)] })
  const desk = (id, text) => ({ id, role: 'user', source: { kind: 'user', rpcId: 'b1946ac9-' + id, clientTimeZone: 'Asia/Shanghai' }, content: [T(text)] })
  const asst = (id, ...content) => ({ id, role: 'assistant', content })
  const call = (id, name, args = '{}') => ({ type: 'tool-call', id, name, arguments: args })
  const res = (id, callId, text, isError = false) => ({ id, role: 'tool', toolCallId: callId, isError, content: [T(text)] })
  const sysPrompt = (id, text) => ({ id, role: 'system', source: { kind: 'system-prompt' }, content: [T(text)] })
  const dev = (id, name) => ({ id, role: 'developer', content: [{ type: 'tool-addition', toolName: name }] })
  const stsState = (n) => JSON.stringify({ screen: 'COMBAT', turn: n, hand: ['strike', 'defend', 'bash'], enemies: [{ id: 'jaw_worm', hp: 40 - n }], available_actions: ['play_card', 'end_turn'], pad: 'x'.repeat(200) })
  const say = (text) => `<user_message qq="${OWNER}">${text}</user_message>`

  const baseHistory = () => {
    seq = 0
    const m = []
    m.push(sysPrompt('sysprompt-1', '系统提示 第一份（会话开头）'))
    // 垫底：12 轮 QQ 私聊（落盘时就带着早先的抬头）
    for (let i = 1; i <= 12; i++) {
      m.push(routed(`filler-qq-${i}`, `${QQ_EARLY}\n${say(`垫底的话 ${i}`)}`))
      m.push(asst(`filler-a-${i}`, T(`垫底的回话 ${i}`)))
    }
    // 桌面打字（宿主存的是光秃秃一句，没有抬头）
    m.push(desk('desk-1', '我早弄完了'))
    m.push(asst('a-desk-1', T('嗯。')))
    m.push(desk('desk-2', '第二句，里面自己带一个他字：他是谁'))
    m.push(asst('a-desk-2', T('知道了。')))
    m.push({ id: 'desk-img-1', role: 'user', source: { kind: 'user', rpcId: 'b1946ac9-img1', clientTimeZone: 'Asia/Shanghai' }, content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }, T('看这个')] })
    m.push(asst('a-desk-3', T('看到了。')))
    m.push({ id: 'desk-imgonly-1', role: 'user', source: { kind: 'user', rpcId: 'b1946ac9-img2', clientTimeZone: 'Asia/Shanghai' }, content: [{ type: 'image', data: 'BBBB', mimeType: 'image/png' }] })
    m.push(asst('a-desk-4', T('这张也看到了。')))
    // QQ 私聊、群、戳一戳：route() 落盘时抬头已经写死
    m.push(routed('qq-priv-1', `${QQ_EARLY}\n${say('早')}`))
    m.push(asst('a-qq-1', call('c-im-1', 'im_send', `{"chat":"qq:private:${OWNER}","text":"早"}`)))
    m.push(res('r-im-1', 'c-im-1', '发出去了'))
    m.push(asst('a-qq-1b', T('回了。')))
    m.push(routed('qq-priv-2', `${QQ_EARLY}\n（主人戳了戳你）`))
    m.push(asst('a-qq-2', T('被戳了。')))
    m.push(routed('qq-priv-3', `${QQ_NOW}\n${say('定了叫法以后的一句')}`))
    m.push(asst('a-qq-3', T('收到。')))
    m.push(routed('qq-group-1', `（QQ 群「测试群」 · qq:group:${GROUP}）\n<group_recent>\n兔兔（主人）：今天好冷\n路人甲：是啊\n</group_recent>\n<user_message qq="10002">@你 在吗</user_message>`, 'qq', 'm'))
    m.push(asst('a-qq-4', T('在。')))
    m.push(routed('qq-group-2', `（QQ 群「测试群」 · qq:group:${GROUP}）\n<group_recent>\n兔兔（兔）：换了记号的一句\n</group_recent>\n<user_message qq="10003">@你 你好</user_message>`, 'qq', 'm'))
    m.push(asst('a-qq-5', T('你好。')))
    // 桌上的 AI 送来的话：抬头是落盘时写的
    m.push(routed('claude-1', `${DESK_AI}\n改动记录加了一行，有空看。`, 'claude', 'm'))
    m.push(asst('a-claude-1', T('看了。')))
    m.push(routed('claude-2', `${DESK_AI}\n第二条。`, 'claude', 'm'))
    m.push(asst('a-claude-2', T('好。')))
    // 我的世界公屏、帮手回话：也是落盘时写的
    m.push(routed('mc-1', '（MC 公屏 · mc:chat）\n<路人甲（Steve）> 来挖矿', 'mc'))
    m.push(asst('a-mc-1', T('来了。')))
    m.push({ id: 'helper-reply-1', role: 'user', source: { kind: 'user', rpcId: 'sys-helper-reply-1893456000001' }, content: [T('（帮手回话）\n装好了，要主人决定要不要重启。')] })
    m.push(asst('a-helper-1', T('知道了。')))
    // dsh-fish 的叫醒、时间快照
    m.push({ id: 'wake-1', role: 'user', source: { kind: 'fish-wake' }, content: [T(' ')] })
    m.push(asst('a-wake-1', T('醒了一下。')))
    m.push({ id: 'time-1', role: 'user', source: { kind: 'time-context', form: 'snapshot', sections: [] }, content: [T('Time sampled 2030-01-01T12:00:00+08:00')] })
    // qq_history 的结果（工具结果里的抬头也是落盘的）
    m.push(asst('a-hist-1', call('c-hist-1', 'qq_history', `{"chat":"qq:private:${OWNER}"}`)))
    m.push(res('r-hist-1', 'c-hist-1', '（兔兔，主人）最近 3 句：\n兔兔（主人）：早\n你：早\n兔兔（主人）：吃了吗'))
    m.push(asst('a-hist-1b', T('翻了一下。')))
    // 爬塔游戏：sts 工具结果 + 送进来的局面（四份；抬头是编的，不照哪一版桥的写法）
    m.push(routed('sts-push-1', `（爬塔对局 · sts:play）\n（新的一手）\n${stsState(1)}`, 'sts'))
    m.push(asst('a-sts-1', call('c-sts-1', 'sts', '{"action":"look"}')))
    m.push(res('sts-result-1', 'c-sts-1', stsState(2)))
    m.push(asst('a-sts-2', call('c-sts-2', 'sts', '{"action":"play_card","index":0}')))
    m.push(res('sts-result-2', 'c-sts-2', stsState(3)))
    m.push(routed('sts-push-2', `（爬塔对局 · sts:play）\n（新的一手）\n${stsState(4)}`, 'sts'))
    m.push(asst('a-sts-3', T('出了一张。')))
    // 收尾假调用：整步只有假调用、结果报错
    m.push(routed('qq-priv-4', `${QQ_EARLY}\n${say('再说一句')}`))
    m.push(asst('junk-call-1', { type: 'reasoning', text: 'End.' }, call('c-junk-1', 'acp tokens=')))
    m.push(res('junk-result-1', 'c-junk-1', 'Error: unknown tool', true))
    m.push(asst('a-junk-1', T('说完了。')))
    m.push(asst('junk-call-2', call('c-junk-2', 'compress', '{}')))
    m.push(res('junk-result-2', 'c-junk-2', 'Error: ranges required', true))
    m.push(asst('a-junk-2', T('嗯。')))
    // 历史中间的系统提示副本、工具增减
    m.push(sysPrompt('sysprompt-2', '系统提示 第二份（中途改过一次）'))
    m.push(dev('dev-1', 'her_dream'))
    m.push(asst('a-mid-1', T('（中间一步）')))
    // 已经写进历史的 Mem 回忆（两种 source 写法）和会话开头的上下文包
    m.push({ id: 'memrecall-1', role: 'user', source: { kind: 'plugin:nowledge-mem', form: 'recall' }, content: [T('Nowledge Mem recall for this DSH turn.\n1. 记下的事')] })
    m.push({ id: 'memrecall-2', role: 'user', source: { kind: 'plugin', plugin: 'nowledge-mem', form: 'recall' }, content: [T('Nowledge Mem recall for this DSH turn.\n2. 另一件事')] })
    m.push({ id: 'memsnap-1', role: 'user', source: { kind: 'plugin:nowledge-mem', form: 'snapshot' }, content: [T('Nowledge Mem context bundle')] })
    m.push(asst('a-mid-2', T('（又一步）')))
    m.push(sysPrompt('sysprompt-3', '系统提示 第三份（最新）'))
    m.push(dev('dev-2', 'qzone_read'))
    m.push(desk('desk-3', '最后一句桌面打字'))
    m.push(asst('a-last', T('好的。')))
    return m
  }

  // 工具定义：上游插件原文的样子（her_leave 照 dsh-fish lib/letter.js 的原句；别的造一个带锚点的）
  const def = (name, description, props = {}) => ({ name, description, parameters: { type: 'object', properties: props } })
  const toolDefs = () => {
    const baseline = [
      def('read', '读文件'),
      def('im_send', '把一句话发到某个聊天。'),
      def('her_leave', '留一句话给那个人。他不在的时候也留着，他回来会看到。想留就留，不想留就不用调；不用为了回应而留。', { text: { type: 'string', description: '要说给他听的那一句。写你自己的话，不要写成汇报。200 字以内。' } }),
      def('send_meme', '斗图：按情绪发表情包。情绪字典: 开心、难过、无语。氛围合适就主动发。', { tag: { type: 'string', description: '情绪' } }),
      def('learn_meme', '把图收进图库（插件原文）', { imageUrl: { type: 'string', description: '图片链接（插件原文）' } }),
      def('doubao_paint', '把画图任务交给本机的「豆包」桌面客户端（插件原文）', { prompt: { type: 'string', description: '描述' }, ref_images: { type: 'array', description: '参考图（原文）' }, out_dir: { type: 'string', description: '输出目录（原文）' }, prompts: { type: 'array', description: '多条（原文）' } }),
      def('doubao_status', '查看豆包的「可被驱动」状态（插件原文）'),
      def('screen_look', '看屏幕（插件原文）', { prompt: { type: 'string', description: '原文' }, window: { type: 'string', description: '原文' }, force: { type: 'boolean', description: '原文' } }),
      def('hear_now', '听几秒（插件原文）', { seconds: { type: 'number', description: '原文' }, source: { type: 'string', enum: ['mic', 'system', 'both'], description: '原文' } }),
      def('hearing', '一直听（插件原文）', { action: { type: 'string', description: '原文' }, sources: { type: 'string', description: '原文' } }),
      def('hear_recent', '最近听到的（插件原文）', { seconds: { type: 'number', description: '原文' } }),
      def('mouth_say', '说一句（插件原文）', { text: { type: 'string', description: '原文' }, asyncMode: { type: 'boolean', description: '原文' } }),
      def('mcp__wincu__windows_computer_use_screenshot', 'Take a screenshot (plugin text)'),
      def('search_meme_wiki', '查梗（插件原文，催她先查）'),
    ]
    const late = [def('her_dream', 'her_dream 说明'), def('qzone_read', 'qzone_read 说明')]
    return { active: [...baseline, ...late], history: { tools: baseline, updates: [{ messageId: 'dev-1', additions: [{ ...late[0], deferLoading: true }], removals: [] }, { messageId: 'dev-2', additions: [{ ...late[1], deferLoading: true }], removals: [] }] } }
  }

  // ---- 记下送出去的样子 ----
  const normBlock = (b) => {
    if (b?.type === 'text') return { type: 'text', text: b.text }
    if (b?.type === 'tool-call') return { type: 'tool-call', id: b.id, name: b.name, arguments: b.arguments }
    if (b?.type === 'image') return { type: 'image' }
    if (b?.type === 'tool-addition') return { type: 'tool-addition', toolName: b.toolName }
    return { type: b?.type ?? null, ...(typeof b?.text === 'string' ? { text: b.text } : {}) }
  }
  const normMsg = (m) => ({ id: m?.id ?? null, role: m?.role, kind: m?.source?.kind ?? null, ...(m?.toolCallId !== undefined ? { toolCallId: m.toolCallId } : {}), blocks: (Array.isArray(m?.content) ? m.content : []).map(normBlock) })
  const normTool = (t) => ({ name: t?.name, description: t?.description, ...(t?.deferLoading !== undefined ? { deferLoading: t.deferLoading } : {}), params: Object.fromEntries(Object.entries(t?.parameters?.properties ?? {}).map(([k, v]) => [k, { description: v?.description, ...(v?.enum ? { enum: v.enum } : {}) }])) })
  const normReq = (o, input) => ({
    passedThrough: o?.messages === input, // 桥一个字没动、原对象直接放行
    messages: (o?.messages ?? []).map(normMsg),
    tools: Array.isArray(o?.tools) ? o.tools.map(normTool) : null,
    toolHistory: o?.toolHistory ? { tools: (o.toolHistory.tools ?? []).map(normTool), updates: (o.toolHistory.updates ?? []).map((u) => ({ messageId: u?.messageId, additions: (u?.additions ?? []).map(normTool) })) } : null,
  })
  const out = { bridge: basename(SRC), sha256: createHash('sha256').update(readFileSync(SRC)).digest('hex'), identity: identityView, scenarios: {}, input: {} }
  const record = (name, messages, o) => { const r = send(messages, o); out.scenarios[name] = normReq(r, messages); return r }

  // S1 她的会话，deepseek-account；同一份历史发两次
  const base = baseHistory()
  out.input.base = base.map(normMsg)
  const { active, history } = toolDefs()
  out.input.tools = active.map(normTool)
  record('S1-base', base, { tools: active, toolHistory: history })
  record('S2-base-again', base, { tools: active, toolHistory: history })

  // S3 历史长了一轮：新的桌面打字、新的 sts 局面两份、新的系统提示副本、又一个收尾假调用
  const grown = [
    ...base,
    desk('desk-new-1', '新的一轮，桌面打的'),
    asst('a-new-1', call('c-sts-new', 'sts', '{"action":"look"}')),
    res('sts-result-new', 'c-sts-new', stsState(9)),
    routed('sts-push-new', `（爬塔对局 · sts:play）\n（新的一手）\n${stsState(10)}`, 'sts'),
    asst('junk-call-new', call('c-junk-new', 'acp tokens=')),
    res('junk-result-new', 'c-junk-new', 'Error: unknown tool', true),
    sysPrompt('sysprompt-4', '系统提示 第四份（这一轮又改了）'),
    asst('a-new-2', T('这一轮说完了。')),
  ]
  record('S3-grown', grown, { tools: active, toolHistory: history })
  // S3b/S3c 收尾假调用正好是最后一条 assistant（这一轮还没完）→ 下一次请求后面多了一条 assistant
  const tailJunk = [...base, routed('qq-tail-1', `${QQ_NOW}\n${say('尾巴上的一句')}`), asst('junk-call-tail', call('c-junk-tail', 'acp tokens=')), res('junk-result-tail', 'c-junk-tail', 'Error: unknown tool', true)]
  record('S3b-junk-is-last', tailJunk, { tools: active, toolHistory: history })
  record('S3c-junk-no-longer-last', [...tailJunk, asst('a-tail-1', T('说完了。'))], { tools: active, toolHistory: history })

  // S4 状态目录里的 local-bridge.context-hide.json 写三个 id；再删掉
  const HIDE = join(STATE, 'local-bridge.context-hide.json')
  writeFileSync(HIDE, JSON.stringify({ ids: ['qq-priv-1', 'desk-2', 'a-sts-1'] }))
  utimesSync(HIDE, new RealDate(), new RealDate(RealDate.now() + 5000)) // 缓存按修改时间认，挪一下保证认得出换了
  record('S4-hide-file', base, { tools: active, toolHistory: history })
  rmSync(HIDE, { force: true })
  record('S4b-hide-file-removed', base, { tools: active, toolHistory: history })

  // S5 走 Anthropic
  record('S5-anthropic', base, { provider: 'anthropic', tools: active, toolHistory: history })
  record('S5b-anthropic-grown', grown, { provider: 'anthropic', tools: active, toolHistory: history })

  // S6 不像她的会话：同样的桌面打字，(a) 历史太短，(b) 够长但没有一条带路由抬头，(c) 同一份后面来了第一条带抬头的
  const shortHist = [routed('short-qq-1', `${QQ_EARLY}\n早`), asst('short-a-1', T('早。')), desk('short-desk-1', '短历史里的桌面打字'), asst('short-a-2', T('嗯。'))]
  record('S6a-short-history', shortHist)
  const noLabel = [...Array.from({ length: 24 }, (_, i) => (i % 2 ? asst('nl-a-' + i, T('回 ' + i)) : desk('nl-desk-' + i, '全是桌面打字 ' + i)))]
  record('S6b-long-no-routed-label', noLabel)
  record('S6c-same-plus-first-routed', [...noLabel, routed('nl-qq-1', `${QQ_NOW}\n来了第一句 QQ`), asst('nl-a-last', T('好。'))])

  // S7 Mem 自动回忆：pre-step 里来了一块回忆 → 同一轮的请求里接在那句话后面 → turn/end 之后没有了
  const heard = routed('qq-recall-1', `${QQ_NOW}\n${say('之前那个插件的事你还有记忆吗')}`)
  const recallMsg = { id: 'recall-live-1', role: 'user', source: { kind: 'plugin:nowledge-mem', form: 'recall' }, content: [T('Nowledge Mem recall for this DSH turn.\n1. 编的回忆：主人说过的一件事')] }
  const preStep = async (agent, messages) => {
    const chain = l['agent/pre-step'] ?? []
    const step = (i) => (i < chain.length ? chain[i]({ agent, messages: [], signal: new AbortController().signal }, () => step(i + 1)) : Promise.resolve({ kind: 'enter', messages }))
    return step(0)
  }
  const emit = (sid, type, data = {}) => { for (const fn of l['session/event'] ?? []) { try { fn({ id: sid }, { type, data }) } catch { /* 假宿主缺的东西不管 */ } } }
  emit('session-main', 'turn/start')
  let stepOut = null
  try { stepOut = await preStep(her, [heard, recallMsg]) } catch (err) { stray.push('pre-step: ' + String(err?.message ?? err).slice(0, 200)) }
  out.memPreStep = { kept: (stepOut?.messages ?? []).map((x) => x.id) }
  const withHeard = [...base, heard]
  record('S7a-recall-during-turn', withHeard, { tools: active, toolHistory: history })
  record('S7b-recall-during-turn-again', withHeard, { tools: active, toolHistory: history })
  emit('session-main', 'turn/end', { reason: { kind: 'done' } })
  record('S7c-recall-after-turn-end', [...withHeard, asst('a-recall-1', T('记得。'))], { tools: active, toolHistory: history })

  // S8 长历史：12 条连着的桌面打字 + 10 条零散的，夹在落盘时带抬头的消息中间
  const shape = []
  seq = 0
  shape.push(sysPrompt('sysprompt-1', '系统提示'))
  for (let i = 1; i <= 12; i++) { shape.push(routed(`s8-qq-a${i}`, `${QQ_EARLY}\n${say(`前面的 QQ ${i}`)}`)); shape.push(asst(`s8-a-a${i}`, T('回 ' + i))) }
  for (let i = 1; i <= 12; i++) { shape.push(desk(`s8-desk-run-${i}`, `连着的桌面打字 ${i}`)); shape.push(asst(`s8-a-run${i}`, T('回 ' + i))) }
  for (let i = 1; i <= 10; i++) {
    shape.push(routed(`s8-qq-b${i}`, `${QQ_EARLY}\n${say(`夹着的 QQ ${i}`)}`)); shape.push(asst(`s8-a-b${i}`, T('回')))
    shape.push(routed(`s8-claude-${i}`, `${DESK_AI}\n桌上那位的第 ${i} 句`, 'claude', 'm')); shape.push(asst(`s8-a-c${i}`, T('回')))
    shape.push(desk(`s8-desk-loose-${i}`, `零散的桌面打字 ${i}`)); shape.push(asst(`s8-a-l${i}`, T('回')))
  }
  record('S8-long-mixed', shape)
  out.input.shape = shape.map(normMsg)

  await sleep(80)
  out.stray = stray
  out.fetchBlocked = fetchBlocked
  const text = normalizePaths(JSON.stringify(out, null, 1), [tmp]) + '\n'
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, text, { flag: 'wx' })
  console.log(`ok ${basename(SRC)} -> ${OUT}（${Object.keys(out.scenarios).length} 个场景）`)
} catch (err) {
  console.error(err?.exit === 2 ? err.message : `run-one 出错：${err?.stack ?? err}`)
  exitCode = err?.exit === 2 ? 2 : 1
} finally {
  if (!cleanup()) { console.error(`临时目录没删掉：${tmp}`); exitCode = exitCode || 1 }
}
process.exit(exitCode)
