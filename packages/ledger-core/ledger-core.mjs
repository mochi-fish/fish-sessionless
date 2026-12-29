// ledger-core.mjs —— P0 证据账的纯 JS 核心（说明见 docs/zh/evidence-ledger.md；导出的名字、签名、字段桥、插件、代理三边共用，不随手改）。
//
// 只 import node 内置的 fs、path、crypto、os、perf_hooks；不 import DSH、dsh-fish、onebot、trillion。
// 桥（local-bridge 第 49 条）和插件 fish-ledger 用 import(pathToFileURL(路径).href) 动态载入；fork 用 TS 另写同语义的一份。
// 盘符大小写不同会载成两份模块实例：无害，跨实例共享的东西都挂在 Symbol.for 上。
//
// 约定：
// - 所有导出函数都不抛；参数类型明显错了的纯函数回 null。
// - 账里只有编号、假名、HMAC、字数、计数、模型名；不存正文、参数、结果、昵称、绝对路径（见 docs/zh/evidence-ledger.md「不存原文：哈希和假名」）。
// - 写者的「看尾字节、隔离半行」借的是万卷 src/store.mjs:52-75 的做法，这里自己重写（见 docs/zh/evidence-ledger.md「怎么写不坏」）。
// - 测试钩子只在 FISH_LEDGER_TEST=1 时认：globalThis[SYM.test] 里的 fs、now、limits 代替默认值。
//
// 实现里自己定的细节：
// - oversize 的行不占 lseq（没有缺口），只计 droppedByKind.oversize、errors.EOVERSIZE、dropped。
// - 行里的 ref/data 序列化不了（循环引用、bigint）→ 回 null，errors.EBADROW 加一。
// - 文件里的行永远按 lseq 递增：重开时补的 torn-tail、恢复时的 writer-start 排在缓冲里旧行的后面。
// - 锁丢了（lock-lost）或代理放锁（not-enabled）时，缓冲里没写的行丢掉、计进 dropped，不补 op/dropped
//   （那几个 lseq 别的实例可能已经用了）；再拿到锁时 next = max(文件尾, seq.json, 自己发出去过的最大) + 1。
// - close() 冲缓冲时不管退避、最后试一次；还写不出去的计进 dropped。close 以后 state 是 off、reason 'closed'。
// - state() 除了计数还回 state、reason 和 skipped（按 state 数的「没写」次数）。
//
// 0.2.0（中性版）：主人的角色键一律是 'owner'。旧账里的 'cat'（以前的叫法）读的时候认成 'owner'（unionReaders、intersectReaders、
// normalizeRow、readRows({ normalize: true })），写的时候改成 'owner'（openWriter 写出的行的 author、readers）。
// 同一本账里新旧两种行可以混着：接着旧账写不用迁移，旧行在盘上原样不动；normalizeRow 认 author、readers，
// 以及 data（和 data.gate）里的读者表、门记的类别、「主人在不在」、真挡归类这几处。
// 接口没删、没改名，只加了 OWNER_ROLE、LEGACY_OWNER_ROLES、normReaders、normalizeRow 和 readRows 的 normalize 选项。

