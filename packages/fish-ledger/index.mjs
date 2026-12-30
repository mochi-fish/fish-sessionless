// fish-ledger（各版改了什么见同目录 CHANGELOG.md）—— P0 证据账的插件一路（见 docs/zh/evidence-ledger.md）加上 P1「工具的门」（见 docs/zh/audience-gate.md）。
// 账行的名字、字段、文件格式和桥、代理共用，不随手改。P1 加的段落都标了「P1」。
//
// P1（门）：
// - 判定全在 fish-ledger-core/audience.mjs（纯函数，桥第 52 条嵌的是同一份）；这里只管喂事件、读开关、挂钩子、记账、计数。
//   audience.mjs 单独动态载入（FISH_LEDGER_AUDIENCE 只给测试），载不上 → gate.state 'no-audience'，pre-execute 只留判定、全交给桥。
//   门不依赖证据账：ledger-core 没有、版本不对、写者 off / no-root 时照样判（见 docs/zh/audience-gate.md「出错时」）。
// - session/event 另起一个监听者（排在记账那个前面），同步跑 turnReduce，不看写者状态；audience 载完以前到的事件先存着，载完按顺序补。
// - tools/pre-execute（prepend，最外层）：每一次调用都在 Symbol.for('fish-ledger/gate-verdicts') 里留一条判定；只回 deny，
//   永不回 ask / cancel；按名字就能定的不调 next()；按参数判的先记下她填的原参数、await next()、再看最后的参数（里面不是 allow 就原样返回）。
// - tools/post-execute（prepend）：先 await next()，自己的逻辑全在 try 里，绝不抛、绝不回 value。我们挡的核正文；
//   没有判定而且桥也不在时，最后一道用 block（AUDIENCE_GATE_POST）。
// - tools/execute（不加 prepend，只记 callId，return next()）、tools/result（只看：把「派发了没有」交给 tool-result 那行）。
// - 开关 <根>/gate.json 每次调用 statSync，变了才重读；退回的状态 plugin/gate-state.json 只有这里写，bridge/gate-state.json 只读。
// - 账：gate-made（deny / would-deny 才写）、op/gate-mode、op/gate-downgrade；tool-result、op/turn 的 data 加 gate；
//   op/turn 的读者表只收触发（顺手修 P0：时间提示一类不再进读者表），Mem 的派生物照 P0 的规矩照收。
//
// P0（账）只记不改：
// - 挂 session/event 和一个 60 秒的心跳定时器（ctx.effect）。session/event 是「落盘以后才通知、监听者出错被宿主兜住」
//   的旁观口（rc.3 core/session/src/index.ts:66-78、404-421、970-984）。
// - 不注册工具，不挂 llm/stream、system-prompt/assemble、agent/pre-step、session/flush。
//   tools/post-execute 是瀑布，监听者一抛错这次工具调用就变成错误（rc.3 core/tools/src/pipeline.ts:483-494）：P1 挂它，所以里面绝不抛。
// - 监听者里只抽字段、入队；哈希、写盘（连 turn/end）都在 setImmediate 队列里做，单片不超过 10 ms。
// - 只写证据账根下的 plugin/ 目录（ledger-*.jsonl、writer.lock、seq.json 由核心写；heartbeat.json、usage-daily.json 由这里写）。
//   读 proxy/ 和自己的 ledger-*.jsonl 算当天用量，游标停在最后一个完整行末尾，不越过半行。
// - 核心动态 import。没有核心、版本不对、没有根、meta / salt 不对：什么都不写，也没有心跳。
// - 账里不存原文：只有编号、假名、HMAC、字数、计数、模型名（见 docs/zh/evidence-ledger.md「不存原文：哈希和假名」）。
//
// 这里自己定的细节：
// - 心跳里的 "writer" 键放写者计数对象，不放写者名 "plugin"（同名的键只能留一个）。
//   另外 counts 里多两个数：internalErrors（自己的 try 兜住的次数）、stateWriteFailed（心跳 / 用量文件没写成）。
// - 没有根（missing）、meta / salt 不对时不拿锁、不写；每次心跳再试着开一次（根后来建好了就接上）。
// - 定根用的 FISH_LEDGER_DIR、DSH_HOME、DSH_FISH_HOME 和家目录都在 apply 那一刻取下来；核心是异步载入的，载完时不再读 process.env。
//   她的家（FISH_HOME）也是那一刻定的，搬了家要重启。
// - usage 行的 provider / model 先取这个会话最近一次 request/context；插件起来以后还没见过的，退到 assistant 消息自带的 source。
// - 当天用量每次心跳每条流最多读 2 MiB，读不完下一次接着读（usage-daily.json 坏了要重读时，不在主线程上一口气读几百 MiB）。
//   窗口里一个完整行都没有、窗口又比单行上限大（外来的超长半截）时跳过这一段，免得游标卡死。
// - cost：prices 里有这个 provider/model 才算，按币种求和成 { 币种: 金额 }；一个都没有就是 null（P0 默认 prices 空，一律 null）。
//
// P1 这里自己定的细节：
// - 门的根用这里自带的一份 gateRootOf，语义逐条照 P0 ledgerRoot（核心不在时门也要知道根；测试逐格和核心的比）。
// - 判定按会话认：exec.agent.session.id；「她的会话」和记账同一个判断（cwd 在她 home 里）。别的会话留 pass / not-hers。
// - 我们判定代码自己出错（不是 toolVerdict 回的 failClosed）：桥的表说这一轮 open → 留 'error' 交给桥；否则按档位挡（audit 只记）。
// - 里面的监听者回的不是 allow（按参数判、先 next() 的那条路）：原样返回，判定记 pass / inner:<kind>。
// - byClass 按调用数；byKind 按轮（每轮第一次判）；uncertainKinds 按轮、只要这一轮 uncertain 就记（audit 档也看得到）。
// - 两边的表只有我们这一边（桥没发布这个会话）时的主人轮误挡计 misblockOneSided，同样触发退回。
// - gate-made 的 executed：plugin-post 那条路按 tools/execute 有没有看到这次调用填（没挂上按 true）。
// - op/gate-mode：心跳里看到的直接写，pre-execute 里看到的排队写（不在记账监听者的队列计数里多出一项）。
//
// 0.2.4（能当 npm 包 @mochi-fish/fish-ledger 装，经 `dsh plugin add`；改动见同目录 CHANGELOG.md）：
// - 找 ledger-core / audience 多认一种：npm 装的包按 Node 的规则解析裸名（顺序见 resolveDep 上面的注释）。
// - 内生过滤（her_recall 等四样的后置过滤）只在门「配过」时做：门的根是线上那个，或者根下有一份 gate.json（任何档、坏的也算）。
//   没有根、或者根是 FISH_LEDGER_DIR 给的但根下没有 gate.json：工具结果原样不动。
//   陌生人装上、什么都没配时：没有根 → 不写任何文件，门是 off（只在内存里计数），工具结果一个字不改。
//
// 0.2.5（和桥 @mochi-fish/fish-bridge 一起装的部署；改动见 CHANGELOG.md）：
// - 身份配置模式：插件配置写了 identityFile，或者没写而环境变量 FISH_IDENTITY_FILE 有值，就按 @mochi-fish/config 读那份身份配置，
//   证据账根用 config.ledgerRootOf（和桥同一个算法、同一份配置，两边落在同一个根），并且按线上算：gate.json 不在、读不出、根不在
//   （或算不出根）门都按 enforce，内生过滤照做（「门配过」成立）。config 载不上也按线上、没有根（往严里错）。
// - 两样都没有：和 0.2.4 逐条一样（根只认 FISH_LEDGER_DIR 或本机老位置；什么都不配 = 什么都不做）。
// - ledger-core 认 0.1.x 和 0.2.x（0.2.0 只是主人角色键中性化，导出没少）。
// - audience 1.4.3 起图名表只收结构化附件：桥在它发布的对象（Symbol.for('fish-ledger/bridge-gate')）上放了 mediaOf 时，
//   归约时交给 audience（ctx.mediaOf），两边的图名表一致；桥没放就只有内容块里的附件。
//
// 0.2.6：配 audience 1.4.4（认 VRChat：种类 vrc、工具表的 vrc 一行）。插件这边不用另写：种类、表、判定都从 audience 来，
// byKind 的计数照 AUDIENCE_KINDS 建（多一个 vrc）。和桥嵌的 audience 版本不一样时照旧计 versionSkew。
//
// 0.3.0：
// - 她的家和 @mochi-fish/config 的 fishHomeDir 一个认法，搬过家的也认得；插件配置多一个 fishHome（dsh-fish 用 root 指到别处时写）。
//   数据目录是个链接时，宿主把会话的 cwd 记成真地址，也认得了（以前正好等于真地址的不认，门就不管）。
// - 往宿主日志里说话（say）：起来以后说一次门、账本、身份、她的家各是什么样；门自己退了一步、和桥的 audience 版本不一样，各说一次。
//   只写路径和状态词，不写号、不写消息；要人动手的那几句终端上也写一份。
// - 她派出去跑腿的子会话（fish-subagent 收窄过的）：交代的话按派它的那一轮算，见 herWords。只有主人或她自己的轮派的才算她自己的，别的照旧按认不清。
//   它交回来的结果（subagent-settled、agent-message）也一样：它从头到尾只听过她自己的话才算，见 noteHanded、noteHeard。
// - 一轮里认不清的来路都看得见（TRACED：会话之间递的话、看分享的人、经 /say 递的群友和来客）：照挡，门不因此退一步。

import nodeFs from 'node:fs'
import nodeDns from 'node:dns' // 0.2.2：audience 1.4.0 的 url-public 要解析（promises.lookup 每次现取）
import { join, basename, dirname, resolve, isAbsolute, sep, win32 } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module' // 0.2.4：没有 import.meta.resolve 的运行时用它解析裸名
import { performance } from 'node:perf_hooks'
import { createHash, randomBytes } from 'node:crypto'

export const name = 'fish-ledger'
// P1：拿 tools 服务问「她这一轮看不看得到这个名字」（rc.3 回调里的 this 拿不到；她看不到的名字门不管，见 docs/zh/audience-gate.md「判定次序」）。宿主里 tools 一直在。
export const inject = ['tools']

const PLUGIN_VERSION = '0.3.1' // 0.2.7：可选挂接只读 SQLite FTS5 原话检索、跨段聚合、独立无窗口子进程物理受众快照只读 SELECT SQL（context_search、context_aggregate、context_query）+ turn/end 准实时 WAL 增量入库 + 结构化内生过滤；0.2.6：配 audience 1.4.4（认 vrc）
const HEARTBEAT_MS = 60_000
const SLICE_MS = 10
const QUEUE_MAX_ITEMS = 4096
const QUEUE_MAX_BYTES = 8_388_608
const CALLS_PER_SESSION = 2000
const DRAIN_ON_DISPOSE_MS = 2000
const UTTERANCE_IDS_MAX = 200
const USAGE_READ_BUDGET = 2_097_152 // 每条流每次心跳最多读这么多；要比单行上限（1 MiB）大
const USAGE_DAYS = 35
const SESSION_CACHE_MAX = 2048
const CTX_CACHE_MAX = 512
const COLLECTORS_MAX = 64
const CALL_MAPS_MAX = 64
const TEST_SYM = Symbol.for('fish-ledger/test') // 同核心的 SYM.test；throwAt 在核心载入以前也要认
// P1
const GATE_VERDICTS_SYM = Symbol.for('fish-ledger/gate-verdicts') // WeakMap<exec, 判定>：只有插件写
const BRIDGE_GATE_SYM = Symbol.for('fish-ledger/bridge-gate') // 桥发布、插件只读（5.2）
const GATE_EVENT_TYPES = new Set(['turn/start', 'turn/end', 'user/message', 'tool/call', 'tool/result', 'assistant/message'])
const INBOX_EVENT = 'agent/inbox/spliced' // 消息进了某条会话的收件箱（还没轮到它看）
const HANDED_MAX = 4096
const BOOT_EVENTS_MAX = 4096 // audience 载完以前存着的事件；超了丢最老的，被丢过的会话载完以后整个按「表丢了」
const EXEC_SEEN_MAX = 4096 // tools/execute 看到的 callId（6.4）
const ROUNDS_SEEN_MAX = 256
const GATE_CODE_RE = /^AUDIENCE_GATE(?:_BRIDGE|_POST)?$/

const WIN = process.platform === 'win32'
const HANDLED = new Set(['turn/start', 'turn/end', 'user/message', 'tool/call', 'tool/result', 'assistant/message', 'request/context'])
const ALL_SESSIONS = new Set(['assistant/message', 'request/context'])
const ID_RE = /^[A-Za-z0-9._:-]{1,128}$/ // rpcId、消息 id、callId：只认这种写法，别的写 '?'
const KIND_RE = /^[A-Za-z0-9._:-]{1,80}$/
const TOOL_RE = /^[A-Za-z0-9_.:-]{1,80}$/ // 工具名
const MODEL_RE = /^[A-Za-z0-9._:/@+-]{1,120}$/
const ERRCODE_RE = /^[A-Za-z0-9_.-]{1,64}$/ // tool-result 行的错误码
const REASON_RE = /^[a-z][a-z0-9-]{0,39}$/
const FILE_RE = /^ledger-(\d{4})-(\d{2})(?:-p(\d{3}))?\.jsonl$/ // 分卷文件名，见 docs/zh/evidence-ledger.md「目录」
const CURRENCY_RE = /^[A-Z]{3}$/

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const intOr = (v) => (Number.isSafeInteger(v) ? v : null)
const numOr = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const idOr = (v) => (typeof v === 'string' ? (ID_RE.test(v) ? v : '?') : null)
const kindOr = (v) => (typeof v === 'string' ? (KIND_RE.test(v) ? v : '?') : null)
const modelOr = (v) => (typeof v === 'string' ? (MODEL_RE.test(v) ? v : '?') : null)

/** 测试钩子只在 FISH_LEDGER_TEST=1 时认。 */
function testHook() {
  try {
    if (process.env.FISH_LEDGER_TEST !== '1') return null
    const h = globalThis[TEST_SYM]
    return h !== null && typeof h === 'object' ? h : null
  } catch {
    return null
  }
}
function testThrow(name) {
  const t = testHook()?.throwAt
  return t instanceof Set && t.has(name)
}
function nowMs() {
  const h = testHook()
  return typeof h?.now === 'function' ? h.now() : Date.now()
}
const fsBase = () => testHook()?.fs ?? nodeFs

function textChars(blocks) {
  if (typeof blocks === 'string') return blocks.length
  if (!Array.isArray(blocks)) return 0
  let n = 0
  for (const b of blocks) if (b !== null && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string') n += b.text.length
  return n
}

/** 入队时估一个大小（不序列化，只数文字和 base64 的长度），给队列的 8 MiB 上限用。 */
function blockBytes(blocks) {
  if (typeof blocks === 'string') return blocks.length * 2
  if (!Array.isArray(blocks)) return 0
  let n = 0
  const m = Math.min(blocks.length, 10_000)
  for (let i = 0; i < m; i++) {
    const b = blocks[i]
    if (b === null || typeof b !== 'object') continue
    if (typeof b.text === 'string') n += b.text.length * 2
    if (typeof b.data === 'string') n += b.data.length
  }
  return n
}
function estBytes(type, data) {
  let n = 256
  try {
    if (type === 'user/message') n += blockBytes(data?.content)
    else if (type === 'tool/result') n += blockBytes(data?.message?.content)
    else if (type === 'tool/call' && typeof data?.arguments === 'string') n += data.arguments.length * 2
  } catch {
    /* 怪形状：按最小算 */
  }
  return n
}

/** 证据账根下 proxy/、plugin/ 的文件名排序键（年、月、卷号）。 */
function fileKey(name) {
  const m = FILE_RE.exec(String(name))
  return m ? [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : 1] : null
}
function cmpKey(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return 0
}

// ---------------------------------------------------------------- P1：门自带的根判定、写状态文件
// 语义逐条照 P0 核心 ledgerRoot：核心不在、版本不对时门也要知道根在哪、是不是线上那个。
// 测试 test-gate.mjs 拿同一组输入和核心的 ledgerRoot 逐格比。
const isStrNE = (s) => typeof s === 'string' && s !== ''
const caseKeyOf = (p) => (WIN ? p.toLowerCase() : p)
function realOr(p, realpath) {
  const abs = resolve(p)
  try {
    const r = realpath(abs)
    return isStrNE(r) ? resolve(r) : abs
  } catch {
    return abs
  }
}
function tildeOf(p, home) {
  if (p === '~') return home
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(home, p.slice(2))
  return p
}
function gateRootOf(opts) {
  const { env, selfFile, liveFile, home, realpath } = opts !== null && typeof opts === 'object' ? opts : {}
  try {
    const e = env ?? process.env ?? {}
    const h = isStrNE(home) ? home : homedir()
    const rp = typeof realpath === 'function' ? realpath : (p) => nodeFs.realpathSync.native(p)
    const same = (a, b) => caseKeyOf(realOr(a, rp)) === caseKeyOf(realOr(b, rp))
    const d = e.FISH_LEDGER_DIR
    if (isStrNE(d)) return isAbsolute(d) ? { root: resolve(d), why: 'env' } : { root: null, why: 'env-relative' }
    if (!isStrNE(selfFile) || !isStrNE(liveFile) || !same(selfFile, liveFile)) return { root: null, why: 'not-live' }
    if (isStrNE(e.DSH_HOME) && !same(tildeOf(e.DSH_HOME, h), join(h, '.dsh'))) return { root: null, why: 'dsh-home' }
    if (isStrNE(e.DSH_FISH_HOME)) return { root: null, why: 'fish-home' }
    return { root: join(h, '.dsh-fish-ledger'), why: 'live' }
  } catch {
    return { root: null, why: 'not-live' }
  }
}
/**
 * 0.2.5：身份配置从哪儿来 → null（没有：0.2.4 的老路）| { from: 'config' | 'env', file }。
 * 插件配置（apply 的第二个参数）里有 identityFile 这个键就只认它（不是非空字符串时 file 是 null，按配错了算）；没有这个键再看环境变量。
 */
function identitySourceOf(config, env) {
  try {
    if (isObj(config) && Object.hasOwn(config, 'identityFile')) {
      return { from: 'config', file: isStrNE(config.identityFile) ? config.identityFile : null }
    }
    const e = env ?? {}
    return isStrNE(e.FISH_IDENTITY_FILE) ? { from: 'env', file: e.FISH_IDENTITY_FILE } : null
  } catch {
    return null
  }
}
/**
 * 0.3.0：dsh-fish 的数据目录。和 @mochi-fish/config 的 fishHomeDir 一个认法：环境变量 DSH_FISH_HOME → 搬家时记的位置
 * （DSH_FISH_LOCATION 或 ~/.dsh-fish-location.json 里的 root）→ ~/.dsh-fish。apply 那一刻就要，而 config 是后面才载的、还可能不在，
 * 所以这里自带一份；测试逐格和它比。
 */
function fishRootOf(env, home) {
  if (isStrNE(env.DSH_FISH_HOME)) return env.DSH_FISH_HOME
  try {
    const at = isStrNE(env.DSH_FISH_LOCATION) ? env.DSH_FISH_LOCATION : join(home, '.dsh-fish-location.json')
    const st = nodeFs.statSync(at)
    if (st.isFile() && st.size <= 65_536) {
      const moved = JSON.parse(nodeFs.readFileSync(at, 'utf8').replace(/^\ufeff/, ''))?.root
      if (typeof moved === 'string' && isAbsolute(moved.trim())) return moved.trim()
    }
  } catch {
    /* 没搬过，或者读不懂：缺省位置 */
  }
  return join(home, '.dsh-fish')
}
/**
 * 她的家（数据目录下的 home）→ { dir, bad }。插件配置写了 fishHome 就用它，写法和桥一样是 home 这一层；写成数据目录也认。
 * 最后一段叫 home 的先看上一层有没有 home.json：她自己能往家里放文件，不能让里面的东西把家认到更深一层去。
 */
function herHomeOf(config, env, home) {
  const raw = isObj(config) ? config.fishHome : undefined
  const given = isStrNE(raw) ? tildeOf(raw, home) : ''
  if (!isAbsolute(given)) return { dir: join(resolve(fishRootOf(env, home)), 'home'), bad: raw !== undefined && raw !== null && raw !== '' }
  const p = resolve(given)
  const has = (dir) => { try { return nodeFs.existsSync(join(dir, 'home.json')) } catch { return false } }
  const isHome = basename(p).toLowerCase() === 'home' && (has(dirname(p)) || !has(p))
  return { dir: isHome ? p : join(p, 'home'), bad: false }
}
/** 写到旁边再改名（gate-state.json 不经 P0 的写者、不拿锁）。成功回 true。 */
function writeJsonAtomicLocal(p, obj) {
  const tmp = `${p}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    nodeFs.writeFileSync(tmp, JSON.stringify(obj) + '\n', { flag: 'wx' })
    nodeFs.renameSync(tmp, p)
    return true
  } catch {
    try { nodeFs.unlinkSync(tmp) } catch { /* 没建成就算了 */ }
    return false
  }
}

export function apply(ctx, config) {
  const P = createLedgerPlugin(ctx, config)
  // P1：门的 session/event 监听者排在记账那个前面（同一条事件，先更新轮次表，turn/end 时先存下这一轮的类别给 op/turn 用）
  try {
    ctx.on('session/event', P.gateListener)
    P.hooked('gate-event')
  } catch {
    /* 挂不上：门没有自己的表，按「表丢了」判（看桥的表，也没有就挡） */
  }
  try {
    ctx.on('session/event', P.listener)
    P.hooked('session/event')
  } catch {
    /* 挂不上就只剩心跳（hooks 里 session/event 是 false） */
  }
  // P1：四个门的钩子。pre / post 用 prepend 挂在最外层；execute 不加 prepend（靠里，只看派发了的）
  try { ctx.on('tools/pre-execute', P.preExecute, { prepend: true }); P.hooked('tools/pre-execute') } catch { /* 桥兜底 */ }
  try { ctx.on('tools/post-execute', P.postExecute, { prepend: true }); P.hooked('tools/post-execute') } catch { /* 少了最后一道 */ }
  try { ctx.on('tools/execute', P.execute); P.hooked('tools/execute') } catch { /* tool-result 的 executed 记 null */ }
  try { ctx.on('tools/result', P.result); P.hooked('tools/result') } catch { /* 只看的，少了不影响判定 */ }
  try { P.peek() } catch { /* 测试钩子 */ }
  const closeFactSqlWorkers = () => {
    try { P.closeWorkers() } catch { /* 卸载清理不抛错 */ }
  }
  try { ctx.on?.('dispose', () => closeFactSqlWorkers()) } catch { /* 宿主无 dispose 事件时由 effect 清理兜底 */ }
  try {
    if (typeof ctx.effect === 'function') ctx.effect(P.start, 'fish-ledger.main')
    else ctx.on('dispose', P.start())
  } catch {
    /* 起不了定时器就什么都不做 */
  }
}

function createLedgerPlugin(ctx, config) {
  const SELF = fileURLToPath(import.meta.url)
  const HOME = homedir()
  // 定根要的几个环境变量在 apply 那一刻取下来（和 HOME、FISH_HOME 同一刻），核心载完以后不再看 process.env
  const ENV = Object.freeze({
    FISH_LEDGER_DIR: process.env.FISH_LEDGER_DIR,
    DSH_HOME: process.env.DSH_HOME,
    DSH_FISH_HOME: process.env.DSH_FISH_HOME,
    DSH_FISH_LOCATION: process.env.DSH_FISH_LOCATION,
    DSH_MEME_HOME: process.env.DSH_MEME_HOME,
    FISH_FACT_DB: process.env.FISH_FACT_DB,
  })
  const FACT_DB_FILE = (() => {
    const raw = isObj(config) && isStrNE(config.factDb) ? config.factDb : (isStrNE(ENV.FISH_FACT_DB) ? ENV.FISH_FACT_DB : null)
    if (!raw) return null
    const expanded = tildeOf(raw, HOME)
    return isAbsolute(expanded) ? resolve(expanded) : null
  })()
  const FACT_LEGACY_AGGREGATE = isObj(config) && config.factLegacyAggregate === true
  let FS_MOD = null
  // 0.2.5：身份配置模式（null = 0.2.4 的老路）。也在 apply 那一刻定
  const ID_SRC = identitySourceOf(config, process.env)
  let idProblems = [] // 身份配置哪几处写得不对（config 给的说法，不带写的值）
  let idQq = null // 身份里主人的 QQ（只在内存里，用来核账本的主人）；'0' 是没写
  let idState = ID_SRC === null ? null : 'starting' // ok | 'no-config' | loadIdentity 的 why | 'bad-config' | 'error'
  const LIVE = join(HOME, '.dsh', 'local-plugins', 'fish-ledger', 'index.mjs')
  // 她的会话：和桥 inFishWorkspace 同一个判断（local-bridge.mjs:590、826、1324-1343）
  const { dir: FISH_HOME, bad: FISH_HOME_BAD } = herHomeOf(config, ENV, HOME)
  const HOME_JSON = join(dirname(FISH_HOME), 'home.json')

  let C = null // 核心模块
  let phase = 'starting' // starting | ready | no-core | mismatch | no-root | disposed
  let root = null
  let writer = null
  let usable = false // 写者在一个会接着处理事件的状态（on、off-file、locked、error）
  let writerOn = false // 这一片开始时写者是不是 on
  let disposed = false
  let scheduled = false
  let timer = null
  const instance = { id: null, procStart: null }

  // P1：tools/execute、tools/result 两个键；gate-event 是门那个 session/event 监听者，不进心跳
  const hooks = { 'session/event': false, 'tools/pre-execute': false, 'tools/post-execute': false, 'tools/execute': false, 'tools/result': false, 'llm/stream': false }
  let gateEventHooked = false
  const queueStat = { pending: 0, maxPending: 0, dropped: 0 }
  const counts = { utterances: 0, toolResults: 0, usage: 0, turns: 0, skippedNotHers: 0, malformed: 0, internalErrors: 0, stateWriteFailed: 0 }
  let configBad = 0
  const usageToday = { day: null, overLimit: false }

  // ---------------------------------------------------------------- 0.3.0：宿主日志
  const said = new Set()
  /** 一样的只说一次。DSH 0.4 的 ctx.logger 只存在内存里，终端上看不到，所以要人动手的（warn）再往终端写一份 */
  function say(level, text) {
    if (said.has(text)) return
    said.add(text)
    const line = `[${name}] ${text}`
    try { ctx.logger?.[level]?.(line) } catch { /* 日志坏了不耽误记账、把门 */ }
    try { if (level === 'warn') console.warn(line) } catch { /* 终端没了也一样 */ }
  }
  /** 给人看的路径：家目录写成 ~ */
  const shown = (p) => (p === HOME || p.startsWith(HOME.endsWith(sep) ? HOME : HOME + sep) ? '~' + p.slice(HOME.length) : p)

  // ---------------------------------------------------------------- 队列
  let q = []
  let qHead = 0
  let qBytes = 0
  const pending = () => q.length - qHead
  function take() {
    const it = q[qHead]
    q[qHead] = undefined
    qHead++
    qBytes -= it.bytes
    if (qHead >= q.length) { q = []; qHead = 0 } else if (qHead > 1024 && qHead * 2 > q.length) { q = q.slice(qHead); qHead = 0 }
    return it
  }
  function clearQueue() {
    q = []
    qHead = 0
    qBytes = 0
    queueStat.pending = 0
  }
  function enqueue(it) {
    q.push(it)
    qBytes += it.bytes
    // 超了丢最老的；最新这一个总留着（一个超大的工具结果自己就超 8 MiB 时也照记）
    while (pending() > 1 && (pending() > QUEUE_MAX_ITEMS || qBytes > QUEUE_MAX_BYTES)) {
      take()
      queueStat.dropped++
    }
    queueStat.pending = pending()
    if (queueStat.pending > queueStat.maxPending) queueStat.maxPending = queueStat.pending
    schedule()
  }
  function schedule() {
    if (scheduled || disposed || phase !== 'ready' || pending() === 0) return
    scheduled = true
    setImmediate(drain)
  }
  function drain() {
    scheduled = false
    if (disposed || phase !== 'ready') return
    const t0 = performance.now()
    try { writerOn = writer?.state().state === 'on' } catch { writerOn = false }
    while (pending() > 0) {
      const it = take()
      try { handle(it) } catch { counts.internalErrors++ }
      if (performance.now() - t0 >= SLICE_MS) break
    }
    queueStat.pending = pending()
    schedule()
  }
  function drainSync(maxMs) {
    if (phase !== 'ready' || writer === null) return
    const t0 = performance.now()
    try { writerOn = writer.state().state === 'on' } catch { writerOn = false }
    while (pending() > 0 && performance.now() - t0 < maxMs) {
      const it = take()
      try { handle(it) } catch { counts.internalErrors++ }
    }
    queueStat.pending = pending()
  }

  // ---------------------------------------------------------------- 她的会话、主册
  const norm = (p) => resolve(String(p)).replace(/[\\/]+$/, '')
  const samePath = (a, b) => (WIN ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b))
  let fishReal = { at: -Infinity, prefixes: [] }
  /** 她的家的真地址，末尾带分隔符。两种 realpath 都取：Windows 上短名、subst 的盘只有 native 那种会换掉（和桥一样）。家还没建好时不记，下次再问 */
  function fishHomePrefixes() {
    const t = performance.now()
    if (t - fishReal.at >= 60_000 || fishReal.prefixes.length === 0) {
      const reals = new Set()
      for (const real of [nodeFs.realpathSync, nodeFs.realpathSync.native]) {
        try { reals.add(norm(real(FISH_HOME)) + sep) } catch { /* 不在 */ }
      }
      fishReal = { at: t, prefixes: [...reals] }
    }
    return fishReal.prefixes
  }
  function inFishWorkspace(cwd) {
    if (typeof cwd !== 'string' || cwd === '') return false
    if (samePath(cwd, FISH_HOME)) return true
    // 数据目录是个链接（挪到别的盘再链回来）时，宿主记的 cwd 是真地址，正好就是家的真地址也要认，所以补上分隔符再比
    const file = norm(cwd) + sep
    return fishHomePrefixes().some((p) => (WIN ? file.toLowerCase().startsWith(p.toLowerCase()) : file.startsWith(p)))
  }
  const hersCache = new Map()
  function isHers(sid, session) {
    const hit = hersCache.get(sid)
    if (hit !== undefined) return hit
    let cwd
    try { cwd = session?.header?.cwd ?? session?.cwd } catch { cwd = undefined }
    const v = inFishWorkspace(cwd)
    if (hersCache.size >= SESSION_CACHE_MAX) hersCache.clear()
    hersCache.set(sid, v)
    return v
  }
  let mainCache = { checkedAt: -Infinity, mtime: -1, id: null }
  function mainSid() {
    const t = performance.now()
    if (t - mainCache.checkedAt < 1000) return mainCache.id
    mainCache.checkedAt = t
    let mtime = -2
    try { mtime = nodeFs.statSync(HOME_JSON).mtimeMs } catch { mtime = -2 }
    if (mtime !== mainCache.mtime) {
      let id = null
      try {
        const v = JSON.parse(nodeFs.readFileSync(HOME_JSON, 'utf8')).sessionId
        id = typeof v === 'string' && v !== '' ? v : null
      } catch { id = null }
      mainCache.mtime = mtime
      mainCache.id = id
    }
    return mainCache.id
  }

  // ---------------------------------------------------------------- 监听者：只抽字段、入队
  function onEvent(session, event) {
    if (testThrow('pluginEvent')) throw new Error('fish-ledger test throw') // 入口、内层 try 之外
    try {
      if (disposed) return
      if (!(phase === 'starting' || (phase === 'ready' && usable))) return
      if (event === null || typeof event !== 'object' || typeof event.type !== 'string') { counts.malformed++; return }
      const type = event.type
      if (!HANDLED.has(type)) return
      const sid = String(session?.id ?? '')
      if (sid === '') { counts.malformed++; return }
      const data = event.data
      const hers = isHers(sid, session)
      if (!hers && !ALL_SESSIONS.has(type)) { counts.skippedNotHers++; return }
      if (type === 'assistant/message' && !(isObj(data) && isObj(data.usage))) return
      // P1：turn/end 带上门那个监听者刚存下的这一轮类别（op/turn 的 data.gate）
      const gate = type === 'turn/end' ? takeTurnGate(sid) : undefined
      enqueue({ sid, hers, type, seq: event.seq, time: event.time, data, bytes: estBytes(type, data), gate })
    } catch {
      counts.internalErrors++
    }
  }
  const listener = (session, event) => {
    try { onEvent(session, event) } catch { counts.internalErrors++ }
  }

  // ---------------------------------------------------------------- 每类事件写什么
  const ctxBy = new Map() // sid → { provider, model }，按会话最近一次 request/context
  const collectors = new Map() // sid → 这一轮的收集器
  const callMaps = new Map() // sid → Map<callId, { name, argsHash, seq }>
  const STRICT = { origin: 'unknown', author: 'unknown', relayer: null, readers: ['fish'], readersBy: 'strictest', gate: null, channel: null, chat: null, teachLines: 0, envelopeReaders: null, foreign: false, derived: null }

  function capMap(m, max) {
    while (m.size > max) m.delete(m.keys().next().value)
  }
  function collectorFor(sid, make) {
    let c = collectors.get(sid)
    if (c === undefined && make) {
      c = { turn: null, startSeq: null, ids: [], readers: [] }
      collectors.set(sid, c)
      capMap(collectors, COLLECTORS_MAX)
    }
    return c
  }

  function handle(it) {
    const w = writer
    if (w === null) return
    const d = it.data
    if (!isObj(d)) { counts.malformed++; return }
    const sid = it.sid
    const on = writerOn
    const key = w.key
    const occurredAt = C.isoOf(it.time)
    const seq = intOr(it.seq)
    switch (it.type) {
      case 'request/context': {
        ctxBy.delete(sid)
        ctxBy.set(sid, { provider: modelOr(d.provider), model: modelOr(d.model) })
        capMap(ctxBy, CTX_CACHE_MAX)
        return
      }
      case 'turn/start': {
        collectors.delete(sid)
        collectors.set(sid, { turn: intOr(d.turn), startSeq: seq, ids: [], readers: [] })
        capMap(collectors, COLLECTORS_MAX)
        return
      }
      case 'user/message': {
        const src = isObj(d.source) ? d.source : {}
        const rpcRaw = typeof src.rpcId === 'string' ? src.rpcId : null
        const kindRaw = typeof src.kind === 'string' ? src.kind : null
        const msgId = typeof d.id === 'string' ? d.id : null
        const cls = C.classifyUserMessage(key, {
          blocks: d.content, rpcId: rpcRaw, sourceKind: kindRaw, clientTimeZone: src.clientTimeZone, msgId,
          ownerPseudo: w.meta?.owner?.qqPrivate ?? null,
        }) ?? STRICT
        const col = collectorFor(sid, true)
        let r = null
        if (on) {
          r = w.append('utterance', {
            ref: { layer: 'dsh', sessionId: C.sessionRef(key, sid), seq, msgId: idOr(msgId), rpcId: idOr(rpcRaw), sourceKind: kindOr(kindRaw) },
            data: {
              main: sid === mainSid(), origin: cls.origin, desk: cls.origin === 'desk', channel: cls.channel, chat: cls.chat, gate: cls.gate,
              teachLines: cls.teachLines, envelopeReaders: cls.envelopeReaders, foreign: cls.foreign, turn: col.turn,
              derived: cls.derived === 'mem' ? 'mem' : null, // Mem 的开场包、回忆：派生物，只进她自己的视图（见 docs/zh/evidence-ledger.md「读者怎么定」）
            },
            author: cls.author, relayer: cls.relayer, readers: cls.readers, readersBy: cls.readersBy,
            occurredAt, status: 'appended', hash: C.utteranceHash(key, d.content), size: { chars: textChars(d.content) },
          })
          if (r !== null) counts.utterances++
          appendReadersRow({
            msgId: idOr(msgId),
            rpcId: idOr(rpcRaw),
            ledgerId: r?.id ?? null,
            // DSH 与代理用不同的消息编号。只给实收的 Telegram 路由核对整段文字，含抬头，不含附件。
            telegramText: cls.channel === 'telegram' && cls.origin === 'route'
              ? C.hashOf(key, 'telegram-readers-v1', typeof d.content === 'string' ? d.content : extractResultText(d))
              : null,
            readers: Array.isArray(cls.readers) ? cls.readers : ['fish'],
            occurredAt,
          })
        }
        if (r !== null && col.ids.length < UTTERANCE_IDS_MAX) col.ids.push(r.id)
        // P1：读者表只收触发。宿主自己的上下文（time-context 一类，P0 记成 origin host、
        // audience 认成 ignore）不进，免得 readersStrict 几乎总是只有她、mixed 几乎总是 true；Mem 的派生物、认不出的插件来源照 P0 的规矩照收
        const isHostCtx = cls.origin === 'host' && hostContext(d, kindRaw)
        if (!isHostCtx) col.readers.push(Array.isArray(cls.readers) ? cls.readers : ['fish'])
        return
      }
      case 'tool/call': {
        const callId = typeof d.callId === 'string' && d.callId !== '' ? d.callId : null
        if (callId === null) { counts.malformed++; return }
        let m = callMaps.get(sid)
        if (m === undefined) {
          m = new Map()
          callMaps.set(sid, m)
          capMap(callMaps, CALL_MAPS_MAX)
        }
        m.delete(callId)
        m.set(callId, { name: typeof d.name === 'string' && TOOL_RE.test(d.name) ? d.name : '?', argsHash: on ? C.argsHash(key, d.arguments) : null, seq })
        capMap(m, CALLS_PER_SESSION)
        return
      }
      case 'tool/result': {
        const msg = isObj(d.message) ? d.message : null
        if (msg === null) { counts.malformed++; return }
        const callId = typeof msg.toolCallId === 'string' ? msg.toolCallId : null
        const m = callMaps.get(sid)
        const call = callId !== null && m !== undefined ? m.get(callId) : undefined
        if (call !== undefined) m.delete(callId)
        const executed = takeExecuted(callId) // P1：不管写不写这一行都取掉，免得越积越多
        if (!on) return
        const tool = call?.name ?? '?'
        const isError = msg.isError === true
        const errorCode = isObj(d.error) && typeof d.error.code === 'string' && ERRCODE_RE.test(d.error.code) ? d.error.code : null
        // P1：门造的（我们的、桥的、post 那道）和派发了的分得开
        const gate = { code: errorCode !== null && GATE_CODE_RE.test(errorCode) ? errorCode : null, executed }
        const r = w.append('tool-result', {
          ref: { layer: 'dsh', sessionId: C.sessionRef(key, sid), seq, callId: idOr(callId), tool, turn: intOr(d.turn), step: intOr(d.step) },
          data: { main: sid === mainSid(), isError, argsHash: call?.argsHash ?? null, errorCode, derived: C.derivedOfTool(tool), gate }, // Mem 工具的结果 'mem'（v1.3）
          author: 'tool:' + tool, relayer: 'host', readers: ['fish'], readersBy: 'strictest',
          occurredAt, status: isError ? 'error' : 'ok', hash: C.contentHash(key, msg.content), size: { chars: textChars(msg.content) },
        })
        if (r !== null) counts.toolResults++
        return
      }
      case 'assistant/message': {
        if (!on || !isObj(d.usage)) return
        const msg = isObj(d.message) ? d.message : {}
        const u = d.usage
        const src = isObj(msg.source) ? msg.source : {}
        const cx = ctxBy.get(sid) ?? { provider: modelOr(src.provider), model: modelOr(src.model) }
        const r = w.append('usage', {
          ref: { layer: 'dsh', sessionId: C.sessionRef(key, sid), seq, msgId: idOr(msg.id) },
          data: {
            main: sid === mainSid(), hers: it.hers === true, provider: cx.provider, model: cx.model, interrupted: d.interrupted === true,
            input: numOr(u.inputTokens), output: numOr(u.outputTokens), total: numOr(u.totalTokens),
            cacheRead: numOr(u.cacheReadTokens), cacheWrite: numOr(u.cacheWriteTokens), reasoning: numOr(u.reasoningTokens),
          },
          author: 'provider', relayer: 'host', occurredAt, status: 'reported',
        })
        if (r !== null) counts.usage++
        return
      }
      case 'turn/end': {
        const col = collectors.get(sid)
        collectors.delete(sid)
        const lists = col?.readers ?? []
        const ids = col?.ids ?? []
        const mixed = new Set(lists.map((l) => [...l].sort().join('\u0000'))).size > 1
        const readersStrict = lists.length > 0 ? C.intersectReaders(lists) : null
        if (!on) return
        const reason = isObj(d.reason) && typeof d.reason.kind === 'string' && REASON_RE.test(d.reason.kind) ? d.reason.kind : null
        const r = w.append('op', {
          ref: { layer: 'dsh', action: 'turn', sessionId: C.sessionRef(key, sid), turn: intOr(d.turn) ?? col?.turn ?? null },
          data: {
            main: sid === mainSid(), startSeq: col?.startSeq ?? null, endSeq: seq, reason, utterances: ids,
            readersUnion: C.unionReaders(lists) ?? [], readersStrict, mixed,
            gate: isObj(it.gate) ? it.gate : null, // P1：这一轮结束前最后一次 turnGate(mergeTurns(自己的, 桥的))，不写地址
          },
          author: 'host', occurredAt, status: 'closed', derivedFrom: ids,
        })
        if (r !== null) counts.turns++
        return
      }
      // ---- P1：门的几行。只在 deny / would-deny、退回、开关变了时来；不记正文、参数、路径、号码
      case 'gate-made': {
        if (!on) return
        w.append('gate-made', {
          ref: { layer: 'gate', sessionId: C.sessionRef(key, d.sid), callId: idOr(d.callId), tool: d.tool, turn: intOr(d.turn), by: d.by },
          data: d.fields, author: 'plugin', relayer: null, readers: null, readersBy: 'n/a',
          occurredAt, status: d.status, hash: d.hasArgs ? C.argsHash(key, d.args) : null, size: null,
        })
        return
      }
      case 'gate-op': {
        if (!on) return
        const ref = d.action === 'gate-downgrade'
          ? { layer: 'gate', action: d.action, sessionId: C.sessionRef(key, d.sid), callId: idOr(d.callId), tool: d.tool }
          : { layer: 'gate', action: d.action }
        w.append('op', { ref, data: d.fields, author: 'plugin', occurredAt, status: d.status })
        return
      }
      default:
        return
    }
  }

  // ---------------------------------------------------------------- 当天用量
  let usageState = null
  const USAGE_FILE = () => join(root, 'plugin', 'usage-daily.json')
  function cursorOf(c) {
    return isObj(c) && typeof c.name === 'string' && FILE_RE.test(c.name) && Number.isSafeInteger(c.offset) && c.offset >= 0 ? { name: c.name, offset: c.offset } : null
  }
  function loadUsage(tz) {
    const u = C.readJson(USAGE_FILE())
    const ok = isObj(u) && u.schema === 1 && u.tzOffsetMin === tz && isObj(u.days) && isObj(u.cursors)
    return {
      cursors: { plugin: ok ? cursorOf(u.cursors.plugin) : null, proxy: ok ? cursorOf(u.cursors.proxy) : null },
      days: ok ? u.days : {},
    }
  }
  /** 只读到 cap 为止：readRows 看到的文件大小换成 cap，end 照样停在窗口里最后一个完整行后面。 */
  function cappedFs(F, cap) {
    const o = Object.create(F)
    o.fstatSync = (...a) => {
      const s = F.fstatSync(...a)
      return { size: Math.min(s.size, cap) }
    }
    return o
  }
  /** 从游标接着读一条流，回 usage 行；游标原地前移（停在完整行末尾）。 */
  function readStream(stream) {
    const F = fsBase()
    const out = []
    const files = C.listLedgerFiles(join(root, stream), { fs: F })
    if (!Array.isArray(files) || files.length === 0) return out
    const rowMax = C.LIMITS?.rowMax ?? 1_048_576
    let cur = usageState.cursors[stream]
    let i0 = 0
    let off0 = 0
    if (cur !== null) {
      const idx = files.findIndex((f) => f.name === cur.name)
      if (idx >= 0) {
        i0 = idx
        off0 = Math.min(cur.offset, files[idx].size)
      } else {
        const k = fileKey(cur.name)
        i0 = files.findIndex((f) => cmpKey(fileKey(f.name), k) > 0)
        if (i0 < 0) return out
      }
    }
    let budget = USAGE_READ_BUDGET
    for (let i = i0; i < files.length && budget > 0; i++) {
      const f = files[i]
      const from = i === i0 ? off0 : 0
      if (from >= f.size) { cur = { name: f.name, offset: f.size }; continue }
      const cap = Math.min(f.size, from + budget)
      const r = C.readRows(f.file, { fs: cappedFs(F, cap), from })
      if (r.error) break // 读不了：游标不动，下次再试
      for (const row of r.rows) if (row.kind === 'usage') out.push(row)
      budget -= Math.max(0, r.end - from)
      if (r.end < f.size) {
        if (cap < f.size) {
          // 预算用完了；窗口里一整行都没有、而且窗口比一行的上限还大 → 外来的超长半截，跳过这一段
          cur = { name: f.name, offset: r.end === from && cap - from > rowMax ? cap : r.end }
          break
        }
        if (i === files.length - 1) { cur = { name: f.name, offset: r.end }; break } // 最新一卷的半行：停在它开头，补完以后再读
        cur = { name: f.name, offset: f.size } // 旧卷尾巴上的半截不会再补完了，跳过
        continue
      }
      cur = { name: f.name, offset: r.end }
    }
    usageState.cursors[stream] = cur
    return out
  }
  const zeroProvider = () => ({ requests: 0, total: 0, cached: 0, creation: 0, uncached: 0, output: 0, side: 0 })
  const zeroDsh = () => ({ messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 })
  function sumInto(t, s) {
    for (const k of Object.keys(t)) if (typeof t[k] === 'number') t[k] = finite(t[k]) + finite(s?.[k])
  }
  function topSessions(bs) {
    return Object.fromEntries(Object.entries(bs)
      .sort((a, b) => b[1].requests - a[1].requests || b[1].total - a[1].total || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, 20))
  }
  function mergeDays(into, add) {
    for (const [day, D] of Object.entries(add ?? {})) {
      const T0 = isObj(into[day]) ? into[day] : {}
      const T = { provider: isObj(T0.provider) ? T0.provider : {}, dsh: isObj(T0.dsh) ? T0.dsh : {}, bySession: isObj(T0.bySession) ? T0.bySession : {}, cost: null }
      for (const [k, e] of Object.entries(D.provider ?? {})) {
        const t = zeroProvider()
        sumInto(t, T.provider[k])
        sumInto(t, e)
        T.provider[k] = t
      }
      for (const [k, e] of Object.entries(D.dsh ?? {})) {
        const t = zeroDsh()
        sumInto(t, T.dsh[k])
        sumInto(t, e)
        T.dsh[k] = t
      }
      for (const [k, e] of Object.entries(D.bySession ?? {})) {
        const o = isObj(T.bySession[k]) ? T.bySession[k] : {}
        T.bySession[k] = { main: o.main === true || e?.main === true, requests: finite(o.requests) + finite(e?.requests), total: finite(o.total) + finite(e?.total) }
      }
      T.bySession = topSessions(T.bySession)
      into[day] = T
    }
    const keep = Object.keys(into).sort().slice(-USAGE_DAYS)
    const out = {}
    for (const day of keep) out[day] = into[day]
    return out
  }
  function costOf(D, prices) {
    if (!isObj(prices)) return null
    const by = {}
    let any = false
    for (const [k, e] of Object.entries(D.provider ?? {})) {
      const p = prices[k]
      if (!isObj(p)) continue
      const rate = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)
      const r = { input: rate(p.input), cacheRead: rate(p.cacheRead), cacheWrite: rate(p.cacheWrite), output: rate(p.output) }
      if (Object.values(r).some((v) => v === null)) continue
      const per = typeof p.per === 'number' && Number.isFinite(p.per) && p.per > 0 ? p.per : 1_000_000
      const cur = typeof p.currency === 'string' && CURRENCY_RE.test(p.currency) ? p.currency : 'USD'
      const amount = (finite(e.uncached) * r.input + finite(e.cached) * r.cacheRead + finite(e.creation) * r.cacheWrite + finite(e.output) * r.output) / per
      by[cur] = Math.round((finite(by[cur]) + amount) * 1e6) / 1e6
      any = true
    }
    return any ? by : null
  }
  function updateUsage(config, tz) {
    if (usageState === null) usageState = loadUsage(tz)
    const rows = []
    for (const s of ['plugin', 'proxy']) for (const r of readStream(s)) rows.push(r)
    const add = rows.length > 0 ? C.rollupUsage(rows, { tzOffsetMin: tz, days: USAGE_DAYS }) : {}
    usageState.days = mergeDays(usageState.days, add ?? {})
    for (const D of Object.values(usageState.days)) D.cost = costOf(D, config.prices)
    const day = C.localDay(nowMs(), tz)
    const T = usageState.days[day]
    let total = 0
    if (isObj(T)) for (const e of Object.values(T.provider ?? {})) total += finite(e.total)
    const lim = config.dailyInputLimit
    const overLimit = typeof lim === 'number' && Number.isFinite(lim) && lim > 0 && total > lim
    usageToday.day = day
    usageToday.overLimit = overLimit
    const doc = {
      schema: 1, tzOffsetMin: tz, at: C.isoOf(nowMs()),
      cursors: { plugin: usageState.cursors.plugin, proxy: usageState.cursors.proxy },
      days: usageState.days,
      limit: { dailyInputLimit: typeof lim === 'number' && Number.isFinite(lim) ? lim : null, overLimit },
    }
    if (!C.writeJsonAtomic(USAGE_FILE(), doc)) counts.stateWriteFailed++
  }

  // ---------------------------------------------------------------- 写者、心跳
  const dormant = (ws) => ws.state === 'no-root' || (ws.state === 'off' && (ws.reason === 'no-meta' || ws.reason === 'no-salt'))
  function openW() {
    instance.id = C.randomInstance()
    instance.procStart = C.procStartIso()
    writer = C.openWriter({ root, writer: 'plugin', version: PLUGIN_VERSION, instance: instance.id, procStart: instance.procStart })
    usable = !dormant(writer.state())
    if (!usable) clearQueue()
  }
  function writeHeartbeat(ws) {
    const hb = {
      schema: 1, pid: process.pid, instance: instance.id, procStart: instance.procStart, at: C.isoOf(nowMs()),
      version: PLUGIN_VERSION, coreVersion: C.VERSION,
      hooks: { ...hooks },
      state: ws.state, reason: ws.reason, root: C.maskPath(root, HOME),
      writer: {
        epoch: ws.epoch, lseq: ws.lseq, written: ws.written, buffered: ws.buffered, bufferedBytes: ws.bufferedBytes, dropped: ws.dropped,
        droppedByKind: ws.droppedByKind, errors: ws.errors, tornFixed: ws.tornFixed, lockTakeovers: ws.lockTakeovers, lockLost: ws.lockLost, seqFrom: ws.seqFrom,
      },
      main: { known: mainSid() !== null },
      queue: { pending: pending(), maxPending: queueStat.maxPending, dropped: queueStat.dropped },
      counts: { ...counts },
      configBad,
      usageToday: { day: usageToday.day ?? C.localDay(nowMs(), writer.meta?.tzOffsetMin ?? 0), overLimit: usageToday.overLimit },
      gate: gateStatusSafe(), // P1
    }
    if (!C.writeJsonAtomic(join(root, 'plugin', 'heartbeat.json'), hb)) counts.stateWriteFailed++
  }
  function beat() {
    if (disposed || phase !== 'ready') return
    if (writer !== null) writer.tick()
    if (writer === null || dormant(writer.state())) {
      try { writer?.close('reopen') } catch { /* */ }
      openW()
      schedule()
    }
    const ws = writer.state()
    try { noteMode(true) } catch { G.internalErrors++ } // P1：开机第一次读到开关、之后档位变了，写 op/gate-mode（写者 on 才写得进）
    const holds = ws.state === 'on' || (ws.state === 'off' && ws.reason === 'off-file') // 只有拿着锁的实例写心跳
    if (!holds) return
    const { config, bad } = C.readConfig(root)
    if (bad) configBad++
    const tz = writer.meta?.tzOffsetMin
    if (ws.state === 'on' && Number.isInteger(tz)) {
      try { updateUsage(config, tz) } catch { counts.internalErrors++ }
    }
    writeHeartbeat(writer.state())
  }

  // ---------------------------------------------------------------- 起、停
  function coreOk(core) {
    if (!core || core.SCHEMA !== 1 || typeof core.VERSION !== 'string' || !(core.VERSION.startsWith('0.1.') || core.VERSION.startsWith('0.2.'))) return false
    const need = ['ledgerRoot', 'openWriter', 'classifyUserMessage', 'utteranceHash', 'contentHash', 'argsHash', 'sessionRef', 'unionReaders',
      'intersectReaders', 'isoOf', 'localDay', 'readConfig', 'readJson', 'writeJsonAtomic', 'listLedgerFiles', 'readRows', 'rollupUsage',
      'maskPath', 'randomInstance', 'procStartIso', 'derivedOfTool']
    return need.every((k) => typeof core[k] === 'function')
  }
  function onCore(core) {
    if (disposed) return
    if (!coreOk(core)) { phase = 'mismatch'; clearQueue(); return }
    C = core
    // 0.2.5：身份配置模式下账和门用同一个根（onIdentity 定的，可能是 null = 不写账）；否则照旧问核心
    const r = ID_SRC !== null ? { root: GROOT.root } : C.ledgerRoot({ env: ENV, selfFile: SELF, liveFile: LIVE, home: HOME })
    if (!isObj(r) || typeof r.root !== 'string') { phase = 'no-root'; clearQueue(); return }
    root = r.root
    phase = 'ready'
    openW()
    try { beat() } catch { counts.internalErrors++ } // 启动时马上写一次心跳
    schedule()
  }
  // 找 ledger-core / audience 的顺序（0.2.4；前一步找到了就不往下）：
  //   1. 环境变量 FISH_LEDGER_CORE / FISH_LEDGER_AUDIENCE：给了就只认它；不是绝对路径就当载不上（不往下找）。
  //   2. 本地插件旧布局：本文件上一级的 fish-ledger-core/ 里的 ledger-core.mjs、audience.mjs（文件在才算）。
  //   3. npm 装的包：从本文件的位置按 Node 的规则解析裸名 @mochi-fish/ledger-core、@mochi-fish/audience
  //      （package.json 的 dependencies 钉的那个版本；解析不出来、解析出来的文件不在都往下走）。
  //   4. 仓库 packages/ 布局：本文件上一级的 ledger-core/ledger-core.mjs、audience/audience.mjs（最后一步，载不上就按没有核心 / 没有 audience）。
  // 载上来的模块照旧要过 coreOk / audienceOk（版本、导出都核），对不上一样按没有。
  function resolveBare(spec) {
    try {
      const url = typeof import.meta.resolve === 'function'
        ? import.meta.resolve(spec)
        : pathToFileURL(createRequire(import.meta.url).resolve(spec)).href
      if (typeof url !== 'string' || !url.startsWith('file:')) return null
      const p = fileURLToPath(url)
      return nodeFs.existsSync(p) ? p : null
    } catch {
      return null
    }
  }
  function resolveDep(envName, legacyFile, bareName, pkgDir, pkgFile) {
    const fromEnv = process.env[envName]
    if (fromEnv) return fromEnv
    if (legacyFile !== null) {
      const legacy = join(dirname(SELF), '..', 'fish-ledger-core', legacyFile)
      if (nodeFs.existsSync(legacy)) return legacy
    }
    const bare = resolveBare(bareName)
    if (bare !== null) return bare
    return join(dirname(SELF), '..', pkgDir, pkgFile)
  }
  function loadCore() {
    const p = resolveDep('FISH_LEDGER_CORE', 'ledger-core.mjs', '@mochi-fish/ledger-core', 'ledger-core', 'ledger-core.mjs')
    if (!isAbsolute(p)) return Promise.reject(new Error('FISH_LEDGER_CORE must be absolute'))
    return import(pathToFileURL(p).href)
  }
  // 0.2.5：身份配置模式要的 @mochi-fish/config（FISH_LEDGER_CONFIG 只给测试；没有本机老布局那一步）
  function loadConfigMod() {
    const p = resolveDep('FISH_LEDGER_CONFIG', null, '@mochi-fish/config', 'config', 'index.mjs')
    if (!isAbsolute(p)) return Promise.reject(new Error('FISH_LEDGER_CONFIG must be absolute'))
    return import(pathToFileURL(p).href)
  }
  function loadFactStoreMod() {
    const p = resolveDep('FISH_LEDGER_FACT_STORE', 'fact-store.mjs', '@mochi-fish/ledger-core/fact-store', 'ledger-core', 'fact-store.mjs')
    if (!isAbsolute(p)) return Promise.reject(new Error('FISH_LEDGER_FACT_STORE must be absolute'))
    return import(pathToFileURL(p).href)
  }
  /** 0.2.5：读身份配置、定根（门和账同一个）。出什么错都按线上、没有根（门 enforce、不写账） */
  function onIdentity(m) {
    if (disposed) return
    let r = null
    try {
      if (!m || typeof m.loadIdentity !== 'function' || typeof m.ledgerRootOf !== 'function') {
        idState = 'no-config'
      } else if (ID_SRC.file === null) {
        idState = 'bad-config'
      } else {
        const id = m.loadIdentity({ file: ID_SRC.file, home: HOME, env: {} })
        idState = id?.ok === true ? 'ok' : (typeof id?.why === 'string' && REASON_RE.test(id.why) ? id.why : 'bad')
        if (Array.isArray(id?.problems)) idProblems = id.problems.filter(isStrNE).slice(0, 5)
        if (id?.ok === true && typeof m.bridgeView === 'function') idQq = m.bridgeView(id)?.ownerQq ?? null
        // 身份配置读不出（没有主人）时 ledgerRootOf 不认它写的根，落到缺省根；和桥同一个算法，两边还是同一个根
        r = m.ledgerRootOf(id, { env: ENV, home: HOME })
      }
    } catch {
      idState = 'error'
      r = null
    }
    const root = isObj(r) && isStrNE(r.root) && isAbsolute(r.root) ? resolve(r.root) : null
    const why = isObj(r) && typeof r.why === 'string' && REASON_RE.test(r.why) ? r.why : (idState === 'error' ? 'error' : 'no-config')
    setGateRoot({ root, why, live: true })
  }
  // 0.3.0：起来以后各说一次。门、账本、身份哪样没开都写明缺什么、怎么补
  const REINSTALL = '重装一遍：dsh plugin --profile <你的 profile> add @mochi-fish/fish-ledger'
  const PATCH_AT = '<DSH 的数据目录，缺省 ~/.dsh>/profiles/<你的 profile>/cordis.patch.yml'
  const NEW_BOOK = '第一次用的话跑一次 dsh plugin --profile <你的 profile> exec fish-ledger-init "身份文件的绝对路径"'
  const ID_WHY = {
    'no-config': '@mochi-fish/config 载不上。' + REINSTALL,
    'bad-config': '插件配置的 identityFile 是空的，或者不是一段字', 'bad-path': '路径要写绝对的，或者 ~/ 开头', 'no-file': '没写身份文件在哪',
    unreadable: '文件不在，或者没有权限读', 'too-large': '文件太大了，是不是指错了', 'not-utf8': '文件不是 UTF-8 编码', 'not-json': '文件不是合格的 JSON', invalid: '有几处写得不对',
  }
  const NO_ROOT_WHY = {
    conflict: '环境变量 FISH_LEDGER_DIR 和身份文件里的 ledgerRoot 指的不是同一个目录。留一个，或者改成一样的',
    'env-relative': '环境变量 FISH_LEDGER_DIR 要写绝对路径',
    'dsh-home': '设了 DSH_HOME，就没有缺省的账本目录了。在身份文件里写 ledgerRoot',
    'fish-home': '设了 DSH_FISH_HOME，就没有缺省的账本目录了。在身份文件里写 ledgerRoot',
  }
  /** 身份配置那一步整个没走成（config 载不上、identityFile 写空了）：根也就没去定，账不记，原因在身份那句里说 */
  const rootUnasked = () => GROOT.why === 'no-config' || GROOT.why === 'error'
  function report() {
    if (disposed) return
    if (FISH_HOME_BAD) say('warn', '插件配置的 fishHome 没用上：要写绝对路径，或者 ~/ 开头。先照 dsh-fish 平时的位置找')
    if (ID_SRC !== null && idState !== 'ok') {
      const more = idProblems.length > 0 ? '：' + idProblems.join('；') : ''
      say('warn', `身份配置没用上${ID_SRC.file === null ? '' : `（${shown(ID_SRC.file)}）`}：${ID_WHY[idState] ?? '读的时候出错了'}${more}。门照样挡，${rootUnasked() ? '不记账' : '账本按没写 ledgerRoot 找'}。改好以后重启 DSH`)
    }
    reportGate()
    reportBook()
  }
  let homeChecked = false
  /** 宿主的插件列表里有没有开着的 dsh-fish。列表读不到是 null */
  function fishInstalled() {
    try { return [...ctx.get('loader').entries()].some((e) => e.options.name === '@ssamurias/dsh-fish' && !e.options.disabled) } catch { return null }
  }
  /** dsh-fish 头一回启动时，它的家比我们起得晚，所以第一次心跳（一分钟）再看。没装 dsh-fish 的没有家是正常的，只进宿主日志，不上终端 */
  function checkHome() {
    if (homeChecked) return
    homeChecked = true
    if (nodeFs.existsSync(FISH_HOME)) return
    const fish = fishInstalled()
    if (fish === false) {
      say('info', `没装 dsh-fish，或者停用了，也没找到她的家（${shown(FISH_HOME)}）。门和账本没有她的会话可管，这样是正常的。以后装上它，重启 DSH 就认得`)
      return
    }
    say(fish ? 'warn' : 'info', `没找到她的家（${shown(FISH_HOME)}）。门和账本靠它认她的会话，认不出就什么都不管。${fish ? '' : '没装 dsh-fish 的不用管；'}数据放在别处的，在 ${PATCH_AT} 里写 - { id: fish-ledger, config: { fishHome: '数据目录下的 home' } }，原来写的别的配置留着，再重启 DSH`)
  }
  function reportGate() {
    if (gatePhase !== 'on' || A === null) {
      say('warn', '门没开：载不上 @mochi-fish/audience，或者版本对不上。' + REINSTALL)
      return
    }
    const cfg = gateCfg()
    const file = GATE_FILE === null ? 'gate.json' : shown(GATE_FILE)
    if (cfg.source === 'bad') say('warn', `${file} 读不懂，${cfg.mode === 'off' ? '门没开' : '先按真挡来'}。写法见 https://github.com/mochi-fish/fish-sessionless/blob/main/docs/zh/audience-gate.md`)
    else if (cfg.source === 'not-live') {
      say('warn', `门没开，因为没有身份配置：插件配置里没写 identityFile，环境变量 FISH_IDENTITY_FILE 也没设。别人说话引起的那几轮，这个插件现在什么工具都不挡。要开的话，写一份身份文件（写法见 https://github.com/mochi-fish/fish-sessionless/blob/main/packages/config/SCHEMA.md ），在 ${PATCH_AT} 里写 - { id: fish-ledger, config: { identityFile: '身份文件的绝对路径' } }，装了 fish-bridge 的两边写同一个，再重启 DSH`)
    } else {
      const how = cfg.mode === 'enforce' ? '门开着，别人说话引起的那几轮照挡' : cfg.mode === 'audit' ? '门只记不挡' : '门关着'
      say('info', how + (cfg.source === 'gate.json' ? `（${file} 里写的是 ${cfg.mode}）` : '（没有 gate.json，缺省就是真挡）'))
    }
    const down = downgradeOf(cfg)
    if (cfg.mode === 'enforce' && down.level !== null) say('warn', `门还停在退过一步的样子（${down.at}）：${LOOSER[down.level]}。${rearmHint(down.at)}`)
  }
  function reportBook() {
    if (phase === 'no-core' || phase === 'mismatch') say('warn', `不记账：@mochi-fish/ledger-core ${phase === 'mismatch' ? '版本对不上' : '载不上'}。${REINSTALL}`)
    else if (phase === 'no-root') {
      const why = NO_ROOT_WHY[GROOT.why]
      if (why !== undefined) say('warn', '不记账：' + why)
      else if (!rootUnasked()) say('info', '不记账：没给账本目录。要记就在身份文件里写 ledgerRoot。' + NEW_BOOK)
    }
    if (phase !== 'ready' || writer === null) return
    const { state, reason } = writer.state()
    const at = shown(root)
    if (state === 'no-root') say('warn', `不记账：账本目录不在（${at}）。以前记过账的，先把原来那个目录整个找回来，别重建；${NEW_BOOK}。不用重启，一分钟内自己接上`)
    else if (reason === 'no-meta' || reason === 'no-salt') say('warn', `不记账：${at} 里的 ${reason === 'no-salt' ? 'salt' : 'meta.json'} 不在，或者读不懂。把备份的那一份放回来，别重建：换了 salt，旧账就认不出是谁的了`)
    else if (state === 'locked') say('warn', `不记账：${at} 正被另一个 DSH 写着。同一本账只能一个写，关掉多开的那个，过一两分钟这边自己接上`)
    else if (reason === 'off-file') say('info', `不记账：${at} 里放着 off 文件。删掉它就接着记`)
    else if (state === 'on') say('info', `记账到 ${at}`)
    else say('warn', `不记账：${at} 写不进去（${reason ?? state}）。查一下磁盘和权限`)
    if (writer.key && idQq !== null && typeof C.ownerMatches === 'function' && !C.ownerMatches(writer.key, writer.meta, idQq)) {
      say('warn', `${at} 这本账的主人，和身份文件里的主人 QQ 对不上（一边有号一边没有也算）。fish-bridge 会停掉它那半本账。换回原来的身份文件，或者在 ledgerRoot 换一个还不存在的目录另建一本，旧的留着`)
    }
  }
  function start() {
    // P1：先载 audience（门不依赖账），载完（或确定载不上）再载核心：这样核心好了以后头一次心跳里就有门的状态、
    // 开机那一行 op/gate-mode 在心跳之前写进去，次序是定的。audience 是本机的一个文件、没有顶层 await，不会卡住核心。
    // 0.2.5：身份配置模式在这之前先载 config、定根（门第一次读开关以前根就定了）
    let aud
    if (ID_SRC === null) {
      try { aud = loadAudience() } catch (e) { aud = Promise.reject(e) }
    } else {
      let idp
      try { idp = loadConfigMod() } catch (e) { idp = Promise.reject(e) }
      aud = idp.then((m) => { try { onIdentity(m) } catch { onIdentity(null) } }, () => { onIdentity(null) }).then(() => loadAudience())
    }
    aud.then(
      (m) => { try { onAudience(m) } catch { gateFail('error') } },
      () => { gateFail('no-audience') },
    ).then(() => {
      if (disposed) return
      return loadCore().then(
        (core) => { try { onCore(core) } catch { phase = 'no-core'; clearQueue() } },
        () => { if (!disposed) { phase = 'no-core'; clearQueue() } },
      )
    }).then(report).catch(() => { counts.internalErrors++ })
    let factToolCleanups = []
    if (FACT_DB_FILE !== null) {
      loadFactStoreMod().then((FS) => {
        if (disposed || !FS || typeof FS.openFactStore !== 'function') {
          try { FS?.closeFactSqlWorkers?.() } catch { /* */ }
          return
        }
        FS_MOD = FS
        if (typeof ctx?.tools?.register === 'function') {
          factToolCleanups = registerContextTools(FS, FACT_DB_FILE)
        }
      }, () => { /* 选装模块载不上则不注册工具 */ })
    }
    timer = setInterval(() => {
      try { beat() } catch { counts.internalErrors++ }
      try { checkHome() } catch { counts.internalErrors++ }
    }, HEARTBEAT_MS)
    try { timer?.unref?.() } catch { /* */ }
    return () => {
      while (factToolCleanups.length > 0) {
        const fn = factToolCleanups.pop()
        try { if (typeof fn === 'function') fn() } catch { /* */ }
      }
      try { FS_MOD?.closeFactSqlWorkers?.() } catch { /* */ }
      try { clearInterval(timer) } catch { /* */ }
      timer = null
      try { drainSync(DRAIN_ON_DISPOSE_MS) } catch { counts.internalErrors++ }
      disposed = true
      try { writer?.close('dispose') } catch { /* */ }
      writer = null
      usable = false
      phase = 'disposed'
      clearQueue()
      gatePhase = 'disposed' // P1
      bootBuf.length = 0
    }
  }

  // ================================================================ P1：门（见 docs/zh/audience-gate.md）

  // ---------------------------------------------------------------- 位置（apply 那一刻定，和记账同一刻）
  const DSH_HOME_DIR = ENV.DSH_HOME || join(HOME, '.dsh') // 和桥 DSH_HOME 同一个认法
  const MEDIA_DIR = join(DSH_HOME_DIR, 'media', 'onebot') // 桥 ONEBOT_MEDIA_DIR
  const DOUBAO_DIR = join(DSH_HOME_DIR, 'media', 'doubao') // 桥 DOUBAO_OUT
  // 图库根（0.2.1；audience 1.3.0 的 memeHit 只放 send_meme 给的、字面上在这两个目录里的 absPath）：dsh-meme memes.js 的 defaultPacksDir、
  // bundledPacksDir 那两个缺省位置，和桥第 52 条的 GATE_MEME_DIRS 逐个相同（两边判断要一致）。设置里另配的 packsDir、memeRoot 不认（往严的方向错）
  const MEME_DIRS = Object.freeze([join(ENV.DSH_MEME_HOME || HOME, '.dsh', 'meme-packs'), join(DSH_HOME_DIR, 'profiles', 'desktop', 'node_modules', 'dsh-meme', 'memes')])
  const LOCAL_PATH = Object.freeze(WIN ? { resolve: win32.resolve, sep: win32.sep } : { resolve, sep })
  // 门的根：{ root, why, live }。live 是「按线上算」（gate.json 不在 / 读不出 / 根不在都按 enforce，门算配过）。
  // 0.2.4 的老路 live 只在 why 是 'live' 时为真；0.2.5 的身份配置模式一律 live，根在 onIdentity 里定（定之前是 null、why 'starting'）
  const TOMBSTONES_ENV = isStrNE(process.env.FISH_TOMBSTONES_DIR) ? resolve(process.env.FISH_TOMBSTONES_DIR) : null
  const READERS_ENV = isStrNE(process.env.FISH_READERS_DIR) ? resolve(process.env.FISH_READERS_DIR) : null
  let GROOT, GATE_FILE, OWN_STATE, BRIDGE_STATE, TOMBSTONES_DIR, READERS_DIR
  function setGateRoot(g) {
    GROOT = Object.freeze({ root: g.root, why: g.why, live: g.live === true })
    GATE_FILE = GROOT.root === null ? null : join(GROOT.root, 'gate.json')
    OWN_STATE = GROOT.root === null ? null : join(GROOT.root, 'plugin', 'gate-state.json')
    BRIDGE_STATE = GROOT.root === null ? null : join(GROOT.root, 'bridge', 'gate-state.json')
    TOMBSTONES_DIR = TOMBSTONES_ENV ?? (GROOT.root !== null ? join(GROOT.root, 'tombstones') : null)
    READERS_DIR = READERS_ENV ?? (GROOT.root !== null ? join(GROOT.root, 'readers') : null)
    gcache.key = null
    gcache.cfg = null
  }

  let A = null // audience 模块
  let gatePhase = 'starting' // starting | on | no-audience | error | disposed
  let audPath = null
  let audSha = null
  let selfTestResult = null
  let gState = null // A.newState() 那种（只在内存里）
  const handed = new Map() // 会话之间递的消息 id → 递的那一刻算不算她自己的（见 noteHanded）
  const runners = new Map() // 派出去的会话 → 派它的主会话；听过一句别的就是 false，再也不算（见 noteHeard）
  const ownerTalk = new Map() // 会话 → { on, group, others }：这一轮是不是只有主人在说话（见 noteTalk）
  const bootBuf = [] // audience 载完以前到的她会话的事件
  const bootLost = new Set() // 存不下、被丢过事件的会话：载完以后整个按「表丢了」
  const turnEndGate = new Map() // sid → turn/end 那一刻这一轮的类别（给 op/turn）
  const execSeen = new Map() // callId → true：tools/execute 看到过（派发了）
  const resultFacts = new Map() // callId → { executed }：tools/result 那一刻定下的
  const roundsSeen = new Map() // 'sid|startSeq' → true：每轮第一次判
  let ownDown = null // 自己这一份退回记号（根不在时只有这一份）
  let downVolatile = false
  let modeSeen = null // 上一次写进 op/gate-mode 的开关
  let localVerdicts = null
  const G = {
    decided: 0, passed: 0, allowed: 0, denied: 0, wouldDeny: 0, offCalls: 0,
    byClass: { open: 0, watch: 0, gate: 0 }, byKind: {},
    byTool: Object.create(null), byRule: Object.create(null), tableMiss: Object.create(null),
    ownerMisblock: 0, misblockOneSided: 0, ownerPresentBlocked: 0, uncertain: 0, uncertainBlocked: 0, retryNoSnapBlocked: 0,
    uncertainKinds: Object.create(null),
    disagree: 0, skew: 0, versionSkew: 0, switchBad: 0, ownerMismatch: 0, ownerUnverified: 0,
    backstop: 0, textFixed: 0, internalErrors: 0, lastDenyAt: null,
    urlResolve: { asked: 0, public: 0, local: 0, timeout: 0, failed: 0, shared: 0 }, // audience 1.4.0：url-public 解析的计数（不记主机名；shared 是借桥那一份的次数）
    endogenous: {
      checked: 0,
      tombstoned: 0,
      filteredRows: 0,
      fallbackReplaced: 0,
      readersWritten: 0,
      byTool: Object.create(null),
    },
  }
  // audience 1.4.0 起：url-public 的解析器。node:dns 的 promises.lookup 每次现取（测试的 netguard 换得掉），
  // A 和 AAAA 都问（A.lookupResolver）；FISH_LEDGER_TEST=1 时测试钩子可给 lookup
  const URL_TIMEOUT_MS = 2500
  let urlResolverMemo = null
  function urlResolver() {
    const h = testHook()
    if (typeof h?.lookup === 'function') return A.lookupResolver(h.lookup)
    return (urlResolverMemo ??= A.lookupResolver((host, o) => nodeDns.promises.lookup(host, o)))
  }
  // 0.2.2：桥（local-bridge 第 59 条）在时，同一次调用借它那一份解析（globalThis[Symbol.for('local-bridge/url-look')]）：
  // 桥已经问过这个名字就接着用那一个结果，不另起 getaddrinfo（DNS 卡住时不多占 libuv 的线程）；超时也共用桥那一份剩下的（群轮最坏约 2.5 秒，不是 5 秒）。
  // 借来的只是地址表，判定照旧是这里的 A.resolveUrlPublic；桥不在、借不到就自己问（和原来一样）。计数 urlResolve.shared
  const URL_SHARE = Symbol.for('local-bridge/url-look')
  function urlLookOf(exec) {
    try {
      const f = globalThis[URL_SHARE]
      if (typeof f !== 'function') return null
      const s = f(exec)
      if (typeof s?.look !== 'function' || typeof s.left !== 'function') return null
      const left = Number(s.left())
      return { look: s.look, left: Number.isFinite(left) ? Math.max(0, Math.min(URL_TIMEOUT_MS, left)) : URL_TIMEOUT_MS }
    } catch {
      return null
    }
  }
  const NEXT = Object.freeze({ kind: 'next' })
  const DENY = Object.freeze({ kind: 'deny' })
  const strOr = (v) => (typeof v === 'string' && v !== '' ? v : undefined)
  const isoAt = (ms) => { try { return C !== null ? C.isoOf(ms) : new Date(ms).toISOString() } catch { return null } }
  const toolOf = (exec) => { try { return typeof exec?.name === 'string' && TOOL_RE.test(exec.name) ? exec.name : '?' } catch { return '?' } }

  // ---------------------------------------------------------------- 载 audience
  function loadAudience() {
    const p = resolveDep('FISH_LEDGER_AUDIENCE', 'audience.mjs', '@mochi-fish/audience', 'audience', 'audience.mjs')
    if (!isAbsolute(p)) return Promise.reject(new Error('FISH_LEDGER_AUDIENCE must be absolute'))
    audPath = p
    return import(pathToFileURL(p).href)
  }
  const AUD_FNS = ['audienceOfMessage', 'newState', 'turnReduce', 'turnOf', 'turnGate', 'mergeTurns', 'disagreeOf', 'rowOf', 'toolVerdict',
    'finalVerdict', 'blockClassOf', 'heardHard', 'gateConfig', 'selfTest']
  function audienceOk(m) {
    if (!m || typeof m.AUDIENCE_VERSION !== 'string' || !m.AUDIENCE_VERSION.startsWith('1.')) return false
    if (typeof m.GATE_TEXT !== 'string' || typeof m.GATE_TEXT_ID !== 'string' || !isObj(m.GATE_INFO) || !isObj(m.GATE_CODES)) return false
    if (!Array.isArray(m.AUDIENCE_KINDS) || !Array.isArray(m.AUTO_AUDIT)) return false
    return AUD_FNS.every((k) => typeof m[k] === 'function')
  }
  function onAudience(m) {
    if (disposed) return
    if (!audienceOk(m)) { gateFail('no-audience'); return }
    try { audSha = createHash('sha256').update(nodeFs.readFileSync(audPath)).digest('hex') } catch { audSha = null }
    A = m
    gState = A.newState()
    selfTestResult = A.selfTest() === 'ok' ? 'ok' : 'fail'
    for (const k of A.AUDIENCE_KINDS) if (typeof k === 'string') G.byKind[k] = 0
    gatePhase = 'on'
    const buf = bootBuf.splice(0)
    for (const it of buf) {
      try { reduceOne(it.sid, it.event, it.session) } catch { G.internalErrors++; dropSession(it.sid) }
    }
    for (const sid of bootLost) dropSession(sid)
    bootLost.clear()
  }
  function gateFail(state) {
    if (gatePhase === 'starting' || state === 'error') gatePhase = state
    bootBuf.length = 0
    bootLost.clear()
  }

  // ---------------------------------------------------------------- 开关 gate.json（每次 statSync，变了才重读；见 docs/zh/audience-gate.md「三档开关」）
  const gcache = { key: null, cfg: null }
  // 根的初值（0.2.4 的老路当场定；身份配置模式先是 null，onIdentity 再定）
  if (ID_SRC === null) {
    const g = gateRootOf({ env: ENV, selfFile: SELF, liveFile: LIVE, home: HOME })
    setGateRoot({ root: g.root, why: g.why, live: g.why === 'live' })
  } else {
    setGateRoot({ root: null, why: 'starting', live: true })
  }
  function statKey(p) {
    try {
      const s = nodeFs.statSync(p)
      return `f:${s.mtimeMs}:${s.ctimeMs}:${s.size}:${s.ino}`
    } catch (e) {
      return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? 'none' : 'err:' + String(e?.code ?? '?')
    }
  }
  function rootPresent() {
    if (GROOT.root === null) return false
    try { return nodeFs.statSync(GROOT.root).isDirectory() } catch (e) { return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) }
  }
  function gateCfg() {
    let rootMissing = false
    let key = 'no-root-path'
    if (GATE_FILE !== null) {
      rootMissing = GROOT.live && !rootPresent()
      key = rootMissing ? 'root-missing' : statKey(GATE_FILE)
    } else if (GROOT.live) {
      rootMissing = true // 0.2.5：按线上算、却没有根（身份配置模式里算不出根）：和根不在一样，门 enforce
      key = 'root-missing'
    }
    if (gcache.cfg !== null && gcache.key === key) return gcache.cfg
    let raw = null
    if (GATE_FILE !== null && !rootMissing && key !== 'none') {
      try { raw = nodeFs.readFileSync(GATE_FILE, 'utf8') } catch (e) { raw = e && e.code === 'ENOENT' ? null : false }
    }
    const cfg = A.gateConfig(raw, { why: GROOT.live ? 'live' : GROOT.why, rootMissing })
    if (cfg.bad > 0 || cfg.source === 'bad') G.switchBad++
    gcache.key = key
    gcache.cfg = cfg
    return cfg
  }

  // ---------------------------------------------------------------- 退回的状态（见 docs/zh/audience-gate.md「主人那一轮被误挡」）
  const scache = new Map()
  /** → null（不存在）| 'bad'（读不出）| 对象 */
  function readState(p) {
    if (p === null) return null
    const key = statKey(p)
    const hit = scache.get(p)
    if (hit !== undefined && hit.key === key) return hit.val
    let val
    if (key === 'none') val = null
    else {
      try {
        let s = nodeFs.readFileSync(p, 'utf8')
        if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
        const v = JSON.parse(s)
        val = isObj(v) ? v : 'bad'
      } catch (e) {
        val = e && e.code === 'ENOENT' ? null : 'bad'
      }
    }
    scache.set(p, { key, val })
    return val
  }
  /** 两份记号（自己的、桥的）和内存里自己那份里，比 rearm 新的才算；级别不同取放得少的 uncertain-only */
  function downgradeOf(cfg) {
    const rearm = typeof cfg?.rearm === 'number' ? cfg.rearm : null
    const levels = []
    let at = null
    let atMs = -Infinity
    for (const st of [readState(OWN_STATE), readState(BRIDGE_STATE), ownDown]) {
      if (!isObj(st) || typeof st.downgradedAt !== 'string') continue
      const t = Date.parse(st.downgradedAt)
      if (!Number.isFinite(t) || (rearm !== null && !(t > rearm))) continue
      levels.push(A.AUTO_AUDIT.includes(st.downgradeLevel) ? st.downgradeLevel : 'uncertain-only')
      if (t > atMs) { atMs = t; at = st.downgradedAt.slice(0, 40) }
    }
    if (levels.length === 0) return { level: null, at: null }
    return { level: levels.includes('uncertain-only') ? 'uncertain-only' : 'all', at }
  }
  const LOOSER = { all: '全部只记不挡', 'uncertain-only': '认不清是谁引起的那几轮只记不挡，群、来客、弹幕照挡' }
  /** 怎么收回来。gate.json 的 rearm 不早于退回那一刻就算收回（见 downgradeOf）；桥可能晚一点也退过，所以叫人写改的那一刻 */
  function rearmHint(at) {
    if (GATE_FILE === null || !rootPresent()) return '没有账本目录，这一步只记在内存里：看过没事，重启 DSH 就收回来了'
    const how = statKey(GATE_FILE) === 'none' ? `新建 ${shown(GATE_FILE)}，写 {"schema":1,"mode":"enforce","rearm":"${at}"}` : `在 ${shown(GATE_FILE)} 里加上 "rearm": "${at}"`
    return `看过没事要收回来，${how}，时间换成你改它的那一刻，不用重启`
  }
  function downgradeNow(exec, sid, J, reason) {
    const at = isoAt(nowMs())
    const level = A.AUTO_AUDIT.includes(J.cfg?.autoAudit) ? J.cfg.autoAudit : 'uncertain-only'
    const rule = typeof J.v?.rule === 'string' ? J.v.rule : null
    const doc = { schema: 1, writer: 'plugin', at, downgradedAt: at, downgradeLevel: level, downgradeReason: reason, downgradeRule: rule }
    ownDown = doc
    let ok = false
    if (OWN_STATE !== null && rootPresent()) {
      try { nodeFs.mkdirSync(join(GROOT.root, 'plugin')) } catch { /* 已经有了；建不了下面写不进就算 volatile */ }
      ok = writeJsonAtomicLocal(OWN_STATE, doc)
    }
    downVolatile = !ok
    enqueueGate({
      type: 'gate-op', action: 'gate-downgrade', sid, callId: exec?.callId, tool: toolOf(exec), status: 'downgraded',
      fields: { level, reason, rule, kinds: J.gate.kinds.slice(), mode: J.cfg?.mode ?? null },
    })
    say('warn', `有主人在的一轮差点被门挡下（工具 ${toolOf(exec)}，这一轮里有认不清的来源），门自己退了一步：${LOOSER[level]}。${ok ? '重启以后也还是这样。' : ''}${rearmHint(at)}`)
    return level
  }

  // ---------------------------------------------------------------- 桥发布的、heard
  function bridgeGate() {
    try {
      const b = globalThis[BRIDGE_GATE_SYM]
      return isObj(b) && b.v === 1 ? b : null
    } catch {
      return null
    }
  }
  function bridgeTurn(bg, sid) {
    try { return bg !== null && bg.bySession instanceof Map ? (bg.bySession.get(sid) ?? null) : null } catch { return null }
  }
  function heardNow(cfg, bg) {
    const published = bg !== null && isObj(bg.heard) ? bg.heard : null
    return A.heardHard({ sticky: cfg.heardSticky, gateState: readState(BRIDGE_STATE), published })
  }

  // ---------------------------------------------------------------- 轮次表（session/event 同步归约）
  function dropSession(sid) {
    remember(runners, bareSid(sid), false) // 漏了一句，说不准它听过什么；头一句就漏了的也算
    remember(ownerTalk, sid, { on: false, group: false, others: true }) // 漏掉的那句可能是别人的，等这一轮完了再重新算
    try {
      if (gState === null || !(gState.sessions instanceof Map) || !gState.sessions.has(sid)) return
      const sessions = new Map(gState.sessions)
      sessions.delete(sid)
      gState = { ...gState, tick: gState.tick + 1, sessions }
    } catch {
      gState = A !== null ? A.newState() : null
    }
  }
  function ownerSums(sid) {
    const S = gState?.sessions?.get(sid)
    return {
      m: (S?.turn?.ownerMismatch ?? 0) + (S?.pending?.ownerMismatch ?? 0),
      u: (S?.turn?.ownerUnverified ?? 0) + (S?.pending?.ownerUnverified ?? 0),
    }
  }
  function stashTurnGate(sid) {
    try {
      const g = A.turnGate(A.mergeTurns(A.turnOf(gState, sid), bridgeTurn(bridgeGate(), sid)), gateCfg())
      turnEndGate.delete(sid)
      turnEndGate.set(sid, { cls: g.cls, kinds: g.kinds.slice(), ownerPresent: Boolean(g.ownerPresent || g.catPresent), single: g.single !== null, uncertain: g.uncertain === true, n: intOr(g.n) })
      while (turnEndGate.size > COLLECTORS_MAX) turnEndGate.delete(turnEndGate.keys().next().value)
    } catch {
      G.internalErrors++
    }
  }
  function takeTurnGate(sid) {
    const g = turnEndGate.get(sid)
    turnEndGate.delete(sid)
    return g ?? null
  }
  /** 0.2.5：桥发布的 mediaOf（audience 1.4.3 的 ctx.mediaOf：桥路由消息、翻记录时记下的附件名）；没有就 undefined */
  function bridgeMediaOf(bg) {
    try {
      const f = bg !== null ? bg.mediaOf : undefined
      return typeof f === 'function' ? (src) => f(src) : undefined
    } catch {
      return undefined
    }
  }
  // ---- 她派出去跑腿的那条会话（和桥第 52 条的 gateOwn 一个判法；两边都算才算）----
  // 交代的话是宿主替主会话递过去的（agent-message），消息上看不出是哪一轮派的，audience 按认不清挡，跑腿的就连 read 都用不了。
  // 下面几样都对上，才把这一条当成她自己的话；差一样、说不清，照旧按认不清：
  //   1. 主会话递的，那条会话也是主会话开的；
  //   2. 递的那一刻，主会话正在跑的那一轮只有主人或她自己。不看 gate.json：把派活的工具加进 allowTools、把群放宽了的，群友的轮派出去的照样不算；
  //   3. 它手上只剩 RUNNER_TOOLS 这几样看的工具（fish-subagent 收窄过）。
  // 它交回来的结果同理：收的是派它的主会话，它从派出去到这一刻听到的每一句都是这样认下来的（runners）。
  const RUNNER_TOOLS = new Set(['read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch'])
  const RELAYS = new Set(['agent-message', 'subagent-settled'])
  const bareSid = (v) => (typeof v === 'string' ? v.trim().replace(/^session-/, '') : '')
  const isMain = (v) => bareSid(v) !== '' && bareSid(v) === bareSid(mainSid())
  const agentOf = (sid) => { try { return ctx.get?.('agents')?.get?.(sid) ?? null } catch { return null } }
  /** 宿主替会话递的，没写明是别人说的 */
  const relayed = (m) => RELAYS.has(m?.source?.kind) && (m.source.principal ?? null) === null
  function fromMain(session, m) {
    const h = session?.header
    return m.source.kind === 'agent-message' && isMain(m.source.senderSessionId) && h?.origin === 'subagent' && isMain(h.parentSession)
  }
  /** 拿不到工具表就不算 */
  function onlyLooks(sid) {
    try {
      const agent = agentOf(sid)
      const t = agent.ctx.tools
      const names = typeof t.view === 'function' ? [...t.view(agent).visible.keys()] : t.getAll(agent).map((d) => d.name)
      return names.length > 0 && names.every((n) => RUNNER_TOOLS.has(n))
    } catch {
      return false
    }
  }
  function remember(map, key, value) {
    map.set(key, value)
    while (map.size > HANDED_MAX) map.delete(map.keys().next().value)
  }
  /**
   * 第 2 条在消息进它收件箱的那一刻就定下来：宿主是同步写的，主会话这时还停在派活的那个工具里。
   * 不能等 user/message 到了再看：那时主会话那一轮多半已经完了（真宿主上就是），子会话正忙着的还会更晚，主会话可能已经换了别人的一轮，或者反过来。
   * 结果也在进主会话收件箱的那一刻定：之后它又听了别人的话，不改已经交回来的这一份。
   * 头一次见到时定，以后不改：没办完的消息宿主会再塞回来一次。会话刚恢复、还没登记成 agent 时塞回来的是重启以前的旧消息，不算现在派的。
   */
  function noteHanded(sid, session, inserted) {
    for (const m of inserted) {
      const id = m?.id
      if (!RELAYS.has(m?.source?.kind) || !isStrNE(id) || handed.has(id)) continue
      const from = m.source.senderSessionId
      let ok = false
      if (relayed(m) && fromMain(session, m) && agentOf(sid) !== null) {
        const own = A.turnOf(gState, from)
        const turn = A.mergeTurns(own, bridgeTurn(bridgeGate(), from))
        ok = own !== null && turn?.skew !== true && A.turnGate(turn, A.POLICY_DEFAULT).cls === 'open'
      } else if (relayed(m) && runners.get(bareSid(from)) === bareSid(sid)) {
        ok = agentOf(from) === null || onlyLooks(from) // 跑完的，宿主先收掉它再递结果，这时已经找不到它了
      }
      remember(handed, id, ok)
    }
  }
  /** 这一条按她自己的话算。交代的话还要看工具表：宿主拼好这一步的工具才写 user/message，这时已经定了 */
  const herWords = (sid, session, data) => isStrNE(data?.id) && handed.get(data.id) === true && relayed(data) && (isMain(sid) || (fromMain(session, data) && onlyLooks(sid)))
  /**
   * 一条会话听到一句（归约以后叫；只有派出去的那几条用得上）。头一句要在它新开的第一轮里：重启以后接着跑的、带着别处记录分出来的，前面听过什么不知道，不算。
   * 不是她的话（主人在那边直接打的、点的「继续」也在内），这条会话以后交回来的都不算
   */
  function noteHeard(sid, session, data, own) {
    if (['ignore', 'instructions'].includes(A.audienceOfMessage(data).kind)) return
    const id = bareSid(sid)
    remember(runners, id, own && (runners.get(id) ?? (A.turnOf(gState, sid)?.n === 1 && bareSid(session.header?.parentSession))))
  }
  // ---- 这一轮是不是从头到尾只有主人在说话（只管翻旧话末尾那句「私聊里也有」，不管放不放行）----
  // 主人在群里叫她，门按群算；这里要分得更细，群友的话一个字都没掺进来才算，不然群友能拿提问试出私聊里有没有某件事。
  // 记号 a 是主人自己的话。x 也是主人发的，但带着别人的（引用了群友，附着大家刚才聊的），不算。
  // 转发进来的聊天记录，桥照样标 a，这里按字认：里面多半有别人的话。
  // 认不出的、失败重来的、她自己起的，都当有别人。没看见这一轮开头，或者漏过事件，也不算。
  const FORWARDED_RE = /\[合并转发|一段合并转发（编号/ // onebot 展开时写的，和桥的 heardBodyOf 认的一样
  function noteTalk(sid, event) {
    const t = { on: false, group: false, others: false, ...ownerTalk.get(sid) }
    if (event.type === 'turn/start') t.on = true // 两轮之间先到的话算进这一轮，所以不清
    else if (event.type === 'turn/end') Object.assign(t, { on: false, group: false, others: false })
    else if (event.type === 'user/message') {
      const r = A.audienceOfMessage(event.data, { ownerChat: strOr(bridgeGate()?.ownerChat) })
      if (r.kind === 'ignore' || r.kind === 'instructions') return // 没有谁在说话
      const said = Array.isArray(event.data?.content) ? event.data.content.map((b) => strOr(b?.text) ?? '').join('\n') : String(event.data?.content ?? '')
      const owner = r.kind === 'owner' && !r.ownerUnverified && (r.gate === 'a' || r.why === 'desk' || r.why === 'say')
      if (FORWARDED_RE.test(said)) t.others = true
      else if (r.kind === 'group' && r.gate === 'a') t.group = true
      else if (!owner) t.others = true
    } else return
    remember(ownerTalk, sid, t)
  }
  /** 主人在一个群里问的，这一轮又没有别人的话。桥那边的表也要这么看 */
  function onlyOwnerAsked(exec) {
    const { sid } = execSession(exec)
    const t = ownerTalk.get(sid)
    if (t === undefined || !t.on || !t.group || t.others) return false
    const turn = turnFor(exec, sid, bridgeGate())
    return turn !== null && turn.skew !== true && turn.kinds.every((k) => k === 'group' || k === 'owner' || k === 'instructions')
  }
  /** 一次调用看的那一轮：两边的表合起来。跑腿的那条会话靠上面才算她自己的轮，只管那几样看的工具；别的（原话库、回忆、日记）照旧按认不清 */
  function turnFor(exec, sid, bg) {
    const turn = A.mergeTurns(A.turnOf(gState, sid), bridgeTurn(bg, sid))
    const runner = exec?.agent?.session?.header?.origin === 'subagent' && turn !== null && turn.kinds.includes('self')
    return runner && !RUNNER_TOOLS.has(exec.name) ? null : turn
  }
  function reduceOne(sid, given, session) {
    if (given.type === INBOX_EVENT) { noteHanded(sid, session, given.data.inserted); return }
    const own = given.type === 'user/message' && herWords(sid, session, given.data)
    const event = own ? { ...given, data: { ...given.data, source: { kind: 'schedule' } } } : given
    if (event.type === 'turn/end') stashTurnGate(sid)
    const before = ownerSums(sid)
    const bg = bridgeGate()
    gState = A.turnReduce(gState, sid, event, { ownerChat: strOr(bg?.ownerChat), ownerSession: strOr(bg?.ownerSession), config: gateCfg(), mediaOf: bridgeMediaOf(bg) })
    const after = ownerSums(sid)
    if (after.m > before.m) G.ownerMismatch += after.m - before.m
    if (after.u > before.u) G.ownerUnverified += after.u - before.u
    if (event.type === 'user/message') noteHeard(sid, session, event.data, own)
    noteTalk(sid, event)
  }
  function gateEvent(session, event) {
    if (testThrow('gateReduce')) throw new Error('fish-ledger test throw') // 入口、内层 try 之外
    if (disposed) return
    if (event === null || typeof event !== 'object' || typeof event.type !== 'string') return
    // 收件箱的事件很多，只看会话之间递的
    if (event.type === INBOX_EVENT ? !(Array.isArray(event.data?.inserted) && event.data.inserted.some((m) => RELAYS.has(m?.source?.kind))) : !GATE_EVENT_TYPES.has(event.type)) return
    const sid = String(session?.id ?? '')
    if (sid === '' || !isHers(sid, session)) return
    if (gatePhase === 'starting') {
      // 登没登记成 agent 只有这一刻知道，载完再补就晚了：没登记的是重启以前的旧话，先记成不算（见 noteHanded）
      if (event.type === INBOX_EVENT && agentOf(sid) === null) for (const m of event.data.inserted) if (isStrNE(m?.id)) handed.set(m.id, false)
      if (bootBuf.length >= BOOT_EVENTS_MAX) bootLost.add(bootBuf.shift().sid)
      bootBuf.push({ sid, event, session })
      return
    }
    if (gatePhase !== 'on') return
    try { reduceOne(sid, event, session) } catch { G.internalErrors++; dropSession(sid) }
  }
  /** 门的 session/event 监听者：漏了一条事件就把这个会话的表丢掉（下一次调用按「表丢了」，看桥的表，也没有就挡） */
  const gateListener = (session, event) => {
    try {
      gateEvent(session, event)
    } catch {
      G.internalErrors++
      try {
        const sid = String(session?.id ?? '')
        if (gatePhase === 'starting') bootLost.add(sid) // 攒着的事件还没补，现在丢了一会儿又会补回来，等补完再丢
        dropSession(sid)
      } catch { /* 怪形状的会话 */ }
    }
  }

  // ---------------------------------------------------------------- 一次调用（见 docs/zh/audience-gate.md「判定次序」）
  function execSession(exec) {
    try {
      const session = exec?.agent?.session
      const sid = String(session?.id ?? '')
      if (sid === '') return { sid: '', hers: false }
      return { sid, hers: isHers(sid, session) }
    } catch {
      return { sid: '', hers: false }
    }
  }
  function visibleFor(exec) {
    return (nm) => {
      let svc
      try { svc = ctx?.tools } catch { return true } // 注入拿不到：按看得到（按表判，偏严）
      if (svc === null || svc === undefined || typeof svc.get !== 'function') return true
      try { return svc.get(nm, exec?.agent, exec?.toolSet) !== undefined } catch { return true }
    }
  }
  function judge(exec, sid, given, urlCheck) {
    const cfg = gateCfg()
    const bg = bridgeGate()
    const own = A.turnOf(gState, sid)
    const br = bridgeTurn(bg, sid)
    const merged = turnFor(exec, sid, bg)
    const gate = A.turnGate(merged, cfg)
    const heard = heardNow(cfg, bg)
    const down = downgradeOf(cfg)
    const v = A.toolVerdict({ name: exec?.name, arguments: exec?.arguments }, gate, {
      config: cfg, heard, visible: visibleFor(exec), hidden: bg !== null ? bg.hidden : undefined, media: gState.media,
      path: LOCAL_PATH, home: HOME, fishHome: FISH_HOME, mediaDir: MEDIA_DIR, doubaoDir: DOUBAO_DIR, memeDirs: MEME_DIRS, urlCheck,
    }, given)
    const action = A.finalVerdict(v, gate, { mode: cfg.mode, downgrade: down.level })
    return { cfg, bg, own, br, merged, gate, heard, down, v, action, disagree: A.disagreeOf(own, br, cfg) === true, oneSided: br === null }
  }
  function verdictMap() {
    try {
      let m = globalThis[GATE_VERDICTS_SYM]
      if (m === undefined || m === null) {
        m = new WeakMap()
        globalThis[GATE_VERDICTS_SYM] = m
      }
      if (m instanceof WeakMap) return m
    } catch {
      /* 挂不上全局：留在自己这里（桥看不到，按「没有判定」自己判） */
    }
    return (localVerdicts ??= new WeakMap())
  }
  function verdictOf(exec) {
    try { return exec !== null && typeof exec === 'object' ? (verdictMap().get(exec) ?? null) : null } catch { return null }
  }
  /** 每一次调用都留一条判定 */
  function leave(exec, action, rule, J, by = 'plugin-pre') {
    try {
      if (exec === null || typeof exec !== 'object') return
      const g = J?.gate
      verdictMap().set(exec, Object.freeze({
        v: 1, by, action, rule: typeof rule === 'string' ? rule : null, cls: g?.cls ?? null,
        kinds: Object.freeze(Array.isArray(g?.kinds) ? g.kinds.slice() : []), startSeq: g?.startSeq ?? null,
        uncertainKinds: Object.freeze(Array.isArray(g?.uncertainKinds) ? g.uncertainKinds.slice() : []), // 0.3.0：桥照它看认不清的是不是只有会话之间递的话
        needArgs: J?.v?.needArgs === true, hard: J?.v?.hard === true, code: action === 'deny' ? (A?.GATE_CODES?.plugin ?? null) : null,
      }))
    } catch {
      G.internalErrors++
    }
  }
  function denyDecision() {
    return { kind: 'deny', reason: A.GATE_TEXT, info: { ...A.GATE_INFO, code: A.GATE_CODES.plugin } }
  }
  const gateContent = () => [{ type: 'text', text: 'Error: ' + A.GATE_TEXT }]

  function bump(obj, key, max) {
    if (Object.hasOwn(obj, key)) { obj[key]++; return }
    const keys = Object.keys(obj)
    if (keys.length >= max) {
      let min = keys[0]
      for (const k of keys) if (obj[k] < obj[min]) min = k
      delete obj[min]
    }
    obj[key] = 1
  }
  function bumpTool(tool, action) {
    let e = G.byTool[tool]
    if (e === undefined) {
      const keys = Object.keys(G.byTool)
      if (keys.length >= 60) {
        const tot = (k) => G.byTool[k].denied + G.byTool[k].wouldDeny + G.byTool[k].allowed
        let min = keys[0]
        for (const k of keys) if (tot(k) < tot(min)) min = k
        delete G.byTool[min]
      }
      e = G.byTool[tool] = { denied: 0, wouldDeny: 0, allowed: 0 }
    }
    if (action === 'deny') e.denied++
    else if (action === 'would-deny') e.wouldDeny++
    else if (action === 'allow') e.allowed++
  }
  function firstInRound(sid, gate) {
    const k = `${sid}|${gate.startSeq}`
    if (roundsSeen.has(k)) return false
    roundsSeen.set(k, true)
    while (roundsSeen.size > ROUNDS_SEEN_MAX) roundsSeen.delete(roundsSeen.keys().next().value)
    return true
  }

  // 认不清的只有这几种时，来路看得见，本来就该挡，算「主人也在、按设计挡」，门不因此退一步：
  // 会话之间递的话（平常用 fish-subagent 就会有）、重启后宿主自动续跑的那句、宿主写明不是主人说的（看 LiveShare 分享的人）、
  // 群友和来客经 dsh-fish 的 /say 递的。算误挡的话，别人插一句就能让门自己放松。还有别的认不清的、判定自己出错的，照旧算误挡
  const TRACED = /^(?:kind\|(?:agent-message|subagent-settled|team-message|session-auto-resume)$|(?:principal|say)\|)/
  const tracedOnly = (gate) => gate.uncertainKinds.length > 0 && gate.uncertainKinds.every((u) => TRACED.test(u))
  // dsh-fish 1.4.6 起，主人在它页面上说的话才带记号；更早的和来客的分不开，只能一起挡。真挡到了就说一声，不然看不出是它太老
  let oldSayLooked = false
  function oldSay(gate) {
    if (oldSayLooked || !Array.isArray(gate.uncertainKinds) || !gate.uncertainKinds.includes('say|user')) return
    oldSayLooked = true
    let version
    try { version = JSON.parse(nodeFs.readFileSync(join(dirname(FISH_HOME), 'instance.json'), 'utf8')).version } catch { return /* 看不出版本就不说 */ }
    const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number)
    if (v && (v[0] - 1 || v[1] - 4 || v[2] - 6) < 0) say('warn', `dsh-fish ${v.join('.')} 太老，分不出它页面上的话是你说的还是来客说的，刚才那一轮按来客挡了她的工具。把 dsh-fish 更新到 1.4.6 或更新的版本`)
  }
  /** 计数、gate-made 行、退回 */
  function settle(exec, sid, J, by, args, executed) {
    const { v, gate } = J
    // 第一次主人轮误挡：这一次也照退回以后的档走（和桥一样，「误挡一出现就不再误挡」）。
    // 归类按重算之前的 action 记（bc），各项计数、gate-made 行按重算以后的 action；J.action 改成重算以后的，preFirst / preSecond / failStep 照它留判定、回决定。
    let bc = null
    try { bc = A.blockClassOf(J.action, v, gate) } catch { bc = null }
    let normBc = bc === 'catMisblock' ? 'ownerMisblock' : bc === 'catPresentBlocked' ? 'ownerPresentBlocked' : bc
    if (normBc === 'ownerMisblock' && v.failClosed !== true && tracedOnly(gate)) normBc = 'ownerPresentBlocked'
    let downReason = null
    if (normBc === 'ownerMisblock') downReason = J.oneSided ? 'misblockOneSided' : 'ownerMisblock'
    if (downReason !== null && J.down?.level === null) {
      const level = downgradeNow(exec, sid, J, downReason)
      J.down = { level, at: isoAt(nowMs()) }
      try { J.action = A.finalVerdict(v, gate, { mode: J.cfg?.mode, downgrade: level }) } catch { /* 重算出错：照原来的 action */ }
    }
    const action = J.action
    G.decided++
    if (action === 'off') G.offCalls++
    else if (action === 'pass') G.passed++
    else if (action === 'allow') G.allowed++
    else if (action === 'deny') G.denied++
    else if (action === 'would-deny') G.wouldDeny++
    if (Object.hasOwn(G.byClass, gate.cls)) G.byClass[gate.cls]++
    if (firstInRound(sid, gate)) {
      for (const k of gate.kinds) if (Object.hasOwn(G.byKind, k)) G.byKind[k]++
      if (gate.uncertain === true && Array.isArray(gate.uncertainKinds)) for (const u of gate.uncertainKinds) bump(G.uncertainKinds, String(u).slice(0, 90), 50)
    }
    if (gate.uncertain === true) G.uncertain++
    if (J.disagree) G.disagree++
    if (isObj(J.merged) && J.merged.skew === true) G.skew++
    if (J.bg !== null && J.bg !== undefined && typeof J.bg.audienceVersion === 'string' && J.bg.audienceVersion !== A.AUDIENCE_VERSION) {
      G.versionSkew++
      say('warn', `fish-bridge 用的受众判定是 ${J.bg.audienceVersion.slice(0, 20)}，fish-ledger 用的是 ${A.AUDIENCE_VERSION}，两边不一样。判法不一致的时候按更严的来，有些该放的会被挡。把 fish-bridge 和 fish-ledger 一起升：dsh plugin --profile <你的 profile> add @mochi-fish/fish-bridge @mochi-fish/fish-ledger`)
    }
    if (action !== 'off' && typeof v.rule === 'string') bump(G.byRule, v.rule, 100)
    const tool = toolOf(exec)
    if (v.miss === true) bump(G.tableMiss, tool, 100)
    if (action === 'deny' || action === 'would-deny' || action === 'allow') bumpTool(tool, action)
    if (normBc === 'ownerMisblock') {
      if (J.oneSided) G.misblockOneSided++
      else G.ownerMisblock++
    } else if (normBc === 'ownerPresentBlocked') G.ownerPresentBlocked++
    else if (normBc === 'uncertainBlocked') {
      G.uncertainBlocked++
      if (gate.retryNoSnap === true) G.retryNoSnapBlocked++
    }
    if (action === 'deny') {
      G.lastDenyAt = isoAt(nowMs())
      oldSay(gate)
    }
    if (action === 'deny' || action === 'would-deny') {
      enqueueGate({
        type: 'gate-made', sid, callId: exec?.callId, tool, turn: gate.n, by, status: action === 'deny' ? 'denied' : 'would-deny',
        hasArgs: args !== undefined, args,
        fields: {
          mode: J.cfg?.mode ?? null, cls: gate.cls, kinds: gate.kinds.slice(), rule: typeof v.rule === 'string' ? v.rule : null, row: v.row ?? null,
          miss: v.miss === true, hard: v.hard === true, ownerPresent: Boolean(gate.ownerPresent || gate.catPresent), blockClass: normBc, uncertain: gate.uncertain === true,
          disagree: J.disagree === true, failClosed: v.failClosed === true, downgrade: J.down?.level ?? null, textId: A.GATE_TEXT_ID,
          executed: by === 'plugin-post' ? executed !== false : false,
        },
      })
    }
  }
  function enqueueGate(data) {
    if (disposed) return
    if (!(phase === 'starting' || (phase === 'ready' && usable))) return
    const bytes = 512 + (typeof data.args === 'string' ? data.args.length * 2 : 0)
    enqueue({ sid: typeof data.sid === 'string' ? data.sid : '', hers: true, type: data.type, seq: null, time: nowMs(), data, bytes })
  }
  /** op/gate-mode：开机第一次读到开关、之后 mode / source / rearm / autoAudit 变了。心跳里直接写，pre-execute 里排队写 */
  function noteMode(direct) {
    if (gatePhase !== 'on' || A === null) return
    const cfg = gateCfg()
    const k = `${cfg.mode}|${cfg.source}|${cfg.rearm}|${cfg.autoAudit}`
    if (modeSeen !== null && modeSeen.k === k) return
    const fields = { from: modeSeen === null ? null : modeSeen.mode, to: cfg.mode, source: cfg.source, by: cfg.by, bad: cfg.bad, rearm: cfg.rearm, autoAudit: cfg.autoAudit }
    if (direct) {
      if (phase !== 'ready' || writer === null) return
      let st = null
      try { st = writer.state().state } catch { st = null }
      if (st !== 'on') return // 写者没开：下一次心跳再看
      writer.append('op', { ref: { layer: 'gate', action: 'gate-mode' }, data: fields, author: 'plugin', occurredAt: isoAt(nowMs()), status: 'changed' })
    } else {
      if (disposed || !(phase === 'starting' || (phase === 'ready' && usable))) return
      enqueueGate({ type: 'gate-op', action: 'gate-mode', fields, status: 'changed' })
    }
    modeSeen = { k, mode: cfg.mode }
  }

  // ---------------------------------------------------------------- tools/pre-execute（prepend，最外层）
  function preFirst(exec) {
    if (testThrow('gateJudge')) throw new Error('fish-ledger test throw') // 测试：判定代码自己出错（内层 try 里面）
    if (gatePhase !== 'on' || A === null) {
      const err = gatePhase === 'error'
      leave(exec, err ? 'error' : 'no-audience', err ? 'gate-error' : 'no-audience', null)
      return NEXT
    }
    const { sid, hers } = execSession(exec)
    if (!hers) { leave(exec, 'pass', 'not-hers', null); return NEXT }
    const J = judge(exec, sid, undefined)
    try { noteMode(false) } catch { G.internalErrors++ }
    // 按参数判的：先让里面的人改完参数（桥补路径），再拿最后的参数判；第 0 步、off 档用不着等
    if (J.v.needArgs === true && J.v.hard !== true && J.action !== 'off') return { kind: 'wait', sid, given: exec?.arguments }
    settle(exec, sid, J, 'plugin-pre', exec?.arguments, false)
    leave(exec, J.action, J.v.rule, J)
    return J.action === 'deny' ? DENY : NEXT
  }
  function preSecond(exec, step, urlCheck) {
    const J = judge(exec, step.sid, step.given, urlCheck)
    // audience 1.4.0：公网地址核验（判定带 resolveUrl）、尚未附带 urlCheck、门不是 off：先不记、不留判定，由 preExecute 取回记录后再判一次
    if (urlCheck === undefined && typeof J.v.resolveUrl === 'string' && J.action !== 'off' && typeof A.resolveUrlPublic === 'function') return { kind: 'resolve', url: J.v.resolveUrl }
    settle(exec, step.sid, J, 'plugin-pre', step.given, false)
    leave(exec, J.action, J.v.rule, J)
    return J.action === 'deny' ? DENY : NEXT
  }
  /** 我们自己的判定代码出了错（不是 toolVerdict 的 failClosed）：桥的表说 open → 交给桥；否则按档位挡（见 docs/zh/audience-gate.md「出错时」） */
  function failStep(exec) {
    if (A === null || gatePhase !== 'on') { leave(exec, 'no-audience', 'no-audience', null); return NEXT }
    let action = 'deny'
    let J = null
    try {
      const { sid, hers } = execSession(exec)
      if (!hers) { leave(exec, 'pass', 'not-hers', null); return NEXT }
      const bg = bridgeGate()
      const br = bridgeTurn(bg, sid)
      let fresh = null
      try { fresh = gateCfg() } catch { fresh = gcache.cfg } // 开关尽量现读（档位要对），读不出用上一次的
      const gate = A.turnGate(br, fresh ?? undefined)
      if (gate.cls === 'open') { leave(exec, 'error', 'internal-error', { gate }); return NEXT }
      const cfg = fresh ?? { mode: GROOT.live ? 'enforce' : 'off', autoAudit: 'uncertain-only' }
      let down = { level: null, at: null }
      if (fresh !== null) { try { down = downgradeOf(fresh) } catch { /* 按没退回 */ } }
      const v = { verdict: 'deny', rule: 'internal-error', needArgs: false, hard: false, miss: false, failClosed: true, step: null, row: null, origin: null }
      action = A.finalVerdict(v, gate, { mode: cfg.mode, downgrade: down.level })
      J = { cfg, bg, own: null, br, merged: br, gate, heard: false, down, v, action, disagree: false, oneSided: br === null }
      settle(exec, sid, J, 'plugin-pre', exec?.arguments, false)
      action = J.action // 第一次主人轮误挡时 settle 退回以后重算过
    } catch {
      action = 'deny'
    }
    if (action === 'deny') { leave(exec, 'deny', 'internal-error', J); return DENY }
    leave(exec, 'error', 'internal-error', J) // 只记 / off：桥看到 error 会自己再判一次
    return NEXT
  }
  async function preExecute(exec, next) {
    if (testThrow('gatePre')) throw new Error('fish-ledger test throw') // 入口、内层 try 之外
    let step
    try { step = preFirst(exec) } catch { G.internalErrors++; step = failStep(exec) }
    if (step === DENY) return denyDecision()
    if (step.kind !== 'wait') return next()
    const d = await next() // 里面的人（桥补参数、dsh-fish 的 doing、宿主的等待）跑完；它们的错原样往外传
    if (!isObj(d) || d.kind !== 'allow') {
      // 里面已经是 deny / cancel / ask：更严的（或别人的）说了算，原样返回
      leave(exec, 'pass', 'inner:' + (isObj(d) && (d.kind === 'deny' || d.kind === 'cancel' || d.kind === 'ask') ? d.kind : 'other'), null)
      return d
    }
    let r
    try { r = preSecond(exec, step) } catch { G.internalErrors++; r = failStep(exec) }
    if (r !== null && typeof r === 'object' && r.kind === 'resolve') {
      // audience 1.4.0：解析（永不 reject；超时、出错都记成不放），再拿记录判一次。解析器自己出错按「我们的判定代码出错」走 failStep
      let rec = null
      try {
        G.urlResolve.asked++
        const sh = urlLookOf(exec)
        if (sh !== null) G.urlResolve.shared++
        rec = await A.resolveUrlPublic(r.url, sh?.look ?? urlResolver(), { timeoutMs: sh?.left ?? URL_TIMEOUT_MS })
        G.urlResolve[rec.ok ? 'public' : rec.why === 'dns-local' ? 'local' : rec.why === 'dns-timeout' ? 'timeout' : 'failed']++
      } catch { G.internalErrors++; rec = null }
      try { r = rec === null ? failStep(exec) : preSecond(exec, step, rec) } catch { G.internalErrors++; r = failStep(exec) }
    }
    return r === DENY ? denyDecision() : d
  }

  // ---------------------------------------------------------------- tools/post-execute（prepend；绝不抛、绝不回 value）
  function sameGateText(blocks) {
    return Array.isArray(blocks) && blocks.length === 1 && isObj(blocks[0]) && blocks[0].type === 'text' && blocks[0].text === 'Error: ' + A.GATE_TEXT
  }
  /** 我们挡下的：正文必须还是那句固定话；被里面改了就换回去，保留里面加的 additionalContexts（repeat-tool-reminder 的提醒挂在那里） */
  function fixText(d) {
    if (!isObj(d)) return d
    if (d.kind === 'block') {
      if (sameGateText(d.feedback) && isObj(d.info) && d.info.name === A.GATE_INFO.name && GATE_CODE_RE.test(String(d.info.code))) return d
      G.textFixed++
      const out = { kind: 'block', feedback: gateContent(), info: { ...A.GATE_INFO, code: A.GATE_CODES.plugin } }
      if (Array.isArray(d.additionalContexts) && d.additionalContexts.length > 0) out.additionalContexts = d.additionalContexts
      return out
    }
    if (d.kind === 'accept') {
      const hasContent = Object.hasOwn(d, 'content') && d.content !== undefined
      const hasValue = Object.hasOwn(d, 'value')
      if (!hasContent && !hasValue) return d
      if (hasContent && !hasValue && sameGateText(d.content)) return d
      G.textFixed++
      const out = { kind: 'accept', content: gateContent() } // 不带 value：失败的结果上换 value 宿主会抛 TypeError
      if (Array.isArray(d.additionalContexts) && d.additionalContexts.length > 0) out.additionalContexts = d.additionalContexts
      return out
    }
    return d
  }
  // ---------------------------------------------------------------- 0.2.3：D-02 单调撤回墓碑 + 内生受众过滤（不看 gate.json 的档位；0.2.4 起要门配过才做）
  const ENDOGENOUS_TOOLS = new Set(['her_recall', 'her_diary', 'her_people', 'her_note'])
  const ENDOGENOUS_FALLBACK = '这一轮的权限拿不到或没有记录，没拿到不等于没有'
  const ALSO_PRIVATE = '私聊里也有相关的，这里不列。'
  const BACKUPS_PATH_RE = /(?:^|[\\/])backups(?:[\\/]|$)/i

  function appendReadersRow(row) {
    try {
      const dir = root !== null ? join(root, 'readers') : READERS_DIR
      if (!isStrNE(dir) || BACKUPS_PATH_RE.test(dir)) return
      if (!isStrNE(row.msgId) && !isStrNE(row.rpcId) && !isStrNE(row.ledgerId)) return
      nodeFs.mkdirSync(dir, { recursive: true })
      const line = JSON.stringify({
        v: 1,
        ...(isStrNE(row.msgId) && row.msgId !== '?' ? { msgId: row.msgId } : {}),
        ...(isStrNE(row.rpcId) && row.rpcId !== '?' ? { rpcId: row.rpcId } : {}),
        ...(isStrNE(row.ledgerId) ? { id: row.ledgerId } : {}),
        ...(row.telegramText ? { telegramText: row.telegramText } : {}),
        readers: row.readers,
        at: row.occurredAt,
      }) + '\n'
      nodeFs.appendFileSync(join(dir, 'readers.jsonl'), line, 'utf8')
      G.endogenous.readersWritten++
    } catch {
      /* 写不进不影响主链 */
    }
  }

  let tombCache = { sig: '', ids: new Set(), markers: [] }
  function loadTombstoneIndex() {
    const dir = TOMBSTONES_DIR ?? (root !== null ? join(root, 'tombstones') : null)
    if (!isStrNE(dir) || BACKUPS_PATH_RE.test(dir)) return { ids: new Set(), markers: [] }
    let names = []
    try {
      names = nodeFs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') || f.endsWith('.json')).sort()
    } catch {
      return { ids: new Set(), markers: [] }
    }
    if (names.length === 0) return { ids: new Set(), markers: [] }
    const parts = []
    for (const f of names) {
      const fp = join(dir, f)
      if (BACKUPS_PATH_RE.test(fp)) continue
      parts.push(`${f}:${statKey(fp)}`)
    }
    const sig = parts.join('|')
    if (sig === tombCache.sig) return tombCache
    const ids = new Set()
    const markers = []
    for (const f of names) {
      const fp = join(dir, f)
      if (BACKUPS_PATH_RE.test(fp)) continue
      let raw = ''
      try { raw = nodeFs.readFileSync(fp, 'utf8') } catch { continue }
      if (f.endsWith('.json')) {
        try {
          const obj = JSON.parse(raw)
          const arr = Array.isArray(obj)
            ? obj
            : Array.isArray(obj?.seedTombstoneEventIds)
              ? obj.seedTombstoneEventIds.map((id) => ({ eventId: id }))
              : Array.isArray(obj?.items)
                ? obj.items
                : []
          for (const it of arr) collectTombEntry(it, ids, markers)
        } catch { /* ignore */ }
        continue
      }
      for (const line of raw.split('\n')) {
        const s = line.trim()
        if (!s) continue
        try { collectTombEntry(JSON.parse(s), ids, markers) } catch { /* ignore */ }
      }
    }
    tombCache = { sig, ids, markers }
    return tombCache
  }
  function collectTombEntry(it, ids, markers) {
    if (!isObj(it)) return
    if (it.recalled === false || it.active === false) return
    for (const k of ['eventId', 'msgId', 'onebotMsgId', 'id', 'ref', 'noteId']) {
      const v = it[k]
      if (typeof v === 'string' && v.trim() !== '') ids.add(v.trim())
      else if (typeof v === 'number' && Number.isFinite(v)) ids.add(String(v))
    }
    if (typeof it.marker === 'string' && it.marker.trim().length >= 2) markers.push(it.marker.trim())
    if (Array.isArray(it.markers)) {
      for (const m of it.markers) if (typeof m === 'string' && m.trim().length >= 2) markers.push(m.trim())
    }
  }

  let readersCache = { sig: '', byId: new Map() }
  function loadReadersIndex() {
    const dir = READERS_DIR ?? (root !== null ? join(root, 'readers') : null)
    if (!isStrNE(dir) || BACKUPS_PATH_RE.test(dir)) return new Map()
    let names = []
    try {
      names = nodeFs.readdirSync(dir).filter((f) => /^readers.*\.jsonl$/i.test(f)).sort()
    } catch {
      return new Map()
    }
    if (names.length === 0) return new Map()
    const sig = names.map((f) => `${f}:${statKey(join(dir, f))}`).join('|')
    if (sig === readersCache.sig) return readersCache.byId
    const byId = new Map()
    for (const f of names) {
      let raw = ''
      try { raw = nodeFs.readFileSync(join(dir, f), 'utf8') } catch { continue }
      for (const line of raw.split('\n')) {
        const s = line.trim()
        if (!s) continue
        try {
          const r = JSON.parse(s)
          if (!isObj(r) || !Array.isArray(r.readers)) continue
          const rds = r.readers.filter((x) => typeof x === 'string' && x !== '').map((x) => (x === 'cat' ? 'owner' : x))
          for (const k of ['eventId', 'id', 'msgId', 'rpcId', 'noteId', 'ref']) {
            if (typeof r[k] === 'string' && r[k].trim() !== '') byId.set(r[k].trim(), rds)
          }
        } catch { /* ignore */ }
      }
    }
    readersCache = { sig, byId }
    return byId
  }

  function extractResultText(d, result) {
    if (isObj(d) && Array.isArray(d.content)) {
      const parts = d.content.filter((b) => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => b.text)
      if (parts.length > 0) return parts.join('\n')
    }
    if (isObj(result) && Array.isArray(result.content)) {
      const parts = result.content.filter((b) => isObj(b) && b.type === 'text' && typeof b.text === 'string').map((b) => b.text)
      if (parts.length > 0) return parts.join('\n')
    }
    if (isObj(result?.value) && typeof result.value.text === 'string') return result.value.text
    return null
  }
  function replaceAcceptText(d, text) {
    if (!isObj(d) || d.kind !== 'accept') return d
    const out = { kind: 'accept', content: [{ type: 'text', text }] }
    if (Array.isArray(d.additionalContexts) && d.additionalContexts.length > 0) out.additionalContexts = d.additionalContexts
    return out
  }
  function extractStructuredItems(result) {
    const items = result?.value?.items ?? result?.items
    if (!Array.isArray(items)) return null
    return items.filter((it) => isObj(it))
  }
  function parseBulletBlocks(text, structuredItems = null) {
    const lines = String(text ?? '').split('\n')
    const head = []
    const blocks = []
    const tail = []
    let cur = null
    let inOps = false
    const rowItems = Array.isArray(structuredItems) ? structuredItems.filter((it) => it.section !== 'ops') : null
    const opsItems = Array.isArray(structuredItems) ? structuredItems.filter((it) => it.section === 'ops') : null
    const matchStructuredId = (pool, textLine) => {
      if (!pool || pool.length === 0) return null
      for (const it of pool) {
        const fullId = typeof it?.id === 'string' ? it.id.trim() : ''
        if (!fullId) continue
        if (textLine.includes(fullId)) return fullId
        const ref = typeof it?.ref === 'string' ? it.ref.trim() : ''
        if (ref && ref.length >= 3 && textLine.includes(ref)) return fullId
        const shortTail = fullId.replace(/^note-/, '').slice(-4)
        if (shortTail.length === 4 && textLine.includes(`#${shortTail}`)) return fullId
      }
      return null
    }
    for (const line of lines) {
      if (/^(?:另外|不过)，你自己的本子上记着（便条与约定）：/.test(line)) {
        if (cur !== null) { blocks.push(cur); cur = null }
        inOps = true
        blocks.push({ kind: 'ops-head', lines: [line], id: null })
        continue
      }
      if (line.startsWith('- ')) {
        if (cur !== null) blocks.push(cur)
        const stripped = line.replace(/｜覆盖 \d{1,3}%\s*$/, '')
        const idMatch = /（([^（）\s]{2,80})）\s*$/.exec(stripped)
        const arMatch = /｜(ar_[0-9a-zA-Z_-]{4,80})】/.exec(stripped)
        const noteMatch = /^- (#?[0-9a-zA-Z_-]{2,48})(?:[\s：:]|$)/.exec(stripped)
        const structuredId = matchStructuredId(inOps ? opsItems : rowItems, stripped)
        const regexId = idMatch ? idMatch[1] : arMatch ? arMatch[1] : noteMatch ? noteMatch[1].replace(/^#/, '') : null
        cur = {
          kind: inOps ? 'ops' : 'row',
          lines: [line],
          id: structuredId ?? regexId,
          rawId: idMatch ? idMatch[1] : arMatch ? arMatch[1] : noteMatch ? noteMatch[1] : null,
        }
        continue
      }
      if (cur !== null && (line.startsWith('  ') || line.startsWith('\t'))) {
        cur.lines.push(line)
        continue
      }
      if (cur !== null) {
        blocks.push(cur)
        cur = null
      }
      if (blocks.length === 0) head.push(line)
      else tail.push(line)
    }
    if (cur !== null) blocks.push(cur)
    return { head, blocks, tail }
  }
  function blockTombstoned(blk, tomb) {
    if (tomb.ids.size === 0 && tomb.markers.length === 0) return false
    if (blk.id !== null && (tomb.ids.has(blk.id) || tomb.ids.has('#' + blk.id))) return true
    if (blk.rawId !== null && tomb.ids.has(blk.rawId)) return true
    const joined = blk.lines.join('\n')
    for (const id of tomb.ids) {
      if (id.length >= 4 && (joined.includes(`（${id}）`) || joined.includes(id))) return true
    }
    for (const m of tomb.markers) {
      if (joined.includes(m)) return true
    }
    return false
  }
  function readersCoverTurn(rowReaders, singleAudience) {
    if (!Array.isArray(rowReaders) || rowReaders.length === 0) return false
    if (rowReaders.includes('*') || rowReaders.includes('public')) return true
    if (typeof singleAudience === 'string' && singleAudience !== '') return rowReaders.includes(singleAudience)
    return false
  }
  function bumpEndogenous(tool, field, delta = 1) {
    G.endogenous[field] = (G.endogenous[field] ?? 0) + delta
    let b = G.endogenous.byTool[tool]
    if (b === undefined) b = G.endogenous.byTool[tool] = { checked: 0, tombstoned: 0, filteredRows: 0, fallback: 0 }
    if (field === 'checked') b.checked += delta
    else if (field === 'tombstoned') b.tombstoned += delta
    else if (field === 'filteredRows') b.filteredRows += delta
    else if (field === 'fallbackReplaced') b.fallback += delta
  }

  /**
   * D-02 内生工具结果过滤：不看 gate.json 的档位（off / audit / enforce 一律生效）。
   * 0.2.4 起多一个前提：门配过（gateConfigured，见下）。没配过时工具结果原样不动。
   * 1) 所有轮（含主人私聊与她自己的轮）过滤 tombstones.jsonl 里已撤回 / 墓碑化的条目（含历史撤回条目与标记短语）；
   * 2) 非私密轮（rawGate.cls !== 'open' || rawGate.uncertain || rawGate.lost）执行 readers <= currentAudience：
   *    - her_diary / her_recall(kind=diary)：私密日记，直接回退诚实句；
   *    - her_people：缺逐条公开 readers 证明时回退诚实句；
   *    - her_note：仅记新便条（noteAddOnly）放行，其余读/改历史便条若无覆盖当前受众的 readers 则回退诚实句；
   *    - her_recall：逐条核对 readersIndex，剥除无 readers 或不覆盖当前轮受众的行及本子段；无剩余行时回退诚实句。
   */
  /**
   * 0.2.4：门配过没有。gateConfig 的 source 是 'not-live' 就是没配过：没有根（npm 装上、没设 FISH_LEDGER_DIR），
   * 或者根是 FISH_LEDGER_DIR 给的、根下没有 gate.json。线上那个根（live）一律算配过（gate.json 不在也算，和门按 enforce 一样往严里错）。
   * 0.2.5：身份配置模式（和桥一起装）也按线上算，一律配过。
   * 读开关出错：线上的根算配过，别的不算。
   */
  function gateConfigured() {
    try { return gateCfg().source !== 'not-live' } catch { return GROOT.live }
  }
  function endogenousPostFilter(exec, result, d) {
    if (gatePhase !== 'on' || A === null) return d
    if (!gateConfigured()) return d // 0.2.4：没配过（陌生人装上什么都没写）就一个字不改
    const tool = typeof exec?.name === 'string' ? exec.name : ''
    if (!ENDOGENOUS_TOOLS.has(tool)) return d
    if (!isObj(d) || d.kind !== 'accept' || Object.hasOwn(d, 'value')) return d
    if (result?.isError === true) return d
    const { sid, hers } = execSession(exec)
    if (!hers) return d

    const rawText = extractResultText(d, result)
    if (typeof rawText !== 'string' || rawText === '') return d

    bumpEndogenous(tool, 'checked', 1)
    const bg = bridgeGate()
    const rawGate = A.turnGate(turnFor(exec, sid, bg), A.POLICY_DEFAULT)
    const isPrivateTurn = rawGate.cls === 'open' && rawGate.uncertain !== true && rawGate.lost !== true
    const singleAud = rawGate.single
    const noteAdd = tool === 'her_note' && A.noteAddOnly(exec.arguments)
    // 这里只遮回执，不能撤销已经执行的动作。无论成败都用同一句，避免透露便条是否存在。
    const hidden = !isPrivateTurn && tool === 'her_note' && !noteAdd && isObj(exec.arguments) && exec.arguments.action !== 'list'
      ? '这轮看不到便条的修改结果。改动可能已经生效。'
      : ENDOGENOUS_FALLBACK

    // 1. 单调墓碑过滤（主人轮与非主人轮一视同仁）
    const structItems = extractStructuredItems(result)
    const tomb = loadTombstoneIndex()
    let workingText = rawText
    let tombRemoved = 0
    if (tomb.ids.size > 0 || tomb.markers.length > 0) {
      const parsed = parseBulletBlocks(workingText, structItems)
      const rowBlocks = parsed.blocks.filter((b) => b.kind === 'row' || b.kind === 'ops')
      if (rowBlocks.length > 0) {
        const keptBlocks = []
        for (const blk of parsed.blocks) {
          if ((blk.kind === 'row' || blk.kind === 'ops') && blockTombstoned(blk, tomb)) {
            tombRemoved++
            continue
          }
          keptBlocks.push(blk)
        }
        if (tombRemoved > 0) {
          bumpEndogenous(tool, 'tombstoned', tombRemoved)
          const stillHasOps = keptBlocks.some((b) => b.kind === 'ops')
          const cleanedBlocks = keptBlocks.filter((b) => b.kind !== 'ops-head' || stillHasOps)
          const stillHasAny = cleanedBlocks.some((b) => b.kind === 'row' || b.kind === 'ops')
          if (!stillHasAny) {
            workingText = isPrivateTurn && tool === 'her_recall' ? '你翻了，没翻到。' : hidden
            if (!isPrivateTurn || tool !== 'her_recall') bumpEndogenous(tool, 'fallbackReplaced', 1)
            return replaceAcceptText(d, workingText)
          }
          workingText = [...parsed.head, ...cleanedBlocks.flatMap((b) => b.lines), ...parsed.tail].join('\n')
        }
      } else {
        for (const m of tomb.markers) {
          if (workingText.includes(m)) {
            bumpEndogenous(tool, 'tombstoned', 1)
            bumpEndogenous(tool, 'fallbackReplaced', 1)
            return replaceAcceptText(d, hidden)
          }
        }
      }
    }

    // 私密轮（主人私聊 / desk / 她自己的轮）墓碑剥除后直接放行
    if (isPrivateTurn) {
      return tombRemoved > 0 ? replaceAcceptText(d, workingText) : d
    }

    // 2. 非私密轮：内生 readers <= currentAudience
    if (tool === 'her_diary') {
      bumpEndogenous(tool, 'fallbackReplaced', 1)
      return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
    }
    if (tool === 'her_note') {
      if (noteAdd) {
        return tombRemoved > 0 ? replaceAcceptText(d, workingText) : d
      }
      const rIndex = loadReadersIndex()
      const parsed = parseBulletBlocks(workingText, tombRemoved > 0 ? null : structItems)
      const noteRows = parsed.blocks.filter((b) => b.kind === 'row')
      if (noteRows.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, hidden)
      }
      const kept = []
      let dropped = 0
      for (const blk of noteRows) {
        const rds = blk.id !== null ? (rIndex.get(blk.id) ?? (blk.rawId ? rIndex.get(blk.rawId) : undefined)) : undefined
        if (readersCoverTurn(rds, singleAud)) kept.push(blk)
        else dropped++
      }
      if (dropped > 0) bumpEndogenous(tool, 'filteredRows', dropped)
      if (kept.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, hidden)
      }
      const rebuilt = [...parsed.head, ...kept.flatMap((b) => b.lines), ...parsed.tail].join('\n')
      return replaceAcceptText(d, rebuilt)
    }
    if (tool === 'her_people') {
      const rIndex = loadReadersIndex()
      const parsed = parseBulletBlocks(workingText, tombRemoved > 0 ? null : structItems)
      const pRows = parsed.blocks.filter((b) => b.kind === 'row')
      if (pRows.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
      }
      const kept = pRows.filter((b) => b.id !== null && readersCoverTurn(rIndex.get(b.id) ?? (b.rawId ? rIndex.get(b.rawId) : undefined), singleAud))
      const dropped = pRows.length - kept.length
      if (dropped > 0) bumpEndogenous(tool, 'filteredRows', dropped)
      if (kept.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
      }
      return replaceAcceptText(d, [...parsed.head, ...kept.flatMap((b) => b.lines), ...parsed.tail].join('\n'))
    }
    if (tool === 'her_recall') {
      const wantKind = String(exec?.arguments?.kind ?? '').trim()
      if (wantKind === 'diary') {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
      }
      const rIndex = loadReadersIndex()
      const parsed = parseBulletBlocks(workingText, tombRemoved > 0 ? null : structItems)
      const rowBlocks = parsed.blocks.filter((b) => b.kind === 'row')
      const opsBlocks = parsed.blocks.filter((b) => b.kind === 'ops')
      if (rowBlocks.length === 0 && opsBlocks.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
      }
      const kept = []
      let dropped = opsBlocks.length
      for (const blk of rowBlocks) {
        const rds = blk.id !== null ? (rIndex.get(blk.id) ?? (blk.rawId ? rIndex.get(blk.rawId) : undefined)) : undefined
        if (readersCoverTurn(rds, singleAud)) kept.push(blk)
        else dropped++
      }
      if (dropped > 0) bumpEndogenous(tool, 'filteredRows', dropped)
      if (kept.length === 0) {
        bumpEndogenous(tool, 'fallbackReplaced', 1)
        return replaceAcceptText(d, ENDOGENOUS_FALLBACK)
      }
      const rebuilt = [...parsed.head, ...kept.flatMap((b) => b.lines), ...parsed.tail].join('\n')
      return replaceAcceptText(d, rebuilt)
    }
    return d
  }

  // ---------------------------------------------------------------- 0.2.7：只读 SQLite FTS5 原话检索与跨段聚合原语
  function resolveTurnFactAudience(exec) {
    if (gatePhase !== 'on' || A === null) return { mode: 'closed' }
    const { sid, hers } = execSession(exec)
    if (!hers) return { mode: 'closed' }
    const bg = bridgeGate()
    const rawGate = A.turnGate(turnFor(exec, sid, bg), A.POLICY_DEFAULT)
    if (rawGate.uncertain === true || rawGate.lost === true) return { mode: 'closed' }
    if (rawGate.cls === 'open') return { mode: 'owner' }
    if (typeof rawGate.single === 'string' && rawGate.single !== '') {
      return { mode: 'single', chat: rawGate.single, hmacKey: writer?.key ?? null }
    }
    return { mode: 'closed' }
  }

  /** 0.3.0：原话库的日子按哪个时区切。存在库里（桥写库时定的）；库还没建时说本机的，桥建的时候也会记成这个。老核心没有这几个函数，都是 UTC+9 */
  function factTzLabel(FS, dbFile) {
    if (typeof FS.factTzOffsetMin !== 'function' || typeof FS.localTzOffsetMin !== 'function' || typeof FS.tzLabel !== 'function') return 'UTC+9'
    if (!nodeFs.existsSync(dbFile)) return FS.tzLabel(FS.localTzOffsetMin())
    let db = null
    try {
      db = FS.openFactStore(dbFile, { readOnly: true })
      return FS.tzLabel(FS.factTzOffsetMin(db))
    } catch {
      return '建库时的时区' // 库暂时打不开：不猜一个可能不对的数
    } finally {
      try { db?.close() } catch { /* */ }
    }
  }
  function registerContextTools(FS, dbFile) {
    const cleanups = []
    const tz = factTzLabel(FS, dbFile)
    const execWithDb = async (exec, fn) => {
      const aud = resolveTurnFactAudience(exec)
      if (aud.mode === 'closed') {
        return { ok: false, items: [], text: ENDOGENOUS_FALLBACK }
      }
      if (!nodeFs.existsSync(dbFile)) {
        return { ok: false, items: [], text: '原话索引库尚未生成。' }
      }
      const tomb = loadTombstoneIndex()
      let db = null
      try {
        db = FS.openFactStore(dbFile, { readOnly: true })
        return await fn(db, aud, tomb)
      } catch {
        G.internalErrors++
        return { ok: false, items: [], text: ENDOGENOUS_FALLBACK }
      } finally {
        try { db?.close() } catch { /* */ }
      }
    }

    // 0.3.1：主人在群里问，群里只翻得到这个群的话。私聊里也有的，说一声有，别的不说；她可以答「私聊跟你说」
    const alsoPrivate = (exec, db, opts) => {
      try {
        return opts.audience.mode === 'single' && typeof FS.hasOwnerOnlyMatch === 'function' && onlyOwnerAsked(exec) && FS.hasOwnerOnlyMatch(db, opts)
      } catch {
        G.internalErrors++
        return false // 翻到的照给，只是少这一句
      }
    }

    const searchDef = {
      name: 'context_search',
      description:
        '在当前轮可见的本地原话与事件索引库中检索原话摘录（含已折叠旧话、刚说完的未折尾巴、事件；并附带当前轮可见的关联便条与判断演进链）。' +
        '跨受众内容与撤回记录（含跨源无 mid 镜像与带图片/表情/引用剥除匹配）已物理排除。' +
        '支持关键词/短句、负项排除（`-词`）、日期（since/until）、说话人（speaker）、场合（channel）、话题（topic），可用 aroundRef 按时间展开本工具命中位置的同通道前后原话。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '要找的关键词，或者一整句问话。问谁的事就写上谁：主人写「主人」，群友写昵称，你自己写「我」。用 `-词` 排除干扰项。传 aroundRef 时可省略。' },
          aroundRef: { type: 'string', description: '从 context_search 的关键词结果中复制原话末尾括号里的编号（refId），其他工具的编号可能指向不同记录。' },
          aroundWindow: { type: 'number', description: 'aroundRef 前后各展开多少条（1–20，缺省 5）。' },
          since: { type: 'string', description: '起始日期（YYYY-MM-DD）。' },
          until: { type: 'string', description: '截止日期（YYYY-MM-DD）。' },
          speaker: { type: 'string', description: '按说话人筛选（如 owner / self）。' },
          channel: { type: 'string', description: '按场合筛选。' },
          kind: { type: 'string', description: '按记录类别筛选。' },
          topic: { type: 'string', description: '按话题标签筛选。' },
          limit: { type: 'number', description: '最多返回条数（1–30，缺省 8）。' },
          offset: { type: 'number', description: '分页偏移量（缺省 0）。' },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            text: { type: 'string' },
          },
          required: ['ok', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: String(out?.text ?? '') }],
      },
      async execute(args, exec) {
        return execWithDb(exec, (db, audience, tombstones) => {
          const opts = { ...(isObj(args) ? args : {}), asker: 'fish', audience, tombstones }
          const out = FS.searchFacts(db, opts)
          return alsoPrivate(exec, db, opts) ? { ...out, text: `${out.text}\n\n${ALSO_PRIVATE}` } : out
        })
      },
    }

    const aggDef = {
      name: 'context_aggregate',
      description:
        '跨多天、多段会话做全局精确统计、分组计数或完整时间线重排（无需逐条手翻）。' +
        'mode 可选：count（总次数与起止天数）、by_day（按天计数）、by_speaker（按说话人计数）、' +
        'by_channel（按场合计数）、by_topic（按话题计数）、timeline（按发生时间顺序排出演变脉络）。',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['count', 'by_day', 'by_speaker', 'by_channel', 'by_topic', 'timeline'],
            description: '统计模式：count / by_day / by_speaker / by_channel / by_topic / timeline。',
          },
          query: { type: 'string', description: '可选：限定包含这些关键词的记录。' },
          since: { type: 'string', description: '可选：起始日期（YYYY-MM-DD）。' },
          until: { type: 'string', description: '可选：截止日期（YYYY-MM-DD）。' },
          speaker: { type: 'string', description: '可选：限定说话人。' },
          channel: { type: 'string', description: '可选：限定场合。' },
          kind: { type: 'string', description: '可选：限定记录类别。' },
          topic: { type: 'string', description: '可选：限定话题标签。' },
          order: { type: 'string', enum: ['asc', 'desc'], description: '时间排序方向（缺省 asc 从早到晚）。' },
          limit: { type: 'number', description: '最多返回组数或时间线条数（1–100，缺省 30）。' },
        },
        required: ['mode'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            text: { type: 'string' },
          },
          required: ['ok', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: String(out?.text ?? '') }],
      },
      async execute(args, exec) {
        return execWithDb(exec, (db, audience, tombstones) =>
          FS.aggregateFacts(db, { ...(isObj(args) ? args : {}), audience, tombstones }),
        )
      },
    }

    const queryDef = {
      name: 'context_query',
      description:
        '在当前轮可见的只读 SQLite 快照上执行单条 SELECT / WITH (CTE) 查询（外人或群轮快照物理不含任何私聊与私密便条）。' +
        '可用表及精确列类型：' +
        'facts(fact_id TEXT, seq INTEGER, ref_id TEXT, ts INTEGER, day_key TEXT, channel TEXT, speaker TEXT, role TEXT, kind TEXT, topic TEXT, verdict TEXT, unfolded INTEGER, body TEXT)；' +
        "facts_fts(grams, topic) 用法 `JOIN facts_fts ON facts_fts.rowid = facts.rowid WHERE facts_fts MATCH cjk_query('词')`；" +
        'notes(note_id TEXT, status TEXT, title TEXT, summary TEXT, due_day TEXT, superseded_by TEXT, updated_ts INTEGER, dormant INTEGER)；' +
        'beliefs(belief_id TEXT, kind TEXT, subject TEXT, topic TEXT, verdict TEXT, confidence TEXT, superseded_by TEXT, ts INTEGER, day_key TEXT, body TEXT)。' +
        `day_key 遵循 ${tz} 凌晨 03:00 切日（00:00–02:59 归入前一天）；` + '辅助函数 days_between(d1, d2) 返回间隔天数。',
      parameters: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: '单条只读 SELECT 或 WITH (CTE) SQL 查询语句。' },
          params: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] }, description: '可选：SQL 参数绑定数组。' },
          maxRows: { type: 'number', description: '最多返回行数（1–500，缺省 100）。' },
          timeoutMs: { type: 'number', description: '查询超时毫秒数（100–5000，缺省 1500）。' },
        },
        required: ['sql'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            text: { type: 'string' },
          },
          required: ['ok', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: String(out?.text ?? '') }],
      },
      async execute(args, exec) {
        return execWithDb(exec, (db, audience, tombstones) =>
          FS.queryContext(db, {
            ...(isObj(args) ? args : {}),
            audience,
            tombstones,
          }),
        )
      },
    }

    const defs = FACT_LEGACY_AGGREGATE ? [searchDef, aggDef, queryDef] : [searchDef, queryDef]
    for (const def of defs) {
      try {
        const dispose = ctx.tools.register(def)
        if (typeof dispose === 'function') cleanups.push(dispose)
      } catch {
        G.internalErrors++
      }
    }
    return cleanups
  }

  function postCheck(exec, result, d) {
    if (gatePhase !== 'on' || A === null) return d
    const rec = verdictOf(exec)
    if (rec !== null && rec.by === 'plugin-pre' && rec.action === 'deny') return fixText(d)
    if (rec !== null && rec.action !== 'error' && rec.action !== 'no-audience') return endogenousPostFilter(exec, result, d) // 判过了，再过内生与墓碑过滤
    // 没有我们的判定（被外层绕过、出过错、开机那一下）：桥在就是桥的 guard 兜过了；桥也不在才是这里最后一道
    if (bridgeGate() !== null) return endogenousPostFilter(exec, result, d)
    const { sid, hers } = execSession(exec)
    if (!hers) return d
    const J = judge(exec, sid, undefined)
    const executed = hooks['tools/execute'] ? (typeof exec?.callId === 'string' && execSeen.has(exec.callId)) : true
    settle(exec, sid, J, 'plugin-post', exec?.arguments, executed)
    if (J.action !== 'deny') return endogenousPostFilter(exec, result, d)
    G.backstop++
    const out = { kind: 'block', feedback: gateContent(), info: { ...A.GATE_INFO, code: A.GATE_CODES.post } }
    if (isObj(d) && Array.isArray(d.additionalContexts) && d.additionalContexts.length > 0) out.additionalContexts = d.additionalContexts
    return out
  }
  async function postExecute(exec, result, next) {
    const d = await next() // 别人的错照原样往外传
    try {
      if (testThrow('gatePost')) throw new Error('fish-ledger test throw') // 内层 try 之内的第一行
      return postCheck(exec, result, d)
    } catch {
      G.internalErrors++
      return d
    }
  }

  // ---------------------------------------------------------------- tools/execute、tools/result（只看）
  function executeHook(exec, next) {
    if (testThrow('gateExecute')) throw new Error('fish-ledger test throw') // 入口、内层 try 之外
    try {
      const id = exec?.callId
      if (typeof id === 'string' && id !== '') {
        execSeen.delete(id)
        execSeen.set(id, true)
        while (execSeen.size > EXEC_SEEN_MAX) execSeen.delete(execSeen.keys().next().value)
      }
    } catch {
      G.internalErrors++
    }
    return next()
  }
  function resultHook(exec, result) {
    if (testThrow('gateResult')) throw new Error('fish-ledger test throw') // 入口、内层 try 之外（宿主兜住）
    try {
      const id = exec?.callId
      if (typeof id !== 'string' || id === '') return undefined
      const executed = hooks['tools/execute'] ? execSeen.has(id) : null
      execSeen.delete(id)
      resultFacts.delete(id)
      resultFacts.set(id, { executed })
      while (resultFacts.size > EXEC_SEEN_MAX) resultFacts.delete(resultFacts.keys().next().value)
    } catch {
      G.internalErrors++
    }
    return undefined
  }
  /** tool-result 那行的 gate.executed：tools/execute 看到过 true；没看到 false；没挂上 null */
  function takeExecuted(callId) {
    if (typeof callId !== 'string') return hooks['tools/execute'] ? false : null
    const f = resultFacts.get(callId)
    resultFacts.delete(callId)
    const seen = execSeen.has(callId)
    execSeen.delete(callId)
    if (f !== undefined) return f.executed
    if (seen) return true
    return hooks['tools/execute'] ? false : null
  }
  /** P0 op/turn 的读者表要不要跳过这一条（只在 P0 认成 origin host 时问）：audience 也认成 ignore 才跳过 */
  function hostContext(d, kindRaw) {
    if (A === null) return kindRaw !== 'retry'
    try { return A.audienceOfMessage(d, { ownerChat: strOr(bridgeGate()?.ownerChat) }).kind === 'ignore' } catch { return false }
  }

  // ---------------------------------------------------------------- 状态（心跳的 gate 键）
  function gateStatus() {
    const on = gatePhase === 'on' && A !== null
    const cfg = on ? gateCfg() : null
    const down = cfg !== null ? downgradeOf(cfg) : { level: null, at: null }
    const bg = bridgeGate()
    const mode = cfg?.mode ?? null
    const copy = (o) => Object.assign({}, o)
    return {
      v: 1,
      state: on ? (mode === 'off' ? 'off' : 'on') : gatePhase,
      mode,
      effective: cfg === null ? null : mode === 'enforce' && down.level !== null ? `enforce+${down.level}` : mode,
      source: cfg?.source ?? null,
      root: GROOT.why,
      identity: ID_SRC === null ? null : { from: ID_SRC.from, state: idState }, // 0.2.5：身份配置模式（null = 老路）
      audience: { version: A?.AUDIENCE_VERSION ?? null, sha: audSha },
      selfTest: selfTestResult,
      downgradedAt: down.at, downgradeLevel: down.level, downgradeVolatile: downVolatile, rearmAt: cfg !== null && typeof cfg.rearm === 'number' ? isoAt(cfg.rearm) : null,
      heardHard: cfg !== null ? heardNow(cfg, bg) : null,
      dirGuard: null, // 桥才有
      decided: G.decided, passed: G.passed, allowed: G.allowed, denied: G.denied, wouldDeny: G.wouldDeny, offCalls: G.offCalls,
      byClass: copy(G.byClass), byKind: copy(G.byKind),
      byTool: Object.fromEntries(Object.entries(G.byTool).map(([k, e]) => [k, copy(e)])), byRule: copy(G.byRule), tableMiss: copy(G.tableMiss),
      ownerMisblock: G.ownerMisblock, misblockOneSided: G.misblockOneSided, ownerPresentBlocked: G.ownerPresentBlocked, uncertain: G.uncertain,
      uncertainBlocked: G.uncertainBlocked, retryNoSnapBlocked: G.retryNoSnapBlocked, uncertainKinds: copy(G.uncertainKinds),
      disagree: G.disagree, skew: G.skew, versionSkew: G.versionSkew, switchBad: G.switchBad, ownerMismatch: G.ownerMismatch, ownerUnverified: G.ownerUnverified,
      backstop: G.backstop, textFixed: G.textFixed,
      noVerdict: null, fallbackDenied: null, fallback: null, // 桥才有
      internalErrors: G.internalErrors, lastDenyAt: G.lastDenyAt,
      urlResolve: copy(G.urlResolve),
      endogenous: {
        checked: G.endogenous.checked,
        tombstoned: G.endogenous.tombstoned,
        filteredRows: G.endogenous.filteredRows,
        fallbackReplaced: G.endogenous.fallbackReplaced,
        readersWritten: G.endogenous.readersWritten,
        byTool: Object.fromEntries(Object.entries(G.endogenous.byTool).map(([k, e]) => [k, copy(e)])),
      },
    }
  }
  function gateStatusSafe() {
    try { return gateStatus() } catch { G.internalErrors++; return { v: 1, state: 'error' } }
  }
  /** 测试钩子（FISH_LEDGER_TEST=1）：globalThis[SYM.test].peek(api) 拿到门的状态和根判定，不经心跳 */
  function peek() {
    const h = testHook()
    if (h !== null && typeof h.peek === 'function') {
      h.peek(Object.freeze({ status: gateStatusSafe, rootOf: gateRootOf, root: () => ({ ...GROOT }), fishHome: () => FISH_HOME, homeOf: herHomeOf, table: () => gState, hooks: () => ({ ...hooks, gateEvent: gateEventHooked }) }))
    }
  }

  return {
    listener,
    gateListener,
    preExecute,
    postExecute,
    execute: executeHook,
    result: resultHook,
    start,
    closeWorkers() {
      try { FS_MOD?.closeFactSqlWorkers?.() } catch { /* */ }
    },
    peek,
    hooked(which) {
      if (which === 'gate-event') gateEventHooked = true
      else if (Object.hasOwn(hooks, which)) hooks[which] = true
    },
  }
}