import nodeFs from 'node:fs'
import path from 'node:path'
import { createHmac, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { performance } from 'node:perf_hooks'

// ---------------------------------------------------------------- 3.1 常量

export const SCHEMA = 1
export const VERSION = '0.2.6' // 用它的桥、插件核 SCHEMA === 1 且 VERSION 以认得的大版本开头（0.2.0 起认 '0.1.' 或 '0.2.'）；否则 state 'mismatch'
/** 主人的角色键（读者、作者）。 */
export const OWNER_ROLE = 'owner'
/** 旧账里主人的别名：读的时候认成 OWNER_ROLE，写的时候改掉。 */
export const LEGACY_OWNER_ROLES = Object.freeze(['cat'])
export const WRITERS = Object.freeze({ bridge: 'b', plugin: 'p', proxy: 'g' })
export const KINDS = Object.freeze(['utterance', 'tool-result', 'request-manifest', 'usage', 'delivery', 'op', 'gate-made'])
export const LIMITS = Object.freeze({
  rowMax: 1_048_576, // 单行上限（字节，含 \n）
  partMax: 268_435_456, // 单卷上限，到了接下一卷
  tailScan: 2_097_152, // 找最后一行时从文件尾倒着读的上限；不够再整卷读
  bufferBytes: 8_388_608, // 内存缓冲上限（字节）
  bufferRows: 4096, // 内存缓冲上限（行）
  seqEvery: 256, // 每分配这么多个 lseq 写一次 seq.json
  leaseMs: 300_000, // 租约 5 分钟
  renewMs: 60_000, // 最多每分钟续一次
  retryMs: 60_000, // locked / error 每分钟重试一次
  offCheckMs: 60_000, // 最多每分钟看一次 off（代理还看 enabled）
  backoffMs: 30_000, // 写失败以后 30 秒内不再碰盘
  manifestAddMax: 512, // 请求清单一行最多列多少条新消息
  manifestTail: 64, // 每次启动后每条链第一份只列最后这么多条
})
export const RID_RE = /^fq-[0-9a-z]{1,16}-[0-9a-z]{1,16}-[1-9][0-9]{0,11}$/
export const FISH_REQUEST_HEADER = 'x-bili-plugin-fish-request'
export const FISH_REQUEST_CAPABILITY = 'fish-request-header'
export const SYM = Object.freeze({
  requestIds: Symbol.for('fish-ledger/request-ids'), // WeakMap<请求对象, rid>
  ridSeq: Symbol.for('fish-ledger/rid-seq'), // { n: number }，rid 末尾那个数
  clientStats: Symbol.for('fish-ledger/client-stats'), // dsh-native 的计数（5.8）
  liveWriters: Symbol.for('fish-ledger/live-writers'), // Map<锁文件路径, { instance, closed }>
  test: Symbol.for('fish-ledger/test'), // 测试钩子（12）
})

// ---------------------------------------------------------------- 小工具

const WIN = process.platform === 'win32'
const NL = 0x0a
const caseKey = (p) => (WIN ? p.toLowerCase() : p)
const isStr = (s) => typeof s === 'string' && s !== ''
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const O = (o) => (o !== null && typeof o === 'object' ? o : {}) // 选项对象：null、原始值一律当空（解构 null 会抛）
const strOrNull = (v) => (typeof v === 'string' ? v : null)
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const errCode = (e) => (e && typeof e.code === 'string' && e.code !== '' ? e.code : 'EUNKNOWN')

/** 测试钩子：只在 FISH_LEDGER_TEST=1 时认 globalThis[SYM.test]。 */
function testHook() {
  try {
    if (process.env.FISH_LEDGER_TEST !== '1') return null
    const h = globalThis[SYM.test]
    return h !== null && typeof h === 'object' ? h : null
  } catch {
    return null
  }
}
const pickFs = (fs) => fs ?? testHook()?.fs ?? nodeFs
const pickNow = (now) => {
  if (typeof now === 'function') return now
  const h = testHook()
  return typeof h?.now === 'function' ? h.now : Date.now
}
const pickLimits = (over) => {
  const h = testHook()?.limits
  return Object.freeze({ ...LIMITS, ...(isObj(h) ? h : {}), ...(isObj(over) ? over : {}) })
}

function readJsonImpl(p, fs) {
  try {
    let s = fs.readFileSync(p, 'utf8')
    if (typeof s !== 'string') s = String(s)
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
    const v = JSON.parse(s)
    return isObj(v) ? v : null
  } catch {
    return null
  }
}

/** 写 tmp 再改名；成功回 null，失败回错误码（删掉 tmp、不抛）。 */
function atomicWrite(p, obj, fs) {
  const tmp = `${p}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    const s = JSON.stringify(obj)
    if (typeof s !== 'string') return 'EBADROW'
    fs.writeFileSync(tmp, s + '\n', { flag: 'wx' })
    fs.renameSync(tmp, p)
    return null
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* 没建成就算了 */ }
    return errCode(e)
  }
}

function exists(p, fs) {
  try {
    fs.statSync(p)
    return true
  } catch (e) {
    // 只有确实不在才算不在；权限之类的错按「在」算（off 宁可多停）
    return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR'))
  }
}

function readFully(fs, fd, buf, pos) {
  let got = 0
  while (got < buf.length) {
    const n = fs.readSync(fd, buf, got, buf.length - got, pos + got)
    if (!(n > 0)) break
    got += n
  }
  return got
}

// ---------------------------------------------------------------- 3.2 根、键、meta

const defaultRealpath = (p) => nodeFs.realpathSync.native(p)

function safeReal(p, realpath) {
  const abs = path.resolve(p)
  try {
    const r = realpath(abs)
    return isStr(r) ? path.resolve(r) : abs
  } catch {
    return abs
  }
}
const samePath = (a, b, realpath) => caseKey(safeReal(a, realpath)) === caseKey(safeReal(b, realpath))

function expandTilde(p, home) {
  if (p === '~') return home
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(home, p.slice(2))
  return p
}

function envRoot(e) {
  const d = e.FISH_LEDGER_DIR
  if (!isStr(d)) return null
  return path.isAbsolute(d) ? { root: path.resolve(d), why: 'env' } : { root: null, why: 'env-relative' }
}

function homeChecks(e, home, realpath) {
  if (isStr(e.DSH_HOME) && !samePath(expandTilde(e.DSH_HOME, home), path.join(home, '.dsh'), realpath)) return { root: null, why: 'dsh-home' }
  if (isStr(e.DSH_FISH_HOME)) return { root: null, why: 'fish-home' }
  return null
}

/** 桥和插件的根（见 docs/zh/evidence-ledger.md「目录」）。不碰根目录存不存在。 */
export function ledgerRoot(opts) {
  const { env, selfFile, liveFile, home, realpath } = O(opts)
  try {
    const e = env ?? process.env ?? {}
    const h = isStr(home) ? home : homedir()
    const rp = typeof realpath === 'function' ? realpath : defaultRealpath
    const byEnv = envRoot(e)
    if (byEnv) return byEnv
    if (!isStr(selfFile) || !isStr(liveFile) || !samePath(selfFile, liveFile, rp)) return { root: null, why: 'not-live' }
    const bad = homeChecks(e, h, rp)
    if (bad) return bad
    return { root: path.join(h, '.dsh-fish-ledger'), why: 'live' }
  } catch {
    return { root: null, why: 'not-live' }
  }
}

/** 代理的根（见 docs/zh/evidence-ledger.md「目录」）。不按端口判断。 */
export function proxyLedgerRoot(opts) {
  const { env, home, realpath } = O(opts)
  try {
    const e = env ?? process.env ?? {}
    const h = isStr(home) ? home : homedir()
    const rp = typeof realpath === 'function' ? realpath : defaultRealpath
    const byEnv = envRoot(e)
    if (byEnv) return byEnv
    // 测试里起的代理（NODE_ENV=test，或 node --test 带的 NODE_TEST_CONTEXT）没给 FISH_LEDGER_DIR 就没有根：Windows 上 homedir() 只看 USERPROFILE，
    // 测试换了 HOME 也会落到真家目录（代理 fork 的 issue4977 测试就是 dsh 车道的真代理）
    if (e.NODE_ENV === 'test' || (isStr(e.NODE_TEST_CONTEXT) && e.NODE_TEST_CONTEXT !== '')) return { root: null, why: 'test' }
    // 车道记号：trillion-context 的 launcher 写 TRILLION_LAUNCHER_LANE（同时也写旧名）；fork 以前的 billion-context 只写 BILI_LAUNCHER_LANE。
    // 先认新名，新名没有才看旧名。
    const lane = e.TRILLION_LAUNCHER_LANE ?? e.BILI_LAUNCHER_LANE
    if (lane !== 'dsh') return { root: null, why: 'lane' }
    const bad = homeChecks(e, h, rp)
    if (bad) return bad
    return { root: path.join(h, '.dsh-fish-ledger'), why: 'live' }
  } catch {
    return { root: null, why: 'lane' }
  }
}

export function readMeta(root, opts) {
  const { fs } = O(opts)
  try {
    if (!isStr(root)) return null
    const m = readJsonImpl(path.join(root, 'meta.json'), pickFs(fs))
    if (!m || m.schema !== 1) return null
    if (!Number.isSafeInteger(m.epoch) || m.epoch < 1) return null
    if (!Number.isInteger(m.tzOffsetMin) || m.tzOffsetMin < -720 || m.tzOffsetMin > 840) return null
    // 0.2.6：主人没有 QQ 的账本明写 null（漏写、写坏照旧不认）
    if (!isObj(m.owner)) return null
    const q = m.owner.qqPrivate
    if (q !== null && !(typeof q === 'string' && /^h[0-9a-f]{16}$/.test(q))) return null
    return m
  } catch {
    return null
  }
}

export function loadKey(root, opts) {
  const { fs } = O(opts)
  try {
    if (!isStr(root)) return null
    const s = pickFs(fs).readFileSync(path.join(root, 'salt'), 'utf8')
    const m = /^([0-9a-f]{64})\n?$/.exec(typeof s === 'string' ? s : String(s))
    return m ? Buffer.from(m[1], 'hex') : null
  } catch {
    return null
  }
}

const defaultConfig = () => ({ schema: 1, dailyInputLimit: null, prices: {} })

export function readConfig(root, opts) {
  const { fs } = O(opts)
  try {
    if (!isStr(root)) return { config: defaultConfig(), bad: true }
    const c = readJsonImpl(path.join(root, 'config.json'), pickFs(fs))
    if (!c || c.schema !== 1) return { config: defaultConfig(), bad: true }
    const lim = c.dailyInputLimit === undefined ? null : c.dailyInputLimit
    if (lim !== null && !(typeof lim === 'number' && Number.isFinite(lim))) return { config: defaultConfig(), bad: true }
    const prices = c.prices === undefined ? {} : c.prices
    if (!isObj(prices) || !Object.values(prices).every(isObj)) return { config: defaultConfig(), bad: true }
    return { config: { schema: 1, dailyInputLimit: lim, prices }, bad: false }
  } catch {
    return { config: defaultConfig(), bad: true }
  }
}

// ---------------------------------------------------------------- 3.3 哈希和假名

const CANON_MAX_DEPTH = 2000

function ser(holderKey, value, stack) {
  let v = value
  if (v !== null && typeof v === 'object' && typeof v.toJSON === 'function') v = v.toJSON(holderKey)
  if (v === null) return 'null'
  switch (typeof v) {
    case 'string': return JSON.stringify(v)
    case 'number': return Number.isFinite(v) ? JSON.stringify(v) : 'null'
    case 'boolean': return v ? 'true' : 'false'
    case 'bigint': return JSON.stringify(String(v))
    case 'undefined': case 'function': case 'symbol': return undefined
    default: break
  }
  // 包装过的原始值照 JSON.stringify 拆开
  if (v instanceof Number) return ser(holderKey, Number(v), stack)
  if (v instanceof String) return JSON.stringify(String(v))
  if (v instanceof Boolean) return v.valueOf() ? 'true' : 'false'
  if (typeof BigInt === 'function' && Object.prototype.toString.call(v) === '[object BigInt]') return JSON.stringify(String(v.valueOf()))
  if (stack.has(v)) throw new TypeError('cycle')
  if (stack.size >= CANON_MAX_DEPTH) throw new RangeError('too deep')
  stack.add(v)
  let out
  if (Array.isArray(v) || v instanceof Uint8Array) {
    const parts = []
    for (let i = 0; i < v.length; i++) {
      const s = ser(String(i), v[i], stack)
      parts.push(s === undefined ? 'null' : s)
    }
    out = '[' + parts.join(',') + ']'
  } else {
    const parts = []
    for (const k of Object.keys(v).sort()) {
      const s = ser(k, v[k], stack)
      if (s !== undefined) parts.push(JSON.stringify(k) + ':' + s)
    }
    out = '{' + parts.join(',') + '}'
  }
  stack.delete(v)
  return out
}

/** JSON.stringify 的转义和数字写法 + 键按 UTF-16 码元排序、没有空白。序列化不了（循环、顶层 undefined）回 null。 */
export function canonicalJson(value) {
  try {
    const s = ser('', value, new Set())
    return s === undefined ? null : s
  } catch {
    return null
  }
}

export function hmacHex(key, data) {
  try {
    if (!(key instanceof Uint8Array) || key.length !== 32) return null
    if (typeof data === 'string') return createHmac('sha256', key).update(Buffer.from(data, 'utf8')).digest('hex')
    if (data instanceof Uint8Array) return createHmac('sha256', key).update(data).digest('hex')
    return null
  } catch {
    return null
  }
}

export function hashOf(key, tag, text) {
  try {
    if (typeof tag !== 'string' || typeof text !== 'string') return null
    const h = hmacHex(key, tag + '\n' + text)
    return h === null ? null : 'hmac:' + h
  } catch {
    return null
  }
}

function utteranceText(blocks) {
  if (typeof blocks === 'string') return blocks
  if (!Array.isArray(blocks)) return null
  return blocks
    .map((b) => (b !== null && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string' ? b.text : '\u0000' + String(b?.type)))
    .join('\n')
}

export function utteranceHash(key, blocks) {
  try {
    const t = utteranceText(blocks)
    return t === null ? null : hashOf(key, 'utt', t)
  } catch {
    return null
  }
}

export function contentHash(key, blocks) {
  try {
    const c = canonicalJson(blocks)
    return c === null ? null : hashOf(key, 'blocks', c)
  } catch {
    return null
  }
}

/** 参数是字符串时先 JSON.parse；解不开就把原字符串本身当参数的值（canonicalJson 写成带引号的串）。 */
export function argsHash(key, args) {
  try {
    let v = args
    if (typeof args === 'string') {
      try { v = JSON.parse(args) } catch { v = args }
    }
    const c = canonicalJson(v)
    return c === null ? null : hashOf(key, 'args', c)
  } catch {
    return null
  }
}

export function sayHash(key, text) {
  return hashOf(key, 'say', text)
}

export function messageDigest(key, m) {
  try {
    if (m === null || typeof m !== 'object') return null
    const c = canonicalJson({ role: m.role, content: m.content, toolCallId: m.toolCallId, isError: m.isError })
    if (c === null) return null
    const h = hmacHex(key, 'msg\n' + c)
    return h === null ? null : h.slice(0, 32)
  } catch {
    return null
  }
}

export function toolsDigest(key, tools, tag = 'tools') {
  try {
    if (tools === undefined) return null
    if (typeof tag !== 'string') return null
    const c = canonicalJson(tools)
    if (c === null) return null
    const h = hmacHex(key, tag + '\n' + c)
    return h === null ? null : h.slice(0, 32)
  } catch {
    return null
  }
}

export function manifestHash(key, opts) {
  const { meta, digests, tools, toolHistory } = O(opts)
  try {
    if (!Array.isArray(digests)) return null
    const m = isObj(meta) ? { provider: meta.provider, model: meta.model, reasoningEffort: meta.reasoningEffort, purpose: meta.purpose } : {}
    const cm = canonicalJson(m)
    if (cm === null) return null
    return hashOf(key, 'req', cm + '\n' + digests.join('\n') + '\n' + (tools ?? '') + '\n' + (toolHistory ?? ''))
  } catch {
    return null
  }
}

export function egressHash(key, bodyBytes) {
  try {
    const h = hmacHex(key, bodyBytes)
    return h === null ? null : 'hmac:' + h
  } catch {
    return null
  }
}

export function pseudoId(key, ns, raw) {
  try {
    if (typeof ns !== 'string') return null
    const h = hmacHex(key, 'id\n' + ns + '\n' + String(raw))
    return h === null ? null : 'h' + h.slice(0, 16)
  } catch {
    return null
  }
}

/**
 * 身份里的主人和这本账是不是同一个人（0.2.6）。ownerQq 是身份里主人的 QQ 号；没有 QQ 给 null、空串或 '0'（bridgeView 的写法）。
 * 两边都没有 QQ 才算对得上；只有一边有、或者号对不上，都是 false，写账的人照旧按 owner-mismatch 停。
 */
export function ownerMatches(key, meta, ownerQq) {
  try {
    const book = meta.owner.qqPrivate
    if (ownerQq === null || ownerQq === undefined || ownerQq === '' || ownerQq === '0') return book === null
    const mine = pseudoId(key, 'qq:private', ownerQq)
    return mine !== null && mine === book
  } catch {
    return false
  }
}

export function pseudoChat(key, channel, chat) {
  try {
    if (typeof channel !== 'string' || typeof chat !== 'string') return null
    if (channel === 'qq') {
      const m = /^(group|private):(.+)$/.exec(chat)
      if (m) {
        const p = pseudoId(key, 'qq:' + m[1], m[2])
        return p === null ? null : m[1] + ':' + p
      }
      const p = pseudoId(key, 'qq:other', chat)
      return p === null ? null : 'x:' + p
    }
    if (/^[a-z][a-z0-9-]{0,15}$/.test(chat)) return chat
    return pseudoId(key, channel, chat)
  } catch {
    return null
  }
}

/** '渠道:聊天' → '渠道:' + pseudoChat；渠道的写法同桥 im_send 的 /^([a-z][a-z0-9-]*):(.+)$/。 */
export function pseudoAddress(key, address) {
  try {
    if (typeof address !== 'string') return null
    const m = /^([a-z][a-z0-9-]*):(.+)$/.exec(address)
    if (!m) return null
    const c = pseudoChat(key, m[1], m[2])
    return c === null ? null : m[1] + ':' + c
  } catch {
    return null
  }
}

export function sessionRef(key, sid) {
  try {
    if (typeof sid !== 'string') return null
    const m = /^onebot-(group|private)-(\d+)(.*)$/.exec(sid)
    if (m) {
      const p = pseudoId(key, 'qq:' + m[1], m[2])
      return p === null ? null : `onebot-${m[1]}-${p}${m[3]}`
    }
    if (sid.startsWith('onebot-')) {
      const p = pseudoId(key, 'onebot', sid.slice('onebot-'.length))
      return p === null ? null : 'onebot-x-' + p
    }
    return sid
  } catch {
    return null
  }
}

export function baseSid(sid) {
  try {
    return typeof sid === 'string' ? sid.replace(/_sub:[\s\S]*$/, '') : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 3.4 信封、门、读者

const LINE_TERM = new RegExp('[\n\r' + String.fromCharCode(0x2028, 0x2029) + ']') // . 不匹配的那几个行终止符
const ENVELOPE_TAIL = /^([a-z][a-z0-9]*):([^）\s]+)）$/

/**
 * 认第一行 /^（.* · ([a-z][a-z0-9]*):([^）\s]+)）$/（贪婪，按行尾认）。
 * 用 lastIndexOf 实现，结果和那条正则一样（尾巴里不许有空白，所以只有最后一个「 · 」可能对上），但不会在超长行上回溯成平方。
 */
export function envelopeOf(firstLine) {
  try {
    if (typeof firstLine !== 'string') return null
    let line = firstLine
    const nl = line.indexOf('\n')
    if (nl >= 0) line = line.slice(0, nl)
    if (line.endsWith('\r')) line = line.slice(0, -1)
    if (!line.startsWith('（')) return null
    const i = line.lastIndexOf(' · ')
    if (i < 1) return null
    if (LINE_TERM.test(line.slice(1, i))) return null
    const m = ENVELOPE_TAIL.exec(line.slice(i + 3))
    return m ? { channel: m[1], chat: m[2] } : null
  } catch {
    return null
  }
}

const IM_RE = /^(?:sys-)?im-([a-z][a-z0-9]*)-\d+(?:-\d+)?(?:-([amx]))?$/

function imOf(rpcId) {
  if (typeof rpcId !== 'string') return null
  const m = IM_RE.exec(rpcId)
  return m ? { channel: m[1], gate: m[2] ?? null } : null
}

export function gateOf(rpcId) {
  try {
    return imOf(rpcId)?.gate ?? null
  } catch {
    return null
  }
}

const sortReaders = (a) => [...new Set(a)].sort()

/** 一个角色键：旧别名 → 'owner'，别的原样 */
const normReaderRole = (r) => (LEGACY_OWNER_ROLES.includes(r) ? OWNER_ROLE : r)

export function readersOfChat(key, opts) {
  const { channel, chat, ownerPseudo } = O(opts)
  try {
    if (channel === 'qq' && typeof chat === 'string') {
      const m = /^(group|private):(.+)$/.exec(chat)
      if (m) {
        const p = pseudoId(key, 'qq:' + m[1], m[2])
        if (p === null) return { principal: null, readers: ['fish'] }
        if (m[1] === 'private' && isStr(ownerPseudo) && p === ownerPseudo) return { principal: 'owner', readers: ['fish', 'owner'] }
        const principal = `qq:${m[1]}:${p}`
        return { principal, readers: sortReaders(['fish', principal]) }
      }
    }
    if (channel === 'telegram') {
      if (chat === 'owner') return { principal: 'owner', readers: ['fish', 'owner'] }
      if (/^private:[1-9]\d*$/.test(chat)) {
        const peer = pseudoId(key, channel, chat)
        if (peer) return { principal: 'telegram:private:' + peer, readers: ['fish', 'telegram:private:' + peer] }
      }
      if (/^-[1-9]\d*(?::[1-9]\d*)?$/.test(chat)) {
        const room = pseudoId(key, channel, chat)
        if (room) return { principal: 'telegram:group:' + room, readers: ['fish', 'telegram:group:' + room] }
      }
    }
    if (channel === 'claude' && chat === 'desk') return { principal: 'claude', readers: ['claude', 'fish'] }
    if (channel === 'mc' && chat === 'chat') return { principal: 'mc:chat', readers: ['fish', 'mc:chat'] }
    if (channel === 'sts' && chat === 'game') return { principal: 'sts:game', readers: ['fish', 'sts:game'] }
    return { principal: null, readers: ['fish'] }
  } catch {
    return { principal: null, readers: ['fish'] }
  }
}

export function classifyRoute(key, opts) {
  const { channel, chat, requestId, ownerPseudo, teachLines } = O(opts)
  try {
    const gate = gateOf(requestId)
    const { principal, readers } = readersOfChat(key, { channel, chat, ownerPseudo })
    let author
    if (gate === 'a') author = 'owner'
    else if (gate === 'x') author = 'mixed'
    else author = principal ?? 'unknown' // m：聊天主体；老 id：主人的私聊是 owner，别处是这个聊天
    const relayer = channel === 'qq' ? 'onebot+bridge' : 'bridge'
    const pchat = typeof channel === 'string' && typeof chat === 'string' ? pseudoChat(key, channel, chat) : null
    const tl = typeof teachLines === 'number' && teachLines > 0
    const mixedTelegram = channel === 'telegram' && chat === 'owner' && gate !== 'a'
    if (tl || mixedTelegram) return { author, relayer, readers: ['fish'], readersBy: 'rule', gate, chat: pchat, envelopeReaders: readers }
    return { author, relayer, readers, readersBy: 'envelope', gate, chat: pchat, envelopeReaders: null }
  } catch {
    return null
  }
}

// 宿主自己塞进来的上下文和通知，没有人说话。和 audience 不算来信的那几种对齐（0.2.6 跟到 1.5.0；fish-ledger 的测试逐个对）
const HOST_KINDS = new Set(['time-context', 'model-selection', 'runtime-context', 'tool-jobs', 'repeat-tool-reminder', 'skill-catalog', 'retry',
  'plan-mode', 'ptc-mode', 'compact-checkpoint',
  'user-approval', 'skill-invocation', 'plugin-reference', 'action-cards', 'tool-goal', 'todo-reminder', 'working-directory', 'timeline-priority',
  'tmux-context', 'latest-reminder', 'cua-activity', 'cua-held-inputs', 'cua-inputs-released', 'cordis-host-runner'])
const TEACH_PREFIX = '（教学模式：'
// Mem（dsh-mcp-client 的 serverName nowledge_mem）的工具名前缀；它们的结果是从 Mem 里所有会话整理出来的派生物（见 docs/zh/evidence-ledger.md「读者怎么定」）
export const MEM_TOOL_PREFIX = 'mcp__nowledge_mem__'

export function derivedOfTool(name) {
  try {
    return typeof name === 'string' && name.length > MEM_TOOL_PREFIX.length && name.startsWith(MEM_TOOL_PREFIX) ? 'mem' : null
  } catch {
    return null
  }
}

function firstText(blocks) {
  if (typeof blocks === 'string') return blocks
  if (!Array.isArray(blocks)) return null
  for (const b of blocks) if (b !== null && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string') return b.text
  return null
}

export function classifyUserMessage(key, opts) {
  const { blocks, rpcId, sourceKind, clientTimeZone, msgId, ownerPseudo } = O(opts)
  try {
    const base = { origin: 'unknown', author: 'unknown', relayer: null, readers: ['fish'], readersBy: 'strictest', gate: null, channel: null, chat: null, teachLines: 0, envelopeReaders: null, foreign: false, derived: null }
    const rule = (origin, author, relayer, readers = ['fish']) => ({ ...base, origin, author, relayer, readers, readersBy: 'rule' })
    const hasRpc = isStr(rpcId)
    // 1. dsh-fish 直接追加的便条
    if (typeof msgId === 'string' && msgId.startsWith('fish-note-') && !hasRpc) return { ...rule('note', 'others', 'dsh-fish'), foreign: true }
    // 2 / 2′. 桥路由来的
    const im = imOf(rpcId)
    if (im) {
      const text = firstText(blocks)
      const env = text === null ? null : envelopeOf(text)
      if (env && env.channel === im.channel) {
        const lines = text.split('\n')
        let teach = 0
        for (let i = 1; i < lines.length; i++) if (lines[i].startsWith(TEACH_PREFIX)) teach++
        const r = classifyRoute(key, { channel: env.channel, chat: env.chat, requestId: rpcId, ownerPseudo, teachLines: teach })
        if (r) return { ...base, origin: 'route', author: r.author, relayer: r.relayer, readers: r.readers, readersBy: r.readersBy, gate: r.gate, channel: env.channel, chat: r.chat, teachLines: teach, envelopeReaders: r.envelopeReaders }
      }
      return { ...base, gate: im.gate, channel: im.channel }
    }
    // 3. 桌面打字
    if (sourceKind === 'user' && clientTimeZone) return rule('desk', 'owner', 'host', ['fish', 'owner'])
    // 4、5. 自己起的轮
    if (hasRpc && /^(?:sys-)?(?:wake|wake-fresh|proactive)-/.test(rpcId)) return rule('self', 'dsh-fish', 'dsh-fish')
    if (hasRpc && /^(?:sys-)?(?:after|reach|night)-/.test(rpcId)) return rule('self', 'bridge', 'bridge')
    // 6、7. dsh-fish、定时
    if (sourceKind === 'fish-wake') return rule('self', 'dsh-fish', 'dsh-fish')
    if (sourceKind === 'schedule') return rule('self', 'fish', 'host')
    // 7a. Mem 的开场包、回忆：从 Mem 里所有会话整理出来的派生物，来源受众的交集只剩她；不是宿主自己说的，不和时间提示同一档（v1.3）
    if (typeof sourceKind === 'string' && (sourceKind.startsWith('plugin:nowledge') || sourceKind.startsWith('nowledge'))) return { ...base, origin: 'derived', author: 'derived:mem', relayer: 'host', derived: 'mem' }
    // 8. 宿主自己的上下文：只认列出的名字；别的 plugin: 来源落到 10（按最严）
    if (typeof sourceKind === 'string' && HOST_KINDS.has(sourceKind)) return rule('host', 'host', 'host')
    // 9. 帮手回话
    if (hasRpc && /^(?:sys-)?helper-reply-/.test(rpcId)) return { ...base, relayer: 'bridge' }
    // 10. 别的
    return base
  } catch {
    return null
  }
}

export function unionReaders(lists) {
  try {
    if (!Array.isArray(lists)) return null
    const s = new Set()
    for (const l of lists) if (Array.isArray(l)) for (const r of l) if (typeof r === 'string') s.add(normReaderRole(r))
    return [...s].sort()
  } catch {
    return null
  }
}

export function intersectReaders(lists) {
  try {
    if (!Array.isArray(lists)) return null
    const arrs = lists.filter(Array.isArray)
    if (arrs.length === 0) return null
    let cur = new Set(arrs[0].filter((x) => typeof x === 'string').map(normReaderRole))
    for (const l of arrs.slice(1)) {
      const ls = new Set(l.filter((x) => typeof x === 'string').map(normReaderRole))
      cur = new Set([...cur].filter((x) => ls.has(x)))
    }
    cur.add('fish')
    return [...cur].sort()
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 3.5 请求清单

export function manifestDelta(prevDigests, digests) {
  try {
    if (!Array.isArray(digests)) return null
    if (prevDigests === null || prevDigests === undefined) return { lcp: 0, removed: 0, divergeAt: null, first: true }
    if (!Array.isArray(prevDigests)) return null
    const n = Math.min(prevDigests.length, digests.length)
    let lcp = 0
    while (lcp < n && prevDigests[lcp] === digests[lcp]) lcp++
    return { lcp, removed: prevDigests.length - lcp, divergeAt: lcp < prevDigests.length ? lcp : null, first: false }
  } catch {
    return null
  }
}

export function chainOf(original) {
  try {
    if (original === null || typeof original !== 'object') return null
    const p = original.purpose
    if (p === undefined) return 'loop'
    return typeof p === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(p) ? 'side:' + p : 'side:?'
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 3.7 读

const FILE_RE = /^ledger-(\d{4})-(\d{2})(?:-p(\d{3}))?\.jsonl$/

function partName(ym, part) {
  return part <= 1 ? `ledger-${ym}.jsonl` : `ledger-${ym}-p${String(part).padStart(3, '0')}.jsonl`
}

/** 抛错（readdir 失败）由调用方接。 */
function listFilesImpl(dir, fs) {
  const out = []
  for (const name of fs.readdirSync(dir)) {
    const m = FILE_RE.exec(String(name))
    if (!m) continue
    const file = path.join(dir, String(name))
    let st
    try { st = fs.statSync(file) } catch { continue }
    if (!st.isFile()) continue
    out.push({ file, name: String(name), year: Number(m[1]), month: Number(m[2]), part: m[3] ? Number(m[3]) : 1, size: st.size, plain: m[3] ? 1 : 0 })
  }
  out.sort((a, b) => a.year - b.year || a.month - b.month || a.part - b.part || a.plain - b.plain)
  return out.map(({ plain, ...f }) => f)
}

export function listLedgerFiles(dir, opts) {
  const { fs } = O(opts)
  try {
    return listFilesImpl(dir, pickFs(fs))
  } catch {
    return []
  }
}

/** 一行（不含 \n）的 lseq；不是合格的行回 0。 */
function lineLseq(buf, s, e, rowMax) {
  if (e - s + 1 > rowMax || e <= s || buf[s] !== 0x7b) return 0
  try {
    const o = JSON.parse(buf.toString('utf8', s, e))
    return isObj(o) && Number.isSafeInteger(o.lseq) && o.lseq > 0 ? o.lseq : 0
  } catch {
    return 0
  }
}

/** 从头流式读整卷（64 KiB 一块），回最后一个合格完整行的 lseq（0 = 没有）。超过 rowMax 的行不攒、直接跳过。 */
function scanWhole(fs, fd, size, rowMax) {
  const CH = 65536
  const chunk = Buffer.alloc(CH)
  let pos = 0
  let parts = []
  let partLen = 0
  let skipping = false
  let best = 0
  while (pos < size) {
    const n = fs.readSync(fd, chunk, 0, Math.min(CH, size - pos), pos)
    if (!(n > 0)) break
    pos += n
    let s = 0
    for (;;) {
      const i = chunk.indexOf(NL, s)
      if (i < 0 || i >= n) break
      if (!skipping) {
        const piece = chunk.subarray(s, i)
        const line = partLen > 0 ? Buffer.concat([...parts, piece]) : piece
        const v = lineLseq(line, 0, line.length, rowMax)
        if (v > 0) best = v
      }
      parts = []
      partLen = 0
      skipping = false
      s = i + 1
    }
    if (s < n && !skipping) {
      const rest = Buffer.from(chunk.subarray(s, n))
      partLen += rest.length
      if (partLen > rowMax) { skipping = true; parts = []; partLen = 0 } else parts.push(rest)
    }
  }
  return best
}

/** 一卷里最后一个合格完整行的 lseq：先倒读 tailScan，找不到再整卷读。→ { lseq, from } | null；读盘出错抛。 */
function lastLseqOf(file, size, fs, L) {
  const fd = fs.openSync(file, 'r')
  try {
    const start = Math.max(0, size - L.tailScan)
    const buf = Buffer.alloc(size - start)
    const got = readFully(fs, fd, buf, start)
    if (got !== buf.length) throw Object.assign(new Error('short read'), { code: 'ESHORTREAD' })
    let end = buf.lastIndexOf(NL)
    while (end >= 0) {
      const prev = end > 0 ? buf.lastIndexOf(NL, end - 1) : -1
      if (prev < 0 && start > 0) break // 这一行的开头在倒读范围外面
      const v = lineLseq(buf, prev + 1, end, L.rowMax)
      if (v > 0) return { lseq: v, from: 'tail' }
      end = prev
    }
    if (start === 0) return null // 整卷都看过了
    const v = scanWhole(fs, fd, size, L.rowMax)
    return v > 0 ? { lseq: v, from: 'scan' } : null
  } finally {
    try { fs.closeSync(fd) } catch { /* 已经关了 */ }
  }
}

function tailSeqImpl(dir, fs, L) {
  let files
  try {
    files = listFilesImpl(dir, fs)
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { lseq: 0, file: null, from: 'none' }
    return { error: errCode(e) }
  }
  for (let i = files.length - 1; i >= 0; i--) {
    const f = files[i]
    if (f.size === 0) continue
    let r
    try { r = lastLseqOf(f.file, f.size, fs, L) } catch (e) { return { error: errCode(e) } }
    if (r) return { lseq: r.lseq, file: f.name, from: r.from }
  }
  return { lseq: 0, file: null, from: 'none' }
}

/** → { lseq, file /* 文件名 *\/, from } | { error: code } */
export function tailSeq(dir, opts) {
  const { fs } = O(opts)
  try {
    return tailSeqImpl(dir, pickFs(fs), pickLimits())
  } catch (e) {
    return { error: errCode(e) }
  }
}

export function readRows(file, opts) {
  const { fs, from = 0, normalize = false } = O(opts)
  const start = Number.isSafeInteger(from) && from >= 0 ? from : 0
  try {
    const F = pickFs(fs)
    const rowMax = pickLimits().rowMax
    const fd = F.openSync(file, 'r')
    try {
      const size = F.fstatSync(fd).size
      const rows = []
      const bad = []
      let end = start
      const CH = 1_048_576
      const chunk = Buffer.alloc(CH)
      let pos = start
      let lineStart = start
      let parts = []
      let partLen = 0 // 攒着的字节数（skipping 时不攒、只数）
      let lineLen = 0
      let skipping = false
      const take = (lineBuf, offset, len) => {
        if (skipping || len + 1 > rowMax) { bad.push({ offset, reason: 'too-long' }); return }
        if (len === 0) { bad.push({ offset, reason: 'empty' }); return }
        let o
        try { o = JSON.parse(lineBuf.toString('utf8')) } catch { bad.push({ offset, reason: 'json' }); return }
        if (!isObj(o) || o.schema === undefined || typeof o.id !== 'string' || typeof o.kind !== 'string') { bad.push({ offset, reason: 'shape' }); return }
        rows.push(normalize === true ? normalizeRow(o) : o) // normalize：旧账的 'cat' 读成 'owner'（0.2.0）
      }
      while (pos < size) {
        const n = F.readSync(fd, chunk, 0, Math.min(CH, size - pos), pos)
        if (!(n > 0)) break
        let s = 0
        for (;;) {
          const i = chunk.indexOf(NL, s)
          if (i < 0 || i >= n) break
          const piece = chunk.subarray(s, i)
          const len = lineLen + piece.length
          const lineBuf = skipping ? null : partLen > 0 ? Buffer.concat([...parts, piece]) : piece
          take(lineBuf, lineStart, len)
          end = pos + i + 1
          lineStart = end
          parts = []
          partLen = 0
          lineLen = 0
          skipping = false
          s = i + 1
        }
        if (s < n) {
          const restLen = n - s
          lineLen += restLen
          if (!skipping) {
            if (lineLen > rowMax) { skipping = true; parts = []; partLen = 0 } else { parts.push(Buffer.from(chunk.subarray(s, n))); partLen += restLen }
          }
        }
        pos += n
      }
      const torn = lineLen > 0 ? { offset: lineStart, length: lineLen } : null
      return { rows, bad, torn, end }
    } finally {
      try { F.closeSync(fd) } catch { /* */ }
    }
  } catch (e) {
    return { rows: [], bad: [], torn: null, end: start, error: errCode(e) }
  }
}

export function readJson(p, opts) {
  const { fs } = O(opts)
  try {
    return isStr(p) ? readJsonImpl(p, pickFs(fs)) : null
  } catch {
    return null
  }
}

export function writeJsonAtomic(p, obj, opts) {
  const { fs } = O(opts)
  try {
    if (!isStr(p)) return false
    return atomicWrite(p, obj, pickFs(fs)) === null
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- 3.8 时间、用量

export function isoOf(ms) {
  try {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null
    const d = new Date(ms)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  } catch {
    return null
  }
}

export function localDay(ms, tzOffsetMin) {
  try {
    if (typeof tzOffsetMin !== 'number' || !Number.isFinite(tzOffsetMin)) return null
    const s = isoOf(ms + tzOffsetMin * 60_000)
    return s === null || !/^\d{4}-/.test(s) ? null : s.slice(0, 10)
  } catch {
    return null
  }
}

export function localMonth(ms, tzOffsetMin) {
  const d = localDay(ms, tzOffsetMin)
  return d === null ? null : d.slice(0, 7)
}

/** 'api.anthropic.com' → 'anthropic'，'api.deepseek.com' → 'deepseek'，别的 → 主机名（小写、去端口），没有主机时回 protocol，都没有 → null。 */
export function providerOf(opts) {
  const { upstreamHost, protocol } = O(opts)
  try {
    const h = typeof upstreamHost === 'string' ? upstreamHost.trim().toLowerCase().replace(/:\d+$/, '') : ''
    if (h !== '') {
      if (h === 'api.anthropic.com') return 'anthropic'
      if (h === 'api.deepseek.com') return 'deepseek'
      return h
    }
    return isStr(protocol) ? protocol : null
  } catch {
    return null
  }
}

const pmKey = (d) => `${isStr(d?.provider) ? d.provider : '?'}/${isStr(d?.model) ? d.model : '?'}`

export function rollupUsage(rows, opts) {
  const { tzOffsetMin, days = 35 } = O(opts)
  try {
    if (!Array.isArray(rows)) return null
    const out = {}
    for (const r of rows) {
      if (!isObj(r) || r.kind !== 'usage') continue
      const ms = Date.parse(r.learnedAt)
      if (!Number.isFinite(ms)) continue
      const day = localDay(ms, tzOffsetMin)
      if (day === null) continue
      const d = isObj(r.data) ? r.data : {}
      const ref = isObj(r.ref) ? r.ref : {}
      let sess = null
      let sessTotal = 0
      if (ref.layer === 'provider') {
        const D = (out[day] ??= { provider: {}, dsh: {}, bySession: {}, cost: null })
        const e = (D.provider[pmKey(d)] ??= { requests: 0, total: 0, cached: 0, creation: 0, uncached: 0, output: 0, side: 0 })
        e.requests += 1
        e.total += finite(d.total)
        if (typeof d.cached === 'number' && Number.isFinite(d.cached)) e.cached += d.cached
        e.creation += finite(d.creation)
        e.uncached += finite(d.uncached)
        e.output += finite(d.output)
        if (d.lane === 'side') e.side += 1
        sess = typeof ref.sid === 'string' ? baseSid(ref.sid) : null
        sessTotal = finite(d.total)
      } else if (ref.layer === 'dsh') {
        const D = (out[day] ??= { provider: {}, dsh: {}, bySession: {}, cost: null })
        const e = (D.dsh[pmKey(d)] ??= { messages: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 })
        e.messages += 1
        e.input += finite(d.input)
        e.output += finite(d.output)
        e.cacheRead += finite(d.cacheRead)
        e.cacheWrite += finite(d.cacheWrite)
        e.reasoning += finite(d.reasoning)
        sess = typeof ref.sessionId === 'string' ? ref.sessionId : null
        sessTotal = finite(d.total)
      } else continue
      if (isStr(sess)) {
        const s = (out[day].bySession[sess] ??= { main: false, requests: 0, total: 0 })
        s.requests += 1
        s.total += sessTotal
        if (d.main === true) s.main = true
      }
    }
    const keep = Number.isInteger(days) && days > 0 ? days : 35
    const sortedDays = Object.keys(out).sort()
    const res = {}
    for (const day of sortedDays.slice(-keep)) {
      const D = out[day]
      const top = Object.entries(D.bySession)
        .sort((a, b) => b[1].requests - a[1].requests || b[1].total - a[1].total || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .slice(0, 20)
      D.bySession = Object.fromEntries(top)
      res[day] = D
    }
    return res
  } catch {
    return null
  }
}

/** 在 home 下 → '~' + 余下（统一用 /）；不在 → '<FISH_LEDGER_DIR>'；null → null。 */
export function maskPath(p, home) {
  try {
    if (typeof p !== 'string' || p === '') return null
    const h = isStr(home) ? home : homedir()
    const rel = path.relative(path.resolve(h), path.resolve(p))
    if (rel === '') return '~'
    if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return '<FISH_LEDGER_DIR>'
    return '~/' + rel.split(path.sep).join('/')
  } catch {
    return null
  }
}

export function randomInstance() {
  return randomBytes(8).toString('hex')
}

export function procStartIso() {
  try {
    return new Date(Math.round(performance.timeOrigin)).toISOString()
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 3.6 写者

function liveMap() {
  let m = globalThis[SYM.liveWriters]
  if (!(m instanceof Map)) {
    m = new Map()
    globalThis[SYM.liveWriters] = m
  }
  return m
}

function pidAlive(pid) {
  // 认不出的 pid 当活着：靠租约过期接管
  if (!Number.isSafeInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    if (e && e.code === 'ESRCH') return false
    return true // EPERM 当活；别的错也当活
  }
}

/** 读者表：只留字符串、旧别名改成 'owner'、去重、排序；不是数组回 null。不抛。 */
export function normReaders(r) {
  try {
    if (!Array.isArray(r)) return null
    return [...new Set(r.filter((x) => typeof x === 'string').map(normReaderRole))].sort()
  } catch {
    return null
  }
}

// data 里带角色键的地方（旧账里见过旧别名的那几处）：读者表、门记下的这一轮的类别、「主人在不在」、真挡归哪一类
const ROLE_LIST_KEYS = Object.freeze(['envelopeReaders', 'readersUnion', 'readersStrict'])
const KIND_LIST_KEYS = Object.freeze(['kinds', 'gatedBy', 'uncertainKinds'])
const LEGACY_PRESENT_KEYS = Object.freeze(LEGACY_OWNER_ROLES.map((r) => r + 'Present'))
const LEGACY_BLOCK_CLASS = Object.freeze(Object.fromEntries(LEGACY_OWNER_ROLES.flatMap((r) => [[r + 'Misblock', 'ownerMisblock'], [r + 'PresentBlocked', 'ownerPresentBlocked']])))
const hasLegacyRole = (a) => Array.isArray(a) && a.some((x) => LEGACY_OWNER_ROLES.includes(x))
/** 类别表：旧别名改成 'owner'、去重、排序（门写的类别表本来就是排好的） */
const normKindList = (a) => [...new Set(a.filter((x) => typeof x === 'string').map(normReaderRole))].sort()

/** data（或 data.gate）这一层 → 规整过的浅拷贝；没有要改的回 null */
function normRoleFields(o) {
  let out = null
  const put = (k, v) => { out ??= { ...o }; out[k] = v }
  for (const k of ROLE_LIST_KEYS) if (hasLegacyRole(o[k])) put(k, normReaders(o[k]))
  for (const k of KIND_LIST_KEYS) if (hasLegacyRole(o[k])) put(k, normKindList(o[k]))
  for (const k of LEGACY_PRESENT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(o, k)) continue
    out ??= { ...o }
    out.ownerPresent = o.ownerPresent === true || o[k] === true
    delete out[k]
  }
  if (typeof o.blockClass === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_BLOCK_CLASS, o.blockClass)) put('blockClass', LEGACY_BLOCK_CLASS[o.blockClass])
  return out
}

/**
 * 读出来的一行 → 角色键规整过的浅拷贝；没有要改的就原样回同一个对象；不是对象回 null。不抛。
 * 只给读的人用：openWriter 写的行，author、readers 已经规整过；data 里的东西是调用方给的，照原样写。
 * 改的地方（旧账里主人的旧别名出现过的全部位置）：
 *   - author、readers；
 *   - data 和 data.gate 里的 envelopeReaders、readersUnion、readersStrict（读者表）；kinds、gatedBy、uncertainKinds（门记的类别）；
 *     旧的「主人在不在」键改成 ownerPresent（两样都有时任一为 true 就是 true）；blockClass 的两个旧名改成 ownerMisblock、ownerPresentBlocked。
 */
export function normalizeRow(row) {
  try {
    if (!isObj(row)) return null
    const fixAuthor = typeof row.author === 'string' && LEGACY_OWNER_ROLES.includes(row.author)
    const fixReaders = hasLegacyRole(row.readers)
    let data = null
    if (isObj(row.data)) {
      const d = normRoleFields(row.data)
      const g = isObj(row.data.gate) ? normRoleFields(row.data.gate) : null
      if (d !== null || g !== null) data = { ...(d ?? row.data), ...(g !== null ? { gate: g } : {}) }
    }
    if (!fixAuthor && !fixReaders && data === null) return row
    const out = { ...row }
    if (fixAuthor) out.author = OWNER_ROLE
    if (fixReaders) out.readers = normReaders(row.readers)
    if (data !== null) out.data = data
    return out
  } catch {
    return null
  }
}

const cleanReason = (r) => (typeof r === 'string' && /^[A-Za-z0-9._:-]{1,40}$/.test(r) ? r : null)

/**
 * openWriter({ root, writer, fs, now, pid, procStart, instance, limits, version }) → Writer。不抛。
 * pid / procStart / instance 只给测试和别的进程模拟用；缺省是本进程的。
 */
export function openWriter(opts = {}) {
  try {
    return makeWriter(isObj(opts) ? opts : {})
  } catch {
    return deadWriter()
  }
}

function deadWriter() {
  const st = { state: 'error', reason: 'lock-io', epoch: null, lseq: 0, written: 0, buffered: 0, bufferedBytes: 0, dropped: 0, droppedByKind: {}, errors: { EUNKNOWN: 1 }, lastError: null, tornFixed: 0, lockTakeovers: 0, lockLost: 0, seqFrom: null, file: null, skipped: {} }
  return { key: null, meta: null, append: () => null, tick() {}, flush() {}, state: () => ({ ...st }), close() {} }
}

function makeWriter(opts) {
  const fs = pickFs(opts.fs)
  const now = pickNow(opts.now)
  const L = pickLimits(opts.limits)
  const writer = opts.writer
  const letter = Object.prototype.hasOwnProperty.call(WRITERS, writer) ? WRITERS[writer] : null
  const root = isStr(opts.root) ? path.resolve(opts.root) : null
  const ownPid = Number.isSafeInteger(opts.pid) && opts.pid > 0 ? opts.pid : process.pid
  const procStart = isStr(opts.procStart) ? opts.procStart : procStartIso()
  const instance = typeof opts.instance === 'string' && /^[0-9a-f]{16}$/.test(opts.instance) ? opts.instance : randomInstance()
  const version = isStr(opts.version) ? opts.version.slice(0, 64) : null
  const dir = root && letter ? path.join(root, writer) : null
  const lockPath = dir ? path.join(dir, 'writer.lock') : null
  const lockKey = lockPath ? caseKey(lockPath) : null
  const seqPath = dir ? path.join(dir, 'seq.json') : null
  const offPath = root ? path.join(root, 'off') : null
  const enabledPath = root ? path.join(root, 'proxy', 'enabled') : null

  const S = { state: 'no-root', reason: null, epoch: null, lastLseq: 0, written: 0, dropped: 0, droppedByKind: {}, errors: {}, lastError: null, tornFixed: 0, lockTakeovers: 0, lockLost: 0, seqFrom: null, skipped: {} }
  let key = null
  let meta = null
  let holdLock = false
  let closed = false
  let started = false
  let lseqFrom = 0
  let fd = null
  let fdName = null
  let fdMonth = null
  let fdSize = 0
  let retryAt = 0
  const queue = [] // { lseq, kind, buf }，按 lseq 递增
  let queueBytes = 0
  let dropPending = null
  let sinceCkpt = 0
  let seqPending = false
  let pendingTakeover = null
  let lastOffCheck = 0
  let lastRenew = 0
  let lastRetry = 0

  const setState = (s, r = null) => { S.state = s; S.reason = r }
  const countErr = (code) => {
    const c = isStr(code) ? code : 'EUNKNOWN'
    S.errors[c] = (S.errors[c] ?? 0) + 1
    S.lastError = { at: isoOf(now()), code: c }
  }
  const wref = (action) => ({ layer: 'writer', action, file: fdName })

  function closeFd() {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* */ }
      fd = null
    }
  }
  function fail(code) {
    countErr(code)
    closeFd()
    retryAt = now() + L.backoffMs
  }

  // ---- 第 1 步：根、meta、salt、enabled（什么都不写、不拿锁）
  function step1() {
    if (!root) { setState('no-root', null); return false }
    let st = null
    try { st = fs.statSync(root) } catch { st = null }
    if (!st || !st.isDirectory()) { setState('no-root', 'missing'); return false }
    meta = readMeta(root, { fs })
    if (!meta) { key = null; setState('off', 'no-meta'); return false }
    S.epoch = meta.epoch
    key = loadKey(root, { fs })
    if (!key) { setState('off', 'no-salt'); return false }
    if (writer === 'proxy' && !exists(enabledPath, fs)) { setState('off', 'not-enabled'); return false }
    return true
  }

  // ---- 第 2 步：建自己那一层子目录（不带 recursive，从不建根）
  function step2() {
    try {
      fs.mkdirSync(dir)
    } catch (e) {
      if (!(e && e.code === 'EEXIST')) { countErr(errCode(e)); setState('error', 'mkdir'); return false }
    }
    return true
  }

  // ---- 第 3 步：取锁
  const lockBody = () => ({ schema: 1, writer, pid: ownPid, instance, procStart, at: isoOf(now()) })
  function createLock() {
    let lfd = null
    try {
      lfd = fs.openSync(lockPath, 'wx')
    } catch (e) {
      if (e && e.code === 'EEXIST') return 'exists'
      countErr(errCode(e))
      return 'error'
    }
    try {
      const buf = Buffer.from(JSON.stringify(lockBody()) + '\n', 'utf8')
      const n = fs.writeSync(lfd, buf)
      if (n !== buf.length) throw Object.assign(new Error('short'), { code: 'ESHORT' })
      fs.closeSync(lfd)
      lfd = null
      return 'ok'
    } catch (e) {
      countErr(errCode(e))
      if (lfd !== null) { try { fs.closeSync(lfd) } catch { /* */ } }
      try { fs.unlinkSync(lockPath) } catch { /* */ }
      return 'error'
    }
  }
  function gotLock() {
    holdLock = true
    liveMap().set(lockKey, { instance, closed: false })
    lastRenew = now()
    return true
  }
  function markLiveClosed() {
    const e = liveMap().get(lockKey)
    if (e && e.instance === instance) e.closed = true
  }
  function stalePath() {
    const base = `${lockPath}.stale-${Math.floor(now())}`
    if (!exists(base, fs)) return base
    for (let i = 2; i < 100; i++) if (!exists(`${base}-${i}`, fs)) return `${base}-${i}`
    return `${base}-${randomBytes(3).toString('hex')}`
  }
  function acquire() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = createLock()
      if (r === 'ok') return gotLock()
      if (r === 'error') { setState('error', 'lock-io'); return false }
      const cur = readJsonImpl(lockPath, fs)
      let why
      if (!cur) {
        let mt
        try { mt = fs.statSync(lockPath).mtimeMs } catch { continue } // 刚被删：再试着建
        if (now() - mt > L.leaseMs) why = 'unreadable'
        else { setState('locked', 'held'); return false }
      } else if (cur.instance === instance) {
        return gotLock()
      } else if (cur.pid === ownPid) {
        const lw = liveMap().get(lockKey)
        if (lw && lw.instance === cur.instance && !lw.closed) { setState('locked', 'held'); return false }
        why = 'same-proc-closed'
      } else if (!pidAlive(cur.pid)) {
        why = 'dead'
      } else {
        let at = Date.parse(cur.at)
        if (!Number.isFinite(at)) { try { at = fs.statSync(lockPath).mtimeMs } catch { at = now() } }
        if (now() - at > L.leaseMs) why = 'expired'
        else { setState('locked', 'held'); return false }
      }
      // 接管：旧锁改名留着（P0 不删），再建
      try { fs.renameSync(lockPath, stalePath()) } catch { setState('locked', 'held'); return false }
      const r2 = createLock()
      if (r2 === 'ok') {
        pendingTakeover = {
          prevPid: Number.isSafeInteger(cur?.pid) ? cur.pid : null,
          prevInstance: typeof cur?.instance === 'string' && /^[0-9a-f]{16}$/.test(cur.instance) ? cur.instance : null,
          prevAt: typeof cur?.at === 'string' && cur.at.length <= 40 ? cur.at : null,
          why,
        }
        S.lockTakeovers++
        return gotLock()
      }
      if (r2 === 'exists') { setState('locked', 'held'); return false }
      setState('error', 'lock-io')
      return false
    }
    setState('locked', 'held')
    return false
  }
  function releaseLock() {
    if (!holdLock) return
    holdLock = false
    const cur = readJsonImpl(lockPath, fs)
    if (cur && cur.instance === instance) {
      try { fs.unlinkSync(lockPath) } catch (e) { countErr(errCode(e)) }
    }
    markLiveClosed()
  }
  function discardQueue() {
    for (const q of queue) {
      S.dropped++
      S.droppedByKind[q.kind] = (S.droppedByKind[q.kind] ?? 0) + 1
    }
    queue.length = 0
    queueBytes = 0
    dropPending = null
  }

  // ---- 第 4 步：接序号 next = max(L+1, C+1)，绝不从 0 起
  function step4() {
    const t = tailSeqImpl(dir, fs, L)
    if (t.error) { countErr(t.error); setState('error', 'seq-read'); return false }
    let C = 0
    const sj = readJsonImpl(seqPath, fs)
    if (sj && sj.writer === writer && sj.epoch === meta.epoch && Number.isSafeInteger(sj.lseq) && sj.lseq > 0) C = sj.lseq
    S.seqFrom = C > t.lseq ? 'ckpt' : t.lseq > 0 ? t.from : 'fresh'
    const base = Math.max(t.lseq, C, S.lastLseq)
    lseqFrom = base
    S.lastLseq = base
    return true
  }

  // ---- 打开 fd（3.6.1）：每次打开、重开都看尾字节
  function findTornStart(file, size) {
    let rfd = null
    try {
      rfd = fs.openSync(file, 'r')
      const start = Math.max(0, size - L.tailScan)
      const buf = Buffer.alloc(size - start)
      readFully(fs, rfd, buf, start)
      const i = buf.lastIndexOf(NL)
      if (i >= 0) return { offset: start + i + 1, length: size - (start + i + 1) }
      if (start === 0) return { offset: 0, length: size }
      return { offset: null, length: null }
    } catch {
      return { offset: null, length: null }
    } finally {
      if (rfd !== null) { try { fs.closeSync(rfd) } catch { /* */ } }
    }
  }
  function lastByte(file, size) {
    const rfd = fs.openSync(file, 'r')
    try {
      const b = Buffer.alloc(1)
      const n = fs.readSync(rfd, b, 0, 1, size - 1)
      if (n !== 1) throw Object.assign(new Error('short read'), { code: 'ESHORTREAD' })
      return b[0]
    } finally {
      try { fs.closeSync(rfd) } catch { /* */ }
    }
  }
  function openFd() {
    if (fd !== null) return true
    const ym = localMonth(now(), meta.tzOffsetMin)
    let files
    try { files = listFilesImpl(dir, fs) } catch (e) { fail(errCode(e)); return false }
    const mine = files.filter((f) => `${String(f.year).padStart(4, '0')}-${String(f.month).padStart(2, '0')}` === ym)
    let part = 1
    if (mine.length > 0) {
      const last = mine[mine.length - 1]
      part = last.size >= L.partMax ? last.part + 1 : last.part
    }
    fdName = mine.length > 0 && part === mine[mine.length - 1].part ? mine[mine.length - 1].name : partName(ym, part)
    fdMonth = ym
    const file = path.join(dir, fdName)
    try { fd = fs.openSync(file, 'a') } catch (e) { fd = null; fail(errCode(e)); return false }
    try { fdSize = fs.fstatSync(fd).size } catch (e) { fail(errCode(e)); return false }
    if (fdSize > 0) {
      let b
      try { b = lastByte(file, fdSize) } catch (e) { fail(errCode(e)); return false }
      if (b !== NL) {
        const torn = findTornStart(file, fdSize)
        let n
        try { n = fs.writeSync(fd, Buffer.from('\n')) } catch (e) { fail(errCode(e)); return false }
        if (n !== 1) { fail('ESHORT'); return false }
        fdSize += 1
        S.tornFixed++
        internalAppend('op', { ref: wref('torn-tail'), data: { offset: torn.offset, length: torn.length }, status: 'fixed' })
      }
    }
    return true
  }
  function ensureFd() {
    if (fd !== null) {
      if (localMonth(now(), meta.tzOffsetMin) === fdMonth && fdSize < L.partMax) return true
      closeFd()
    }
    return openFd()
  }

  // ---- 写
  function enforceCaps() {
    while (queue.length > 0 && (queue.length > L.bufferRows || queueBytes > L.bufferBytes)) {
      let i = queue.findIndex((q) => q.kind === 'request-manifest')
      if (i < 0) i = 0
      const [q] = queue.splice(i, 1)
      queueBytes -= q.buf.length
      S.dropped++
      S.droppedByKind[q.kind] = (S.droppedByKind[q.kind] ?? 0) + 1
      if (!dropPending) dropPending = { count: 0, byKind: {}, firstLseq: q.lseq, lastLseq: q.lseq }
      dropPending.count++
      dropPending.byKind[q.kind] = (dropPending.byKind[q.kind] ?? 0) + 1
      dropPending.firstLseq = Math.min(dropPending.firstLseq, q.lseq)
      dropPending.lastLseq = Math.max(dropPending.lastLseq, q.lseq)
    }
  }
  function pump(force = false) {
    if (force || now() >= retryAt) {
      while (queue.length > 0) {
        if (!ensureFd()) break
        const q = queue[0]
        let n
        try { n = fs.writeSync(fd, q.buf) } catch (e) { fail(errCode(e)); break }
        if (n !== q.buf.length) {
          fdSize += Number.isSafeInteger(n) && n > 0 ? n : 0
          fail('ESHORT') // 这一行留在缓冲最前；重开时隔离半截
          break
        }
        queue.shift()
        queueBytes -= q.buf.length
        fdSize += n
        S.written++
        if (queue.length === 0 && dropPending) {
          const d = dropPending
          dropPending = null
          internalAppend('op', { ref: wref('dropped'), data: d, status: 'dropped' })
        }
      }
      if (queue.length === 0 && seqPending) writeSeq()
    }
    enforceCaps()
  }
  /** 退避期内不碰盘：记下来，等缓冲冲完再写（force：close、放锁时照写）。 */
  function writeSeq(force = false) {
    if (!holdLock || !meta || S.lastLseq < 1) return
    if (!force && now() < retryAt) { seqPending = true; return }
    seqPending = false
    const code = atomicWrite(seqPath, { schema: 1, writer, epoch: meta.epoch, lseq: S.lastLseq, at: isoOf(now()) }, fs)
    if (code !== null) countErr(code)
  }
  function buildRow(kind, f, lseq) {
    return {
      schema: SCHEMA,
      writer,
      epoch: S.epoch,
      lseq,
      id: `${letter}${S.epoch}-${lseq}`,
      kind,
      ref: isObj(f.ref) ? f.ref : {},
      data: f.data !== null && typeof f.data === 'object' ? f.data : null,
      author: normReaderRole(strOrNull(f.author)),
      relayer: strOrNull(f.relayer),
      readers: normReaders(f.readers),
      readersBy: typeof f.readersBy === 'string' ? f.readersBy : 'n/a',
      occurredAt: strOrNull(f.occurredAt),
      learnedAt: typeof f.learnedAt === 'string' ? f.learnedAt : isoOf(now()),
      derivedFrom: Array.isArray(f.derivedFrom) ? f.derivedFrom.filter((x) => typeof x === 'string').slice(0, 200) : [],
      supersedes: null,
      status: strOrNull(f.status),
      hash: strOrNull(f.hash),
      size: isObj(f.size) ? f.size : null,
    }
  }
  /** 请求清单太长：从前往后丢 data.add，标 truncated。放不下回 null。 */
  function shrink(row) {
    if (row.kind !== 'request-manifest' || !isObj(row.data) || !Array.isArray(row.data.add)) return null
    const add = row.data.add
    const empty = { ...row, data: { ...row.data, add: [], truncated: true } }
    const budget = L.rowMax - (Buffer.byteLength(JSON.stringify(empty), 'utf8') + 1)
    if (budget < 0) return null
    let from = add.length
    let used = 0
    while (from > 0) {
      const sz = Buffer.byteLength(JSON.stringify(add[from - 1]) ?? 'null', 'utf8') + 1
      if (used + sz > budget) break
      used += sz
      from--
    }
    const nr = { ...row, data: { ...row.data, add: add.slice(from), truncated: true } }
    const json = JSON.stringify(nr)
    return Buffer.byteLength(json, 'utf8') + 1 <= L.rowMax ? { row: nr, json } : null
  }
  function internalAppend(kind, fields) {
    const f = isObj(fields) ? fields : {}
    const lseq = S.lastLseq + 1
    let row = buildRow(kind, f, lseq)
    let json
    try { json = JSON.stringify(row) } catch { countErr('EBADROW'); return null }
    if (typeof json !== 'string') { countErr('EBADROW'); return null }
    if (Buffer.byteLength(json, 'utf8') + 1 > L.rowMax) {
      const fit = shrink(row)
      if (!fit) {
        S.dropped++
        S.droppedByKind.oversize = (S.droppedByKind.oversize ?? 0) + 1
        countErr('EOVERSIZE')
        return null
      }
      row = fit.row
      json = fit.json
    }
    S.lastLseq = lseq
    const buf = Buffer.from(json + '\n', 'utf8')
    queue.push({ lseq, kind, buf })
    queueBytes += buf.length
    if (++sinceCkpt >= L.seqEvery) { sinceCkpt = 0; writeSeq() }
    return { id: row.id, lseq }
  }
  function emitStart() {
    internalAppend('op', {
      ref: wref('writer-start'),
      data: { pid: ownPid, procStart, instance, version, coreVersion: VERSION, schema: SCHEMA, tzOffsetMin: meta.tzOffsetMin, seqFrom: S.seqFrom, lseqFrom, resume: started },
      status: 'start',
    })
    started = true
    if (pendingTakeover) {
      internalAppend('op', { ref: wref('lock-takeover'), data: pendingTakeover, status: 'taken' })
      pendingTakeover = null
    }
  }

  // ---- 第 5 步：off 在就停（锁留着），否则打开当月文件、写 writer-start
  function step5() {
    lastOffCheck = now()
    if (exists(offPath, fs)) { setState('off', 'off-file'); return }
    setState('on', null)
    openFd()
    emitStart()
    pump()
  }

  function runOpen() {
    try {
      if (!step1()) return
      if (!step2()) return
      if (!acquire()) return
      if (!step4()) return
      step5()
    } catch (e) {
      countErr(errCode(e))
      setState('error', holdLock ? 'seq-read' : 'lock-io')
    }
  }

  // ---- tick 里的几样
  function renew() {
    const cur = readJsonImpl(lockPath, fs)
    if (!cur || cur.instance !== instance) {
      // 锁已经不是自己的：关 fd、不写任何行、停
      closeFd()
      holdLock = false
      discardQueue()
      S.lockLost++
      setState('locked', 'lock-lost')
      lastRetry = now()
      return
    }
    const code = atomicWrite(lockPath, lockBody(), fs)
    if (code !== null) countErr(code)
  }
  function goOff(why) {
    pump()
    internalAppend('op', { ref: wref('off'), data: { why }, status: 'off' })
    pump()
    closeFd()
  }
  function checkOff() {
    if (writer === 'proxy' && !exists(enabledPath, fs)) {
      if (S.state === 'on') goOff('not-enabled')
      closeFd()
      writeSeq(true)
      discardQueue()
      releaseLock()
      setState('off', 'not-enabled')
      return
    }
    const off = exists(offPath, fs)
    if (S.state === 'on' && off) {
      goOff('off-file')
      setState('off', 'off-file')
    } else if (S.state === 'off' && S.reason === 'off-file' && !off) {
      setState('on', null)
      openFd()
      emitStart()
      pump()
    }
  }

  const api = {
    get key() { return key },
    get meta() { return meta },
    append(kind, fields) {
      try {
        if (closed || S.state !== 'on') {
          S.skipped[S.state] = (S.skipped[S.state] ?? 0) + 1
          return null
        }
        if (!KINDS.includes(kind)) { countErr('EBADKIND'); return null }
        const r = internalAppend(kind, fields)
        if (r === null) return null
        pump()
        return r
      } catch {
        return null
      }
    },
    tick() {
      try {
        if (closed) return
        const t = now()
        if (holdLock && t - lastRenew >= L.renewMs) { lastRenew = t; renew() }
        if (S.state === 'on') {
          if (t - lastOffCheck >= L.offCheckMs) { lastOffCheck = t; checkOff() }
          if (S.state === 'on' && queue.length > 0 && now() >= retryAt) pump()
        } else if (S.state === 'off') {
          if (t - lastOffCheck >= L.offCheckMs) {
            lastOffCheck = t
            if (S.reason === 'off-file') checkOff()
            // not-enabled，和打开那一刻 meta.json / salt 读不出（杀软、备份软件占着）：一样每分钟重开一次
            else if (S.reason === 'not-enabled' || S.reason === 'no-meta' || S.reason === 'no-salt') runOpen()
          }
        } else if (S.state === 'locked' || S.state === 'error' || (S.state === 'no-root' && S.reason === 'missing')) {
          // 根晚到（打开时还不在）也每分钟看一次；runOpen 第 1 步只 stat，从不建根
          if (t - lastRetry >= L.retryMs) { lastRetry = t; runOpen() }
        }
      } catch {
        /* 不抛 */
      }
    },
    flush() {
      try {
        if (!closed && S.state === 'on') pump()
      } catch {
        /* 不抛 */
      }
    },
    state() {
      return {
        state: S.state,
        reason: S.reason,
        epoch: S.epoch,
        lseq: S.lastLseq,
        written: S.written,
        buffered: queue.length,
        bufferedBytes: queueBytes,
        dropped: S.dropped,
        droppedByKind: { ...S.droppedByKind },
        errors: { ...S.errors },
        lastError: S.lastError ? { ...S.lastError } : null,
        tornFixed: S.tornFixed,
        lockTakeovers: S.lockTakeovers,
        lockLost: S.lockLost,
        seqFrom: S.seqFrom,
        file: fdName,
        skipped: { ...S.skipped },
      }
    },
    close(reason) {
      try {
        if (closed) return
        if (S.state === 'on') {
          pump(true)
          internalAppend('op', { ref: wref('writer-stop'), data: { reason: cleanReason(reason), written: S.written, dropped: S.dropped }, status: 'stop' })
          pump(true)
        }
        closeFd()
        if (holdLock) {
          writeSeq(true)
          releaseLock()
        }
        markLiveClosed()
        discardQueue()
        closed = true
        setState('off', 'closed')
      } catch {
        closed = true
      }
    },
  }

  if (!letter) {
    setState('error', 'lock-io')
    countErr('EBADWRITER')
    return api
  }
  lastOffCheck = lastRetry = lastRenew = now()
  runOpen()
  return api
}

// ---------------------------------------------------------------- 3.9 对账（离线工具用）

const RECON_CLASSES = [
  'paired', 'paired-no-usage', 'bridge-only', 'egress-untagged', 'egress-orphan', 'model-mismatch', 'resent', 'side',
  'route-unpaired', 'route-count', 'landed-vs-routed', 'deliver-unknown', 'deliver-interrupted', 'not-attempted', 'seq-gap', 'teach-strict',
]

const tOf = (r) => {
  const t = Date.parse(r?.learnedAt)
  return Number.isFinite(t) ? t : null
}

/**
 * 对账（见 docs/zh/evidence-ledger.md「请求清单和出口哈希怎么对账」）。只回计数和证据 id。
 * counts 里除了 16 个类，还有细分键「类:原因」（resent:<reason>、side:egress:<reason>、side:usage、route-unpaired:missing|hash、
 * not-attempted:<status>:<reason>、seq-gap:dropped、seq-gap:dup、teach-strict:dsh）。
 * statusSnapshots：[{ at: ISO 或毫秒, routed: 数 }]（tools/status-baseline.mjs 取的 status.router.routed）。
 */
export function reconcile(opts) {
  const { bridgeRows = [], pluginRows = [], proxyRows = [], windowMs = 600_000, statusSnapshots = [] } = O(opts)
  try {
    const B = Array.isArray(bridgeRows) ? bridgeRows.filter(isObj) : []
    const P = Array.isArray(pluginRows) ? pluginRows.filter(isObj) : []
    const G = Array.isArray(proxyRows) ? proxyRows.filter(isObj) : []
    const counts = {}
    const ids = {}
    for (const c of RECON_CLASSES) { counts[c] = 0; ids[c] = [] }
    const add = (cls, id, n = 1) => {
      counts[cls] = (counts[cls] ?? 0) + n
      if (id !== undefined && id !== null) {
        const list = (ids[cls] ??= [])
        if (list.length < 200) list.push(String(id))
      }
    }
    const action = (r) => (r.kind === 'op' ? r.ref?.action : undefined)
    const bReq = B.filter((r) => r.kind === 'request-manifest' && r.ref?.layer === 'bridge')
    const bUtt = B.filter((r) => r.kind === 'utterance' && r.ref?.layer === 'route')
    const bRoute = B.filter((r) => action(r) === 'route')
    const bDeliv = B.filter((r) => r.kind === 'delivery')
    const bDend = B.filter((r) => action(r) === 'deliver')
    const bStart = B.filter((r) => action(r) === 'writer-start')
    const pUtt = P.filter((r) => r.kind === 'utterance' && r.ref?.layer === 'dsh')
    const pTool = P.filter((r) => r.kind === 'tool-result')
    const gEgr = G.filter((r) => r.kind === 'request-manifest' && r.ref?.layer === 'egress')
    const gUse = G.filter((r) => r.kind === 'usage' && r.ref?.layer === 'provider')

    // ---- 请求清单 ↔ 出口
    const egrByReq = new Map()
    for (const e of gEgr) {
      const k = e.ref?.fishReq
      if (isStr(k)) { if (!egrByReq.has(k)) egrByReq.set(k, []); egrByReq.get(k).push(e) }
    }
    const usedCaps = new Set(gUse.map((u) => u.ref?.captureId).filter(isStr))
    const bySession = {}
    const sess = (r) => {
      const k = isStr(r.ref?.sessionId) ? r.ref.sessionId : '?'
      return (bySession[k] ??= { paired: 0, 'bridge-only': 0, 'paired-no-usage': 0, 'model-mismatch': 0 })
    }
    for (const r of bReq) {
      const t = tOf(r)
      const cand = egrByReq.get(r.ref?.rid) ?? []
      const m = cand.filter((e) => { const te = tOf(e); return t !== null && te !== null && Math.abs(te - t) <= windowMs })
      const s = sess(r)
      if (m.length > 0) {
        add('paired', r.id); s.paired++
        if (!m.some((e) => usedCaps.has(e.ref?.captureId))) { add('paired-no-usage', r.id); s['paired-no-usage']++ }
        const bm = r.data?.model
        if (isStr(bm) && m.some((e) => isStr(e.data?.model) && e.data.model !== bm)) { add('model-mismatch', r.id); s['model-mismatch']++ }
      } else {
        add('bridge-only', r.id); s['bridge-only']++
      }
    }
    const rids = new Set(bReq.map((r) => r.ref?.rid).filter(isStr))
    for (const e of gEgr) {
      const k = e.ref?.fishReq
      const lane = e.data?.lane
      if (k === null || k === undefined) { if (lane !== 'side') add('egress-untagged', e.id) } else if (!rids.has(k)) add('egress-orphan', e.id)
      if (lane === 'resend') { add('resent', e.id); add(`resent:${e.data?.reason ?? '?'}`) }
      if (lane === 'side') { add('side', e.id); add(`side:egress:${e.data?.reason ?? '?'}`) }
    }
    for (const u of gUse) if (u.data?.lane === 'side') { add('side', u.id); add('side:usage') }

    // ---- 来话：桥 route ↔ 插件 user/message
    const pByRpc = new Map()
    for (const p of pUtt) {
      const k = p.ref?.rpcId
      if (isStr(k)) { if (!pByRpc.has(k)) pByRpc.set(k, []); pByRpc.get(k).push(p) }
    }
    for (const u of bUtt) {
      const pl = pByRpc.get(u.ref?.rpcId)
      if (!pl) { add('route-unpaired', u.id); add('route-unpaired:missing') } else if (!pl.some((p) => p.hash === u.hash)) { add('route-unpaired', u.id); add('route-unpaired:hash') }
    }
    const routed = bRoute.filter((r) => r.status === 'routed')
    add('route-count', undefined, routed.length)
    const landed = pUtt.filter((p) => p.data?.origin === 'route')
    const landedRpc = new Set(landed.map((p) => p.ref?.rpcId).filter(isStr))
    counts['landed-vs-routed'] = routed.length - landed.length
    for (const r of routed) if (!landedRpc.has(r.ref?.rpcId) && ids['landed-vs-routed'].length < 200) ids['landed-vs-routed'].push(String(r.id))

    // ---- 开机分段（按桥的 writer-start，resume:true 的不切）
    const boots = bStart.filter((r) => r.data?.resume !== true).sort((a, b) => (a.lseq ?? 0) - (b.lseq ?? 0))
    const segs = []
    const firstLseq = boots.length > 0 ? boots[0].lseq ?? 0 : Infinity
    const anyBefore = B.some((r) => Number.isFinite(r.lseq) && r.lseq < firstLseq)
    if (boots.length === 0 || anyBefore) segs.push({ start: null, from: -Infinity, fromT: -Infinity })
    for (const b of boots) segs.push({ start: b.id, from: b.lseq ?? 0, fromT: tOf(b) ?? -Infinity })
    const snaps = (Array.isArray(statusSnapshots) ? statusSnapshots : [])
      .map((s) => ({ t: typeof s?.at === 'number' ? s.at : Date.parse(s?.at), routed: s?.routed }))
      .filter((s) => Number.isFinite(s.t) && typeof s.routed === 'number')
      .sort((a, b) => a.t - b.t)
    const segments = segs.map((sg, i) => {
      const next = segs[i + 1]
      const toL = next ? next.from : Infinity
      const toT = next ? next.fromT : Infinity
      const inB = (r) => Number.isFinite(r.lseq) && r.lseq >= sg.from && r.lseq < toL
      const inT = (t) => t !== null && t >= sg.fromT && t < toT
      const inSnaps = snaps.filter((s) => inT(s.t))
      return {
        start: sg.start,
        startAt: Number.isFinite(sg.fromT) ? isoOf(sg.fromT) : null,
        endAt: Number.isFinite(toT) ? isoOf(toT) : null,
        routed: routed.filter(inB).length,
        statusRouted: inSnaps.length > 0 ? inSnaps[inSnaps.length - 1].routed : null,
        pluginSysIm: pUtt.filter((p) => isStr(p.ref?.rpcId) && p.ref.rpcId.startsWith('sys-im-') && inT(tOf(p))).length,
      }
    })

    // ---- 送达
    const endCalls = new Set(bDend.map((r) => r.ref?.callId).filter(isStr))
    for (const p of pTool) if (p.ref?.tool === 'im_send' && isStr(p.ref?.callId) && !endCalls.has(p.ref.callId)) add('deliver-unknown', p.id)
    // 发到一半没了：同一个键（callId，没有就教学编号）的 delivery 和收尾按 lseq 排开走一遍，每一段「delivery … 收尾」是一次尝试，
    // 走完还开着的那次就是没收尾。进教学队列（queued）、被拒（rejected）、戳一戳（poke）那几行不算收尾，排在 delivery 前面的收尾也不算
    // （教学模式下进队列那行带同一个编号，原来被当成了收尾；第一次放行的收尾也盖住了第二次）。
    // 没有 callId、也没有教学编号的 delivery 照旧一行算一次（配不上收尾）。
    const NOT_END = ['rejected', 'queued', 'poke']
    const keyOf = (r) => (isStr(r.ref?.callId) ? 'c:' + r.ref.callId : isStr(r.ref?.teachId) ? 't:' + r.ref.teachId : null)
    const lseqOf = (r) => (Number.isFinite(r.lseq) ? r.lseq : Infinity)
    const attempts = new Map()
    for (const d of bDeliv) {
      const k = keyOf(d)
      if (k === null) { add('deliver-interrupted', d.id); continue }
      if (!attempts.has(k)) attempts.set(k, [])
      attempts.get(k).push({ l: lseqOf(d), d })
    }
    for (const r of bDend) {
      if (NOT_END.includes(r.status)) continue
      const k = keyOf(r)
      // 收尾行带着 callId 时也认它的教学编号（放行那一支只带 teachId；带 callId 的收尾按 callId 配）
      for (const kk of [k, isStr(r.ref?.callId) && isStr(r.ref?.teachId) ? 't:' + r.ref.teachId : null]) {
        if (kk !== null && attempts.has(kk)) attempts.get(kk).push({ l: lseqOf(r), end: true })
      }
    }
    for (const [, list] of attempts) {
      list.sort((a, b) => a.l - b.l || (a.end ? 1 : 0) - (b.end ? 1 : 0))
      let open = null
      for (const x of list) {
        if (x.end) open = null
        else if (open === null) open = x.d
      }
      if (open !== null) add('deliver-interrupted', open.id)
    }
    for (const r of bDend) {
      if (['rejected', 'queued', 'poke'].includes(r.status)) { add('not-attempted', r.id); add(`not-attempted:${r.status}:${r.data?.reason ?? '-'}`) }
    }

    // ---- 序号缺口（每个写者、每个纪元）
    for (const rows of [B, P, G]) {
      const groups = new Map()
      for (const r of rows) {
        if (!Number.isSafeInteger(r.lseq) || !isStr(r.writer)) continue
        const k = `${r.writer}|${r.epoch}`
        if (!groups.has(k)) groups.set(k, [])
        groups.get(k).push(r)
      }
      for (const [, list] of groups) {
        const drops = list.filter((r) => action(r) === 'dropped').map((r) => [r.data?.firstLseq, r.data?.lastLseq]).filter(([a, b]) => Number.isSafeInteger(a) && Number.isSafeInteger(b))
        const ls = list.map((r) => r.lseq).sort((a, b) => a - b)
        const letter = WRITERS[list[0].writer] ?? '?'
        const ep = list[0].epoch
        for (let i = 1; i < ls.length; i++) {
          if (ls[i] === ls[i - 1]) { add('seq-gap:dup', `${letter}${ep}-${ls[i]}`); continue }
          if (ls[i] === ls[i - 1] + 1) continue
          const a = ls[i - 1] + 1
          const b = ls[i] - 1
          const n = b - a + 1
          const covered = drops.some(([x, y]) => x <= a && b <= y)
          if (covered) add('seq-gap:dropped', `${letter}${ep}-${a}..${b}`, n)
          else add('seq-gap', `${letter}${ep}-${a}..${b}`, n)
        }
      }
    }

    // ---- 纯度门：带教学便条、整条只给她
    const onlyFish = (r) => Array.isArray(r.readers) && r.readers.length === 1 && r.readers[0] === 'fish'
    for (const u of bUtt) if (typeof u.data?.teachLines === 'number' && u.data.teachLines > 0 && onlyFish(u)) add('teach-strict', u.id)
    for (const u of pUtt) if (typeof u.data?.teachLines === 'number' && u.data.teachLines > 0 && onlyFish(u)) add('teach-strict:dsh', u.id)

    return { counts, ids, bySession, segments }
  } catch {
    return null
  }
}

export { normReaderRole }
