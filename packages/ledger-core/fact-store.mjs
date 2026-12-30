// fact-store.mjs —— 基于 Node 22 内置 node:sqlite + FTS5 的只读派生原话事实与跨段查询底座（零外部依赖）。
//
// 设计原则：
// 1. 原物不改、派生可随时重建：只存标准化后的原话事实投影与单双字 FTS5 倒排（按 integer rowid = facts.rowid 关联，O(log N) 增删），不替代 DSH 会话日志或事件流真源。
// 2. 受众隔离与单调撤回墓碑：
//    - 未知 / 混合受众一律 Fail-Closed 返回 0 行；
//    - 跨通道归一化去重（speaker + norm_hash ±10 分钟窗口合并为单行，同时把全部 factId / refId / mid 记入 fact_refs）；
//    - 撤回墓碑跨 fact_id / ref_id / OneBot mid / 同窗口 norm_hash 镜像与关联 beliefs 单调锁定（ON CONFLICT 保 MAX(tombstoned)，已撤回行永不重入 FTS5）；
//    - 模型可见输出（searchFacts / aggregateFacts / SQL 快照）一律经 sanitizeVisibleFactFields 脱敏，零裸 QQ 号与裸群号暴露；
//    - context_query 仅开放只读 SELECT / WITH SQL（已彻底移除脚本 Code Mode），在独立无窗口 Node 子进程池中
//      流式投影物理裁剪后的 :memory: 快照并用 stmt.iterate() 流式读取、带单查询隔离硬超时中断，零阻塞宿主主线程。

import { DatabaseSync } from 'node:sqlite'
import { spawn, spawnSync } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import nodeFs from 'node:fs'
import path from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { OWNER_ROLE, LEGACY_OWNER_ROLES, readersOfChat, loadKey } from './ledger-core.mjs'
import { addContext, bestSpot, cutNames, EN_STOP_WORDS, judge, liftLatest, MENTIONED, nameParts, namesIn, NOT_ASKER, NOT_NAMED, planQuestion, preferLatest, RANK_ROWS, scoreOwn, subjectOf, uncovered, unitFts, WEAK_CHARS, weighUnits, without } from './fact-rank.mjs'
import { wordForms } from './en-forms.mjs'

export const FACT_SCHEMA_VERSION = 5
export const DEFAULT_TZ_OFFSET_MIN = 540 // 0.2.6 以前建的库都按 UTC+9；新库按建库那台机器，存在库里（见 factTzOffsetMin）
export const DEFAULT_DAY_ROLLOVER_HOUR = 3 // 项目标准：凌晨 03:00 日界

const SELF_FILE = fileURLToPath(import.meta.url)
const WIN = process.platform === 'win32'
const DEDUP_WINDOW_MS = 600_000 // ±10 分钟同源基础去重窗口
const HEARD_MIRROR_BEFORE_MS = 60_000 // heard 允许比实时入库早 60s
const HEARD_MIRROR_AFTER_MS = 86_400_000 // heard 允许比实时入库滞后最多 24h
const INGEST_BATCH_SIZE = 250 // 小批次事务提交，避免长持 SQLite 写锁
const MIGRATION_CHUNK_SIZE = 1000 // v5 迁移分块事务大小，避免长锁
const SYNC_BUSY_TIMEOUT_MS = 1000
const SYNC_MAX_RETRIES = 2
const WORKER_BUSY_TIMEOUT_MS = 2500
const WORKER_MAX_RETRIES = 6
const MAX_ACTIVE_SQL_WORKERS = 4
const MAX_IDLE_SQL_WORKERS = 2
const WORKER_IDLE_EXIT_MS = 15_000
const MEMORY_SNAPSHOT_MAX_ROWS = 20_000 // 再大的快照放匿名临时文件，内存里只有页缓存那一截（投影时定的上限 48 MB），留着给下一句用也占不了多少
const STAMP_SETTLED_MS = 2000 // 库刚写完两秒之内认的「没变」不作数（见 fileStampOf）

const ck = (p) => (WIN ? path.resolve(p).toLowerCase() : path.resolve(p))
const isUnder = (p, dir) => {
  const a = ck(p)
  const b = ck(dir)
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v) => typeof v === 'string'

const BUSY_WAIT_SAB = new Int32Array(new SharedArrayBuffer(4))
function sleepSyncMs(ms) {
  if (ms <= 0) return
  try {
    Atomics.wait(BUSY_WAIT_SAB, 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) { /* spin fallback */ }
  }
}

function isSqliteBusyError(err) {
  const msg = `${err?.code ?? ''} ${err?.errstr ?? ''} ${err?.message ?? ''}`
  return /SQLITE_(?:BUSY|LOCKED)|database (?:table )?is (?:locked|busy)/i.test(msg) || err?.errcode === 5 || err?.errcode === 6
}

function withSqliteBusyRetry(fn, maxRetries = SYNC_MAX_RETRIES, maxSleepMs = 80) {
  let lastErr = null
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return fn()
    } catch (err) {
      lastErr = err
      if (!isSqliteBusyError(err) || attempt === maxRetries) throw err
      const jitter = Math.floor(Math.random() * 12)
      sleepSyncMs(Math.min(maxSleepMs, 15 * (2 ** attempt) + jitter))
    }
  }
  throw lastErr
}

const HOME_DIR_RAW = homedir()
const TMP_DIR_RAW = tmpdir()

/**
 * 剥除错误消息中的本机绝对路径（Windows 盘符、UNC/WSL、Unix 家目录/临时目录、file:// URL），防止路径信息外泄。
 */
export function scrubLocalPaths(rawText) {
  let s = String(rawText ?? '')
  if (!s) return ''
  for (const base of [HOME_DIR_RAW, TMP_DIR_RAW]) {
    if (isStr(base) && base.length >= 3) {
      const variants = [base, base.replace(/\\/g, '/'), base.replace(/\//g, '\\')]
      for (const v of variants) {
        if (!v) continue
        const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        s = s.replace(new RegExp(`${esc}(?:[\\\\/][^\\s"'\`<>|:*?;,()\\[\\]{}]*)?`, WIN ? 'gi' : 'g'), '<local-path>')
      }
    }
  }
  s = s.replace(/file:\/\/\/?[^\s"'`<>|)]+/gi, '<local-path>')
  s = s.replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"'`<>|:*?;,()[\]{}]*/g, '<local-path>')
  s = s.replace(/\\\\[^\s"'`<>|:*?;,()[\]{}]+/g, '<local-path>')
  s = s.replace(/(?<![A-Za-z0-9_.~-])\/(?:Users|home|var|tmp|private|opt|etc|mnt|cygdrive)\/[^\s"'`<>|:*?;,()[\]{}]*/g, '<local-path>')
  return s
}

/**
 * 生成严格 12 位小写十六进制摘要，且保证不出现连续 5 位及以上纯十进制数字（避免被当作裸号码）。
 */
function safeHex12(seed) {
  const hex = createHash('sha256').update(String(seed ?? ''), 'utf8').digest('hex').slice(0, 12)
  return hex.replace(/(\d{4})(\d)/g, (_, pre, d) => pre + 'abcdef'[Number(d) % 6])
}

const HAS_FIVE_DIGITS_OR_QQ_RE = /\d{5}|qq:/i
const PRESERVE_HMAC_CHAN_RE = /(\bqq:(?:group|private):h[0-9a-f]{8,64}\b)|(\d{6,})/gi

function scrubDigitsPreservingHmac(text, replacer) {
  return String(text ?? '').replace(PRESERVE_HMAC_CHAN_RE, (full, hmacChan, digits) => (hmacChan ? full : replacer(digits)))
}

function sanitizeVisibleChannel(rawChannel) {
  const s = String(rawChannel ?? '').trim() || 'self'
  if (!HAS_FIVE_DIGITS_OR_QQ_RE.test(s)) return s
  const hmacGroup = /^(?:rt:)?qq:group:(h[0-9a-f]{8,64})$/i.exec(s)
  if (hmacGroup) return `qq:group:${hmacGroup[1].toLowerCase()}`
  const hmacPriv = /^(?:rt:)?qq:private:(h[0-9a-f]{8,64})$/i.exec(s)
  if (hmacPriv) return `qq:private:${hmacPriv[1].toLowerCase()}`

  let out = s
    .replace(/\brt:qq:(group|private):\d{5,}(?::[^\s]*)?/gi, (_, kind) => `qq:${kind.toLowerCase()}`)
    .replace(/\bqq:(group|private):\d{5,}(?::[^\s]*)?/gi, (_, kind) => `qq:${kind.toLowerCase()}`)
  out = scrubDigitsPreservingHmac(out, (m) => `h${safeHex12(m)}`)
  return out || 'self'
}

// 话题与说话人、编号同在一行，沿用频道里的账号脱敏，空话题不补标签。
function sanitizeVisibleTopic(topic) {
  const label = String(topic ?? '').replace(/[\[\]\r\n\u2028\u2029]+/gu, ' ').trim()
  return label ? sanitizeVisibleChannel(label) : ''
}

function sanitizeVisibleSpeaker(rawSpeaker, role = 'user') {
  const norm = normalizeSpeaker(rawSpeaker, role)
  if (norm === 'owner' || norm === 'fish' || norm === 'unknown') return norm
  if (!HAS_FIVE_DIGITS_OR_QQ_RE.test(norm)) return norm
  const hmacSpeaker = /^(?:rt:)?(qq:(?:group|private):h[0-9a-f]{8,64})$/i.exec(norm)
  if (hmacSpeaker) return hmacSpeaker[1].toLowerCase()
  let out = norm
    .replace(/\brt:qq:(group|private):\d{5,}(?::[^\s]*)?/gi, (_, kind) => `qq:${kind.toLowerCase()}`)
    .replace(/\bqq:(group|private):\d{5,}(?::[^\s]*)?/gi, (_, kind) => `qq:${kind.toLowerCase()}`)
    .replace(/\b(member|guest|voice|user|uid|uin|qq):(\d{5,})\b/gi, (_, prefix, num) => `${prefix.toLowerCase()}:u_${safeHex12(num)}`)
  if (/^\d{5,}$/.test(out)) {
    return `u_${safeHex12(out)}`
  }
  out = scrubDigitsPreservingHmac(out, (m) => `u_${safeHex12(m)}`)
  return out
}

function sanitizeVisibleId(rawId) {
  const s = String(rawId ?? '').trim()
  if (!s || !HAS_FIVE_DIGITS_OR_QQ_RE.test(s)) return s
  const hmacChan = /^(?:rt:)?(qq:(?:group|private):h[0-9a-f]{8,64})$/i.exec(s)
  if (hmacChan) return hmacChan[1].toLowerCase()
  const masked = s.replace(/qq:(?:group|private):h[0-9a-f]{8,64}/gi, '')
  if (/(?:rt:)?qq:(?:group|private):\d{5,}/i.test(masked) || /^\d{6,}$/.test(masked) || /\d{6,}/.test(masked)) {
    return `ref_${safeHex12(s)}`
  }
  return s
}

/**
 * 读取账本密钥（loadKey(ledgerDir) / key.bin），否则在 fallbackKeyDir 原子创建 32 字节 fact-hmac.key（0o600, wx）。
 */
export function loadOrCreateFactHmacKey({ ledgerDir, fallbackKeyDir } = {}) {
  if (isStr(ledgerDir) && ledgerDir.trim()) {
    const dir = path.resolve(ledgerDir.trim())
    const k = loadKey(dir)
    if (Buffer.isBuffer(k) && k.length === 32) return k
    try {
      const kb = nodeFs.readFileSync(path.join(dir, 'key.bin'))
      if (kb.length === 32) return Buffer.from(kb)
      const m = /^([0-9a-f]{64})\s*$/i.exec(kb.toString('utf8'))
      if (m) return Buffer.from(m[1], 'hex')
    } catch { /* ignore */ }
  }
  const keyDir = isStr(fallbackKeyDir) && fallbackKeyDir.trim()
    ? path.resolve(fallbackKeyDir.trim())
    : (isStr(ledgerDir) && ledgerDir.trim() ? path.resolve(ledgerDir.trim()) : path.join(TMP_DIR_RAW, 'fish-ledger-keys'))
  nodeFs.mkdirSync(keyDir, { recursive: true })
  const keyFile = path.join(keyDir, 'fact-hmac.key')
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const existing = nodeFs.readFileSync(keyFile)
      if (existing.length === 32) return Buffer.from(existing)
      const m = /^([0-9a-f]{64})\s*$/i.exec(existing.toString('utf8'))
      if (m) return Buffer.from(m[1], 'hex')
      if (existing.length === 0) {
        sleepSyncMs(10)
        continue
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    const generated = randomBytes(32)
    try {
      nodeFs.writeFileSync(keyFile, generated, { flag: 'wx', mode: 0o600 })
      try { nodeFs.chmodSync(keyFile, 0o600) } catch { /* ignore on win32 */ }
      return generated
    } catch (err) {
      if (err?.code === 'EEXIST') {
        sleepSyncMs(5)
        continue
      }
      throw err
    }
  }
  const finalBuf = nodeFs.readFileSync(keyFile)
  if (finalBuf.length === 32) return Buffer.from(finalBuf)
  const m = /^([0-9a-f]{64})\s*$/i.exec(finalBuf.toString('utf8'))
  if (m) return Buffer.from(m[1], 'hex')
  throw new Error('Failed to load or create 32-byte fact-hmac.key')
}

/**
 * 使用带密钥 HMAC-SHA256 生成非主人私聊假名通道 `qq:private:h<16hex>`。
 */
export function toKeyedPrivateChannel(hmacKey, peerId) {
  const raw = String(peerId ?? '').trim()
  if (!raw) return 'qq:private'
  const already = /^(?:rt:)?(qq:private:h[0-9a-f]{8,64})$/i.exec(raw)
  if (already) return already[1].toLowerCase()
  const cleanPeer = raw.replace(/^(?:rt:)?(?:qq:)?private:/i, '').trim()
  if (!cleanPeer) return 'qq:private'
  let keyBuf = hmacKey
  if (isStr(hmacKey) && /^[0-9a-f]{64}$/i.test(hmacKey.trim())) {
    keyBuf = Buffer.from(hmacKey.trim(), 'hex')
  }
  if (!(keyBuf instanceof Uint8Array) || keyBuf.length !== 32) {
    throw new TypeError('toKeyedPrivateChannel requires a 32-byte hmacKey')
  }
  const hex = createHmac('sha256', keyBuf).update(`qq:private:${cleanPeer}`, 'utf8').digest('hex').slice(0, 16)
  return `qq:private:h${hex}`
}

/**
 * 规则 3 模型可见字段统一脱敏：
 * 抹除 factId / refId / channel / speaker 中的 qq:(group|private):<数字>、rt:qq:(group|private):<数字> 及 6 位以上裸号码。
 */
export function sanitizeVisibleFactFields(fields = {}) {
  const f = isObj(fields) ? fields : {}
  const role = isStr(f.role) && f.role.trim() ? f.role.trim() : 'user'
  const rawFactId = f.factId ?? f.fact_id ?? ''
  const rawRefId = f.refId ?? f.ref_id ?? rawFactId
  const rawChannel = f.channel ?? 'self'
  const rawSpeaker = f.speaker ?? ''
  return {
    factId: sanitizeVisibleId(rawFactId),
    refId: sanitizeVisibleId(rawRefId),
    channel: sanitizeVisibleChannel(rawChannel),
    speaker: sanitizeVisibleSpeaker(rawSpeaker, role),
  }
}

const STOP_CHARS = new Set(Array.from('的了是在也就都和吗呢吧啊呀嘛啦着过把被让给向从到与及'))
const JOINER_CHARS = new Set(Array.from('的了和与及'))
const HUB_WORDS = new Set(['说的', '聊的', '讲的', '提的', '问的', '写的', '看的', '时候', '事情', '那件', '这件', '那个', '这个', '一下', '过来'])
const QUESTION_WORDS = [
  '是什么时候', '什么时候', '为什么', '叫什么', '是什么', '怎么样', '有没有', '是不是', '多少钱', '哪一天', '多少次', '几次',
  '什么', '哪个', '哪些', '哪里', '哪儿', '哪天', '哪家', '哪首', '几点', '几个', '多少', '多大', '多久',
  '怎么', '是谁', '来着', '还记得', '记得吗', '上次', '之前', '那次',
].sort((a, b) => b.length - a.length)

function guardNotRealHomeInTest(dbPath) {
  if (process.env.FISH_LEDGER_TEST !== '1' || !isStr(dbPath) || dbPath === ':memory:') return
  const realHome = homedir()
  for (const dir of ['.dsh', '.dsh-fish', '.dsh-fish-ledger', '.dsh-fish-dream']) {
    const forbidden = path.join(realHome, dir)
    if (isUnder(dbPath, forbidden) && !dbPath.toLowerCase().includes('temp') && !dbPath.toLowerCase().includes('tmp')) {
      throw new Error(`测试模式下禁止读写宿主机真实目录：${scrubLocalPaths(dbPath)}`)
    }
  }
}

export function isCjkCode(code) {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  )
}

const isAsciiAlnum = (c) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)

export function normalizeSpeaker(rawSpeaker, role = 'user') {
  const s = String(rawSpeaker ?? '').trim()
  const low = s.toLowerCase()
  if (low === 'self' || low === 'fish' || low === 'assistant' || s === '她') return 'fish'
  if (low === 'owner' || low === 'cat' || LEGACY_OWNER_ROLES.includes(s)) return OWNER_ROLE
  if (!s) return role === 'assistant' ? 'fish' : 'unknown'
  return s
}

function stripEnvelopeNoiseForDedup(body) {
  let s = String(body ?? '')
  if (!s) return ''
  s = s.replace(/<\/?msg\b[^>]*>/gi, ' ')
  s = s.replace(/^\s*\[[^\]]*\bmid=["']?[A-Za-z0-9_-]+["']?[^\]]*\]\s*/i, '')
  s = s.replace(/这条编号\s*[0-9]{1,32}\s*[：:]\s*/g, '')
  return s.replace(/\s+/g, ' ').trim()
}

const FAST_NO_MARKER_RE = /[\[<@…]|\bmid=|这条编号|引用了|\.{2,}/

/**
 * 去掉末尾的省略号：「……」和两个以上连着的点，后面的空白一起去；没有省略号就原样还回去。
 * 从后往前数，不用正则：以前那条正则遇到一长串点后面还有别的字（文档目录）会一直回溯，把整个进程卡住。
 */
export function dropTrailingDots(text) {
  const end = text.trimEnd().length
  let at = end
  for (;;) {
    if (text[at - 1] === '…') { at--; continue }
    let run = at
    while (text[run - 1] === '.') run--
    if (at - run < 2) break
    at = run
  }
  return at === end ? text : text.slice(0, at)
}

/**
 * 剥除媒体占位、CQ 码、引用标记、@提及 与内联 heard/信封标记，用于 R3/R4 跨源镜像与撤回匹配。
 */
export function stripMediaAndRoutingMarkers(text) {
  const raw = String(text ?? '')
  if (!raw) return ''
  if (!FAST_NO_MARKER_RE.test(raw)) {
    return raw.replace(/\s+/g, ' ').trim()
  }
  let s = stripEnvelopeNoiseForDedup(raw)
  if (!s) return ''
  s = s.replace(/\[CQ:[^\]\n]*\]/gi, ' ')
  s = s.replace(/\[@(?:[^\]]*)\]/g, ' ')
  s = s.replace(/\[(?:图片|表情|表情包|动画表情|语音|视频|文件|卡片|分享|联系人|位置|戳一戳|引用|引用里的图片|回复|转发|窗口抖动)(?:[:：\s][^\]\n]*)?\]/g, ' ')
  s = s.replace(/引用了(?: [^\n]{1,80}? 的话|一句)：/g, ' ')
  s = s.replace(/(?:^|(?<=[\s,，。！？；：、]))@(?:全体成员|[^\s,，。！？；：@]{1,40})/g, ' ')
  s = dropTrailingDots(s)
  return s.replace(/\s+/g, ' ').trim()
}

function normalizeBodyCore(body) {
  let clean = stripEnvelopeNoiseForDedup(body).toLowerCase()
  if (!clean) return ''
  clean = dropTrailingDots(clean)
  const stripped = clean.replace(/[\s\p{P}\p{S}]+/gu, '')
  return stripped || clean.replace(/\s+/g, '')
}

function normalizeStrippedCore(body) {
  const clean = stripMediaAndRoutingMarkers(body).toLowerCase()
  if (!clean) return ''
  const stripped = clean.replace(/[\s\p{P}\p{S}]+/gu, '')
  return stripped || clean.replace(/\s+/g, '')
}

function isHeardCoreSubstringMatch(coreA, kindA, coreB, kindB) {
  if (!coreA || !coreB) return false
  if (coreA === coreB) return true
  const aIsHeard = String(kindA ?? '') === 'heard'
  const bIsHeard = String(kindB ?? '') === 'heard'
  if (!aIsHeard && !bIsHeard) return false
  if (aIsHeard && coreA.length <= coreB.length) {
    const minLen = [...coreA].some((ch) => isCjkCode(ch.charCodeAt(0))) ? 6 : 8
    if (coreA.length >= minLen && coreB.includes(coreA)) return true
  }
  if (bIsHeard && coreB.length <= coreA.length) {
    const minLen = [...coreB].some((ch) => isCjkCode(ch.charCodeAt(0))) ? 6 : 8
    if (coreB.length >= minLen && coreA.includes(coreB)) return true
  }
  return false
}

/**
 * 归一化说话人（owner/fish 等）与去空白/去标点正文的哈希签名，用于跨通道（rt: vs ev_ heard vs corpus:）单行去重与撤回联动。
 */
export function computeUtteranceNormHash(rawSpeaker, body, role = 'user') {
  const spk = normalizeSpeaker(rawSpeaker, role)
  const core = normalizeBodyCore(body)
  if (!core) return ''
  return createHash('sha256').update(`${spk}\u0000${core}`, 'utf8').digest('hex').slice(0, 24)
}

/**
 * 剥除媒体/CQ/@/引用路由标记后计算的哈希签名（支持 1–5 字短文本的 R3/R4 跨源匹配）。
 */
export function computeUtteranceStrippedHash(rawSpeaker, body, role = 'user') {
  const spk = normalizeSpeaker(rawSpeaker, role)
  const core = normalizeStrippedCore(body)
  if (!core) return ''
  return createHash('sha256').update(`${spk}\u0000${core}`, 'utf8').digest('hex').slice(0, 24)
}

/**
 * 从入库文本与显式字段中提取关联消息号（含 OneBot mid="40001"、这条编号 40001：等），
 * 确保单条或防抖合并行在任一子消息撤回时均能被单调墓碑精准命中。
 */
export function extractEmbeddedMsgIds(body, extraIds = []) {
  const out = new Set()
  if (Array.isArray(extraIds)) {
    for (const x of extraIds) {
      if (x !== undefined && x !== null && String(x).trim() !== '' && String(x).trim() !== '?') {
        out.add(String(x).trim())
      }
    }
  }
  const text = String(body ?? '')
  if (text) {
    for (const m of text.matchAll(/\bmid=["']?([A-Za-z0-9_-]{1,64})["']?/g)) {
      if (m[1]) out.add(m[1])
    }
    for (const m of text.matchAll(/这条编号\s*([0-9]{1,32})\s*[：:]/g)) {
      if (m[1]) out.add(m[1])
    }
  }
  return [...out]
}

function getRowMids(row) {
  if (!row) return []
  const meta = parseMetaSafe(row.meta_json)
  if (Array.isArray(meta._mids) && meta._mids.length > 0) {
    return [...new Set(meta._mids.map((x) => String(x ?? '').trim()).filter((x) => x && x !== '?'))]
  }
  return extractEmbeddedMsgIds(row.body)
}

function hasDistinctExplicitMids(midsA, midsB) {
  if (!Array.isArray(midsA) || midsA.length === 0 || !Array.isArray(midsB) || midsB.length === 0) return false
  return !midsA.some((m) => midsB.includes(m))
}

/**
 * 将一段中英文文本编码为空格分隔的 FTS5 unicode61 词元串：
 * - 汉字单字：uXXXX（16进制码位）
 * - 连续汉字相邻双字：bXXXX_YYYY
 * - 英文/数字连续词：w_<小写词>
 */
export function encodeFtsGrams(text) {
  const s = String(text ?? '').toLowerCase()
  if (!s) return ''
  const out = []
  let i = 0
  while (i < s.length) {
    const c = s.charCodeAt(i)
    if (isCjkCode(c)) {
      let j = i
      while (j < s.length && isCjkCode(s.charCodeAt(j))) j++
      for (let k = i; k < j; k++) {
        const h1 = s.charCodeAt(k).toString(16)
        out.push(`u${h1}`)
        if (k + 1 < j) {
          const h2 = s.charCodeAt(k + 1).toString(16)
          out.push(`b${h1}_${h2}`)
        }
      }
      i = j
      continue
    }
    if (isAsciiAlnum(c)) {
      let j = i
      while (j < s.length && (isAsciiAlnum(s.charCodeAt(j)) || s.charCodeAt(j) === 0x5f || s.charCodeAt(j) === 0x2d)) j++
      const word = s.slice(i, j).replace(/^[-_]+|[-_]+$/g, '')
      if (word) {
        out.push(`w_${word.replace(/[-_]/g, '')}`)
        for (const part of word.split(/[-_]+/)) {
          if (part && part !== word) out.push(`w_${part}`)
        }
      }
      i = j
      continue
    }
    i++
  }
  return out.join(' ')
}

function stripQuestionNoise(raw) {
  let s = String(raw ?? '').trim().toLowerCase()
  if (!s) return ''
  if ([...s].length >= 5) {
    for (const qw of QUESTION_WORDS) {
      s = s.split(qw).join(' ')
    }
    for (const hw of HUB_WORDS) {
      s = s.split(hw).join(' ')
    }
  }
  return s.replace(/\s+/g, ' ').trim()
}

function splitCjkOnJoiners(run) {
  if (run.length <= 3) return [run]
  const parts = []
  let cur = ''
  for (const ch of run) {
    if (JOINER_CHARS.has(ch)) {
      if (cur) { parts.push(cur); cur = '' }
    } else {
      cur += ch
    }
  }
  if (cur) parts.push(cur)
  return parts.length > 0 ? parts : [run]
}

export function parseFactQuery(rawQuery) {
  const raw = String(rawQuery ?? '').trim()
  if (!raw) return { empty: true, ftsQuery: '', positiveRuns: [], negativeTerms: [] }

  const rawTokens = raw.split(/\s+/).filter(Boolean)
  const negativeTerms = []
  const posSegments = []
  for (const tok of rawTokens) {
    if (tok.startsWith('-') && tok.length > 1) {
      negativeTerms.push(tok.slice(1).toLowerCase())
    } else {
      posSegments.push(tok)
    }
  }

  const cleaned = stripQuestionNoise(posSegments.join(' '))
  const positiveRuns = []
  const lone = [] // 「小林的狗」里的狗：关键词查询不看，整句提问要找的常常就是它
  const termGroups = []

  const segs = cleaned ? cleaned.split(/\s+/).filter(Boolean) : []
  for (const seg of segs) {
    let i = 0
    while (i < seg.length) {
      const c = seg.charCodeAt(i)
      if (isCjkCode(c)) {
        let j = i
        while (j < seg.length && isCjkCode(seg.charCodeAt(j))) j++
        const rawRun = seg.slice(i, j)
        for (const run of splitCjkOnJoiners(rawRun)) {
          const contentChars = [...run].filter((ch) => !STOP_CHARS.has(ch))
          if (run.length >= 2) {
            let core = run
            while (core.length > 1 && STOP_CHARS.has(core[0])) core = core.slice(1)
            while (core.length > 1 && STOP_CHARS.has(core[core.length - 1])) core = core.slice(0, -1)
            if (HUB_WORDS.has(core)) continue
            if (core.length >= 2) positiveRuns.push(core)
            const bigrams = []
            for (let k = 0; k + 1 < core.length; k++) {
              const h1 = core.charCodeAt(k).toString(16)
              const h2 = core.charCodeAt(k + 1).toString(16)
              bigrams.push(`b${h1}_${h2}`)
            }
            if (bigrams.length > 0) {
              termGroups.push(bigrams.length === 1 ? bigrams[0] : `(${bigrams.join(' OR ')})`)
            } else if (core.length === 1 && !STOP_CHARS.has(core)) {
              termGroups.push(`u${core.charCodeAt(0).toString(16)}`)
              positiveRuns.push(core)
            }
          } else if (contentChars.length === 1 && rawRun.length <= 2) {
            const ch = contentChars[0]
            positiveRuns.push(ch)
            termGroups.push(`u${ch.charCodeAt(0).toString(16)}`)
          } else if (contentChars.length === 1) {
            lone.push(contentChars[0])
          }
        }
        i = j
        continue
      }
      if (isAsciiAlnum(c)) {
        let j = i
        while (j < seg.length && (isAsciiAlnum(seg.charCodeAt(j)) || seg.charCodeAt(j) === 0x5f || seg.charCodeAt(j) === 0x2d)) j++
        const w = seg.slice(i, j).replace(/^[-_]+|[-_]+$/g, '')
        if (w) {
          positiveRuns.push(w)
          termGroups.push(`w_${w.replace(/[-_]/g, '')}`)
        }
        i = j
        continue
      }
      i++
    }
  }

  if (termGroups.length === 0 && posSegments.length > 0) {
    const fallback = posSegments.join('').toLowerCase()
    for (const ch of fallback) {
      const code = ch.charCodeAt(0)
      if (isCjkCode(code)) {
        termGroups.push(`u${code.toString(16)}`)
        positiveRuns.push(ch)
      } else if (isAsciiAlnum(code)) {
        termGroups.push(`w_${ch}`)
        positiveRuns.push(ch)
      }
    }
  }

  if (termGroups.length === 0) {
    return { empty: true, ftsQuery: '', positiveRuns: [], negativeTerms }
  }

  let ftsQuery = termGroups.length === 1 ? termGroups[0] : `(${termGroups.join(' OR ')})`

  const negTokens = []
  for (const neg of negativeTerms) {
    const g = encodeFtsGrams(neg).split(' ').filter((t) => t.startsWith('b') || t.startsWith('w_'))
    if (g.length === 1) negTokens.push(g[0])
    else if (g.length === 0 && neg.length === 1 && isCjkCode(neg.charCodeAt(0))) {
      negTokens.push(`u${neg.charCodeAt(0).toString(16)}`)
    }
  }
  const notFts = negTokens.map((nt) => ` NOT ${nt}`).join('')
  ftsQuery += notFts

  return { empty: false, ftsQuery, notFts, positiveRuns, lone, negativeTerms, asked: posSegments.join(' ') }
}

export function normalizeReadersList(readers) {
  if (!Array.isArray(readers) || readers.length === 0) return ['fish']
  const set = new Set()
  for (const r of readers) {
    if (!isStr(r) || !r.trim()) continue
    const t = r.trim()
    if (LEGACY_OWNER_ROLES.includes(t)) set.add(OWNER_ROLE)
    else set.add(t)
  }
  return set.size > 0 ? [...set].sort() : ['fish']
}

/**
 * R2 跨源读者合并：
 * - 非主人私聊（channel 以 qq:private:h 开头）绝不扩宽，严格取交集；
 * - 其余场景若一侧为无房间信息的 heard 镜像（kind === 'heard' 或 readers === ['fish']），另一侧为带群/主人读者表的权威 utterance，保留权威读者表。
 */
export function mergeFactReaders(readersA, readersB, { kindA = '', kindB = '', channel = '' } = {}) {
  const normA = normalizeReadersList(readersA)
  const normB = normalizeReadersList(readersB)
  const ch = String(channel ?? '').trim()
  if (ch.startsWith('qq:private:h')) {
    const setB = new Set(normB)
    const inter = normA.filter((r) => setB.has(r))
    return normalizeReadersList(inter.length > 0 ? inter : ['fish'])
  }
  const isUnroomedHeard = (norm, kind) => String(kind) === 'heard' || (norm.length === 1 && norm[0] === 'fish')
  const isAuthReaders = (norm, kind) =>
    String(kind) !== 'heard' && (norm.some((r) => r.startsWith('qq:group:')) || norm.includes(OWNER_ROLE) || norm.includes('public') || norm.includes('*'))

  if (isUnroomedHeard(normA, kindA) && isAuthReaders(normB, kindB)) {
    return normB
  }
  if (isUnroomedHeard(normB, kindB) && isAuthReaders(normA, kindA)) {
    return normA
  }
  const setB = new Set(normB)
  const inter = normA.filter((r) => setB.has(r))
  return normalizeReadersList(inter.length > 0 ? inter : ['fish'])
}

function normalizeLiveTombSet(liveTomb) {
  if (!isObj(liveTomb)) return { ids: null, markers: [] }
  let ids = null
  if (liveTomb.ids instanceof Set) {
    ids = liveTomb.ids.size > 0 ? liveTomb.ids : null
  } else if (Array.isArray(liveTomb.ids) && liveTomb.ids.length > 0) {
    ids = new Set(liveTomb.ids.map((x) => String(x ?? '').trim()).filter(Boolean))
  }
  const markers = Array.isArray(liveTomb.markers) ? liveTomb.markers.filter((m) => isStr(m) && m.length > 0) : []
  return { ids, markers }
}

function resolveSingleChatTargets(audience) {
  const targets = new Set()
  if (!isObj(audience) || audience.mode !== 'single') return targets
  if (isStr(audience.chat) && audience.chat.trim() !== '') {
    const raw = audience.chat.trim()
    targets.add(raw)
    if (Buffer.isBuffer(audience.hmacKey)) {
      if (raw.startsWith('telegram:-') || raw.startsWith('telegram:private:')) {
        const { principal } = readersOfChat(audience.hmacKey, { channel: 'telegram', chat: raw.slice('telegram:'.length) })
        if (principal) targets.add(principal)
      }
      const m = /^qq:((?:group|private):.+)$/.exec(raw)
      if (m) {
        const rc = readersOfChat(audience.hmacKey, { channel: 'qq', chat: m[1] })
        if (rc?.principal) targets.add(rc.principal)
      }
    }
  }
  if (Array.isArray(audience.chatAliases)) {
    for (const a of audience.chatAliases) {
      if (isStr(a) && a.trim() !== '') targets.add(a.trim())
    }
  }
  return targets
}

/**
 * 受众可见性硬判定（Fail-Closed）：
 * - audience = { mode: 'owner' }：主人私密轮 / 自醒轮 / desk，仅可见 readers 含 owner / public / * 的未墓碑化记录（物理排除 ['fish'] 非主人私聊）
 * - audience = { mode: 'single', chat: 'qq:group:20000001', chatAliases?: [...] }：仅可见 readers 含该群（或对应 HMAC 假名）的记录
 * - audience = { mode: 'owner-only' }：只有主人和她看得到的（主人的私聊、桌面）；哪个群也看得到的、公开的都不算
 * - 其余任何形状（'closed'、null、mixed、uncertain）：一律不可见（返回 false）
 */
export function isFactAllowedForAudience(readers, tombstoned, audience, liveTomb = null, factId = '', refId = '', body = '', metaJson = '') {
  if (Number(tombstoned) !== 0) return false
  const lt = normalizeLiveTombSet(liveTomb)
  if (lt.ids !== null) {
    if (factId && (lt.ids.has(factId) || lt.ids.has(sanitizeVisibleId(factId)))) return false
    if (refId && (lt.ids.has(refId) || lt.ids.has(sanitizeVisibleId(refId)))) return false
    if (metaJson && (metaJson.includes('_mids') || metaJson.includes('_refs'))) {
      try {
        const mj = JSON.parse(metaJson)
        if (Array.isArray(mj?._mids) && mj._mids.some((id) => lt.ids.has(String(id)))) return false
        if (Array.isArray(mj?._refs) && mj._refs.some((id) => lt.ids.has(String(id)))) return false
      } catch { /* ignore */ }
    }
    if (!factId.startsWith('rt_tg_') && body && (body.includes('mid=') || body.includes('这条编号'))) {
      for (const mid of extractEmbeddedMsgIds(body)) {
        if (lt.ids.has(mid)) return false
      }
    }
  }
  if (lt.markers.length > 0 && body) {
    for (const m of lt.markers) {
      if (m && body.includes(m)) return false
    }
  }
  if (!isObj(audience)) return false
  const list = Array.isArray(readers) ? readers : (() => {
    try { return JSON.parse(String(readers || '[]')) } catch { return [] }
  })()
  if (!Array.isArray(list) || list.length === 0) return false
  const norm = normalizeReadersList(list)
  if (audience.mode === 'owner') {
    return norm.includes(OWNER_ROLE) || norm.includes('public') || norm.includes('*')
  }
  if (audience.mode === 'owner-only') {
    return norm.includes(OWNER_ROLE) && norm.every((r) => r === OWNER_ROLE || r === 'fish')
  }
  if (audience.mode === 'single') {
    const targets = resolveSingleChatTargets(audience)
    if (targets.size === 0) return false
    return norm.some((r) => targets.has(r)) || norm.includes('public') || norm.includes('*')
  }
  return false
}

// ---------------------------------------------------------------- 时区偏移：存在库里，写的人和读的人都从库里拿（0.2.6）
// day_key 是写库时算好存下的，所以一个库从头到尾只能用一个偏移。建库时定下来，写进 meta 表：
// 新库用建库那台机器的时区；这个键出现以前建的库都是按 UTC+9 写的，补记 540。
// 桥写库时不传时区，工具读库时也不传，两边落在同一个数上。
const TZ_META_KEY = 'tz_offset_min'
const validTz = (v) => Number.isInteger(v) && v >= -720 && v <= 840

/** 这台机器现在的 UTC 偏移，分钟，往东是正数。 */
export function localTzOffsetMin() {
  const v = 0 - new Date().getTimezoneOffset()
  return validTz(v) ? v : DEFAULT_TZ_OFFSET_MIN
}

/** 这个库按哪个偏移算日子。库里没记的（0.2.6 以前建的）是 540。读库出错照样往外抛（忙的时候要重试，不能当成 540）。 */
export function factTzOffsetMin(db) {
  const row = hasTable(db, 'meta') ? db.prepare('SELECT v FROM meta WHERE k = ?').get(TZ_META_KEY) : undefined
  const v = row === undefined ? NaN : Number(row.v)
  return validTz(v) ? v : DEFAULT_TZ_OFFSET_MIN
}

/** 偏移写成给人看的样子：UTC+9、UTC-3:30、UTC。 */
export function tzLabel(offsetMin) {
  const v = validTz(offsetMin) ? offsetMin : DEFAULT_TZ_OFFSET_MIN
  if (v === 0) return 'UTC'
  const a = Math.abs(v)
  return `UTC${v > 0 ? '+' : '-'}${Math.floor(a / 60)}${a % 60 === 0 ? '' : ':' + String(a % 60).padStart(2, '0')}`
}

const tzOf = (db, opts) => (typeof opts?.tzOffsetMin === 'number' ? opts.tzOffsetMin : factTzOffsetMin(db))

/**
 * 日界：凌晨 03:00 切日，时区由调用方给（库里的见 factTzOffsetMin）。
 */
export function dayKeyOf(tsMs, tzOffsetMin = DEFAULT_TZ_OFFSET_MIN, rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR) {
  const effOffsetMin = Number(tzOffsetMin) - Number(rolloverHour) * 60
  const shifted = new Date(Number(tsMs) + effOffsetMin * 60_000)
  const y = shifted.getUTCFullYear()
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function dayBoundMs(value, endOfDay = false, tzOffsetMin = DEFAULT_TZ_OFFSET_MIN, rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const s = String(value ?? '').trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const effOffsetMin = Number(tzOffsetMin) - Number(rolloverHour) * 60
    const base = Date.parse(`${s}T00:00:00.000Z`) - effOffsetMin * 60_000
    return Number.isFinite(base) ? (endOfDay ? base + 86_400_000 - 1 : base) : null
  }
  const parsed = Date.parse(s)
  return Number.isFinite(parsed) ? parsed : null
}

const BASE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS facts (
  fact_id      TEXT PRIMARY KEY,
  seq          INTEGER NOT NULL,
  ref_id       TEXT NOT NULL,
  ts           INTEGER NOT NULL,
  day_key      TEXT NOT NULL,
  channel      TEXT NOT NULL,
  speaker      TEXT NOT NULL,
  role         TEXT NOT NULL,
  kind         TEXT NOT NULL,
  topic        TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL,
  norm_hash    TEXT NOT NULL DEFAULT '',
  stripped_hash TEXT NOT NULL DEFAULT '',
  readers_json TEXT NOT NULL,
  tombstoned   INTEGER NOT NULL DEFAULT 0,
  unfolded     INTEGER NOT NULL DEFAULT 0,
  meta_json    TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_facts_day_ts ON facts(day_key, ts, seq);
CREATE INDEX IF NOT EXISTS idx_facts_ref ON facts(ref_id);
CREATE INDEX IF NOT EXISTS idx_facts_channel_ts ON facts(channel, ts);
CREATE INDEX IF NOT EXISTS idx_facts_speaker_ts ON facts(speaker, ts);
CREATE INDEX IF NOT EXISTS idx_facts_kind_ts ON facts(kind, ts);
CREATE INDEX IF NOT EXISTS idx_facts_topic_ts ON facts(topic, ts);

CREATE TABLE IF NOT EXISTS fact_refs (
  ref_id  TEXT NOT NULL,
  fact_id TEXT NOT NULL,
  PRIMARY KEY (ref_id, fact_id)
);
CREATE INDEX IF NOT EXISTS idx_fact_refs_fact ON fact_refs(fact_id);

CREATE TABLE IF NOT EXISTS tombstones_applied (
  tomb_id TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS notes (
  note_id       TEXT PRIMARY KEY,
  status        TEXT NOT NULL,
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  due_day       TEXT NOT NULL DEFAULT '',
  superseded_by TEXT NOT NULL DEFAULT '',
  updated_ts    INTEGER NOT NULL DEFAULT 0,
  dormant       INTEGER NOT NULL DEFAULT 0,
  readers_json  TEXT NOT NULL DEFAULT '["fish","owner"]'
);

CREATE TABLE IF NOT EXISTS beliefs (
  belief_id     TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  topic         TEXT NOT NULL DEFAULT '',
  verdict       TEXT NOT NULL DEFAULT '',
  confidence    TEXT NOT NULL DEFAULT '',
  superseded_by TEXT NOT NULL DEFAULT '',
  ts            INTEGER NOT NULL DEFAULT 0,
  day_key       TEXT NOT NULL DEFAULT '',
  body          TEXT NOT NULL,
  readers_json  TEXT NOT NULL DEFAULT '["fish","owner"]',
  tombstoned    INTEGER NOT NULL DEFAULT 0,
  refs_json     TEXT NOT NULL DEFAULT '[]'
);
`

const FTS_V4_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(
  grams,
  topic,
  tokenize = 'unicode61'
);
`

function hasColumn(db, tableName, colName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all()
  return cols.some((c) => String(c.name).toLowerCase() === colName.toLowerCase())
}

function ftsUsesRowid(db) {
  if (typeof db.__ftsUsesRowid === 'boolean') return db.__ftsUsesRowid
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'facts_fts'").get()
  const sql = String(row?.sql ?? '')
  const usesRowid = !/\bfact_id\b/i.test(sql)
  Object.defineProperty(db, '__ftsUsesRowid', {
    value: usesRowid,
    enumerable: false,
    configurable: true,
  })
  return usesRowid
}

/** 建表，顺手把时区定下来。没记过时区的库才拿一次写锁：「是不是新库」和「记下时区」要在同一个事务里，两个进程同时建库才不会记错。 */
function ensureTables(db, newDbTz) {
  if (hasTable(db, 'meta') && db.prepare('SELECT 1 AS hit FROM meta WHERE k = ?').get(TZ_META_KEY)) {
    db.exec(BASE_TABLES_SQL)
    return
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const old = hasTable(db, 'meta') || hasTable(db, 'facts')
    db.exec(BASE_TABLES_SQL)
    db.prepare('INSERT OR IGNORE INTO meta(k, v) VALUES (?, ?)').run(TZ_META_KEY, String(old ? DEFAULT_TZ_OFFSET_MIN : newDbTz))
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* */ }
    throw err
  }
}

function ensureSchemaAndMigrate(db, newDbTz) {
  ensureTables(db, newDbTz)
  if (!hasColumn(db, 'facts', 'norm_hash')) {
    db.exec("ALTER TABLE facts ADD COLUMN norm_hash TEXT NOT NULL DEFAULT '';")
  }
  if (!hasColumn(db, 'facts', 'stripped_hash')) {
    db.exec("ALTER TABLE facts ADD COLUMN stripped_hash TEXT NOT NULL DEFAULT '';")
  }
  db.exec('DROP INDEX IF EXISTS idx_facts_norm_ts;')
  db.exec('CREATE INDEX IF NOT EXISTS idx_facts_norm_ts_v4 ON facts(norm_hash, ts, speaker);')
  db.exec('CREATE INDEX IF NOT EXISTS idx_facts_stripped_ts_v5 ON facts(stripped_hash, ts, speaker);')
  db.exec('CREATE INDEX IF NOT EXISTS idx_facts_speaker_kind_ts ON facts(speaker, kind, ts);')
  if (!hasColumn(db, 'beliefs', 'refs_json')) {
    db.exec("ALTER TABLE beliefs ADD COLUMN refs_json TEXT NOT NULL DEFAULT '[]';")
  }

  const verRow = db.prepare("SELECT v FROM meta WHERE k = 'schema_version'").get()
  const prevVer = Number(verRow?.v ?? 0)
  const ftsRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'facts_fts'").get()
  const ftsSql = String(ftsRow?.sql ?? '')
  const needsFtsRebuild = prevVer < FACT_SCHEMA_VERSION || !ftsSql || /\bfact_id\b/i.test(ftsSql)

  if (!needsFtsRebuild) return

  // 1) 分块回填 norm_hash / stripped_hash（每批 1000 行独立事务，防止大库长时间锁死）
  const selMissingHashes = db.prepare(
    "SELECT rowid, speaker, role, body, norm_hash, stripped_hash FROM facts WHERE (norm_hash = '' OR stripped_hash = '') AND rowid > ? ORDER BY rowid ASC LIMIT ?",
  )
  const updHashes = db.prepare('UPDATE facts SET norm_hash = ?, stripped_hash = ? WHERE rowid = ?')
  let hashCursor = 0
  for (;;) {
    const batch = selMissingHashes.all(hashCursor, MIGRATION_CHUNK_SIZE)
    if (batch.length === 0) break
    hashCursor = Number(batch[batch.length - 1].rowid)
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const r of batch) {
        const nh = r.norm_hash || computeUtteranceNormHash(r.speaker, r.body, r.role)
        const sh = r.stripped_hash || computeUtteranceStrippedHash(r.speaker, r.body, r.role)
        updHashes.run(nh, sh, r.rowid)
      }
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* */ }
      throw err
    }
  }

  // 2) 分块重建 FTS5（每批 1000 行独立事务）
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('DROP TABLE IF EXISTS facts_fts;')
    db.exec(FTS_V4_SQL)
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* */ }
    throw err
  }

  const selFtsChunk = db.prepare('SELECT rowid, topic, body FROM facts WHERE tombstoned = 0 AND rowid > ? ORDER BY rowid ASC LIMIT ?')
  const insFts = db.prepare('INSERT INTO facts_fts(rowid, grams, topic) VALUES (?, ?, ?)')
  let ftsCursor = 0
  for (;;) {
    const batch = selFtsChunk.all(ftsCursor, MIGRATION_CHUNK_SIZE)
    if (batch.length === 0) break
    ftsCursor = Number(batch[batch.length - 1].rowid)
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const r of batch) {
        const topic = String(r.topic ?? '')
        const grams = encodeFtsGrams(`${topic ? topic + ' ' : ''}${r.body}`)
        if (grams || topic) insFts.run(r.rowid, grams, topic)
      }
      db.exec('COMMIT')
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* */ }
      throw err
    }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)').run('schema_version', String(FACT_SCHEMA_VERSION))
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* */ }
    throw err
  }
  Object.defineProperty(db, '__ftsUsesRowid', {
    value: true,
    enumerable: false,
    configurable: true,
  })
}

/**
 * 打开或创建 SQLite FTS5 事实库（同步路径默认 busy_timeout = 1000ms + 最多 2 次短退避重试，绝不长时间卡住宿主线程）。
 * opts.tzOffsetMin 只在新建库时有用：记成这个库的时区，不给就用本机的。
 */
export function openFactStore(dbPath = ':memory:', opts = {}) {
  guardNotRealHomeInTest(dbPath)
  const readOnly = opts?.readOnly === true
  const busyTimeoutMs = Number.isFinite(Number(opts?.busyTimeoutMs))
    ? Math.max(50, Math.trunc(Number(opts.busyTimeoutMs)))
    : SYNC_BUSY_TIMEOUT_MS
  const maxRetries = Number.isFinite(Number(opts?.maxRetries))
    ? Math.max(0, Math.trunc(Number(opts.maxRetries)))
    : SYNC_MAX_RETRIES

  if (!readOnly && dbPath !== ':memory:') {
    nodeFs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true })
  }
  return withSqliteBusyRetry(() => {
    const db = new DatabaseSync(dbPath, { readOnly })
    try {
      db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs};`)
      if (!readOnly) {
        if (dbPath !== ':memory:') {
          db.exec('PRAGMA journal_mode = WAL;')
        }
        db.exec('PRAGMA synchronous = NORMAL;')
        ensureSchemaAndMigrate(db, validTz(opts?.tzOffsetMin) ? opts.tzOffsetMin : localTzOffsetMin())
      } else {
        db.exec('PRAGMA query_only = ON;')
      }
      Object.defineProperty(db, '__factDbPath', {
        value: dbPath === ':memory:' ? null : path.resolve(dbPath),
        enumerable: false,
        configurable: true,
      })
      return db
    } catch (err) {
      try { db.close() } catch { /* */ }
      throw err
    }
  }, maxRetries)
}

function parseMetaSafe(metaJson) {
  if (!isStr(metaJson) || !metaJson) return {}
  try {
    const parsed = JSON.parse(metaJson)
    return isObj(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function isCrossSourceMirrorPair(speaker, a, b) {
  const kA = String(a.kind ?? '')
  const kB = String(b.kind ?? '')
  if (kA === 'heard' || kB === 'heard') return true
  // 没有共同消息号时，她在不同场合说的同一句话各自保留出处和读者。
  if (speaker === 'fish' && kA === 'utterance' && kB === 'utterance' && a.channel !== b.channel) return false
  const tagOf = (fid, kind) => {
    const f = String(fid ?? '')
    if (f.startsWith('ev_') || kind === 'heard') return 'ev'
    if (f.startsWith('corpus_')) return 'corpus'
    if (f.startsWith('rt')) return 'rt'
    return kind || 'other'
  }
  return tagOf(a.fact_id, kA) !== tagOf(b.fact_id, kB)
}

// 撤回可以沿投递关系影响原段。按消息号定位、合并时只认气泡本身。
// 子查询里的 f 独立于外层查询，让 aroundRef 走 ref_id 索引。
const CANONICAL_REF_FROM = `
  FROM fact_refs r JOIN facts f ON f.fact_id = r.fact_id
  WHERE r.ref_id = ? AND NOT EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(f.meta_json) THEN f.meta_json END, '$._deliveryMids')
    WHERE value = r.ref_id
  )
`

function ingestFactsCore(db, records, opts = {}) {
  if (!Array.isArray(records) || records.length === 0) return { inserted: 0, preTombstoned: 0 }
  const tzOffsetMin = tzOf(db, opts)
  const rolloverHour = typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR

  const selectOld = db.prepare('SELECT rowid, fact_id, seq, ref_id, ts, day_key, channel, speaker, role, kind, topic, body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json FROM facts WHERE fact_id = ?')
  const selectCanonicalViaRef = db.prepare(`
    SELECT f.rowid, f.fact_id, f.ts, f.channel, f.kind, f.topic, f.body, f.norm_hash, f.stripped_hash, f.readers_json, f.tombstoned, f.unfolded, f.meta_json
    ${CANONICAL_REF_FROM}
    LIMIT 1
  `)
  const selectByHashInWindow = db.prepare(`
    SELECT rowid, fact_id, ts, channel, kind, topic, body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json
    FROM facts
    WHERE speaker = ? AND ts BETWEEN ? AND ? AND (norm_hash = ? OR stripped_hash = ?)
    ORDER BY ts ASC, rowid ASC
  `)
  const selectHeardInWindow = db.prepare(`
    SELECT rowid, fact_id, ts, channel, kind, topic, body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json
    FROM facts
    WHERE speaker = ? AND kind = 'heard' AND ts BETWEEN ? AND ?
    ORDER BY ts ASC, rowid ASC
  `)
  const selectCandidatesInWindow = db.prepare(`
    SELECT rowid, fact_id, ts, channel, kind, topic, body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json
    FROM facts
    WHERE speaker = ? AND ts BETWEEN ? AND ?
    ORDER BY ts ASC, rowid ASC
  `)
  const selectTombTwinForHeard = db.prepare(`
    SELECT rowid, fact_id, kind, stripped_hash, norm_hash, body, meta_json
    FROM facts
    WHERE speaker = ? AND tombstoned = 1 AND ts BETWEEN ? AND ?
      AND (norm_hash = ? OR stripped_hash = ?)
    LIMIT 1
  `)
  const selectLiveDistinctUtterances = db.prepare(`
    SELECT rowid, fact_id, kind, stripped_hash, norm_hash, body, meta_json
    FROM facts
    WHERE speaker = ? AND tombstoned = 0 AND kind != 'heard' AND ts BETWEEN ? AND ?
      AND (norm_hash = ? OR stripped_hash = ?)
  `)
  const checkTombApplied = db.prepare('SELECT 1 AS hit FROM tombstones_applied WHERE tomb_id = ?')
  const recordTombApplied = db.prepare('INSERT OR IGNORE INTO tombstones_applied (tomb_id) VALUES (?)')
  const deleteFtsByRowid = db.prepare('DELETE FROM facts_fts WHERE rowid = ?')
  const insertFtsByRowid = db.prepare('INSERT INTO facts_fts(rowid, grams, topic) VALUES (?, ?, ?)')
  const insertRef = db.prepare('INSERT OR IGNORE INTO fact_refs (ref_id, fact_id) VALUES (?, ?)')
  const updateMergedFact = db.prepare(`
    UPDATE facts
    SET channel = ?, kind = ?, topic = ?, body = ?, norm_hash = ?, stripped_hash = ?, readers_json = ?, tombstoned = ?, unfolded = ?, meta_json = ?
    WHERE rowid = ?
  `)
  const upsertFact = db.prepare(`
    INSERT INTO facts (
      fact_id, seq, ref_id, ts, day_key, channel, speaker, role, kind, topic,
      body, norm_hash, stripped_hash, readers_json, tombstoned, unfolded, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fact_id) DO UPDATE SET
      seq = excluded.seq,
      ref_id = excluded.ref_id,
      ts = excluded.ts,
      day_key = excluded.day_key,
      channel = excluded.channel,
      speaker = excluded.speaker,
      role = excluded.role,
      kind = excluded.kind,
      topic = excluded.topic,
      body = excluded.body,
      norm_hash = excluded.norm_hash,
      stripped_hash = excluded.stripped_hash,
      readers_json = excluded.readers_json,
      tombstoned = MAX(facts.tombstoned, excluded.tombstoned),
      unfolded = excluded.unfolded,
      meta_json = excluded.meta_json
  `)

  let count = 0
  let preTombstoned = 0
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    if (!isObj(r)) continue
    const body = String(r.body ?? r.text ?? '').trim()
    const factId = String(r.factId ?? r.id ?? '').trim()
    if (!factId || !body) continue
    const ts = Number.isFinite(Number(r.ts)) ? Math.trunc(Number(r.ts)) : 0
    const seq = Number.isFinite(Number(r.seq)) ? Math.trunc(Number(r.seq)) : i + 1
    const refId = String(r.refId ?? r.ref ?? factId).trim()
    const dayKey = isStr(r.dayKey) && /^\d{4}-\d{2}-\d{2}$/.test(r.dayKey) ? r.dayKey : dayKeyOf(ts, tzOffsetMin, rolloverHour)
    const channel = String(r.channel ?? 'self').trim() || 'self'
    const role = String(r.role ?? 'user').trim() || 'user'
    const speaker = normalizeSpeaker(r.speaker, role)
    const kind = String(r.kind ?? 'utterance').trim() || 'utterance'
    const topic = String(r.topic ?? '').trim()
    const readers = normalizeReadersList(r.readers)
    const normHash = computeUtteranceNormHash(speaker, body, role)
    const strippedHash = FAST_NO_MARKER_RE.test(body) ? computeUtteranceStrippedHash(speaker, body, role) : normHash
    const extraMids = [
      ...(Array.isArray(r.msgIds) ? r.msgIds : []),
      r.mid,
      r.msgId,
      r.onebotMsgId,
    ]
    // Telegram 归档已有按机器人和聊天区分的原件号。正文中的 QQ 编号是谈话内容。
    const mids = factId.startsWith('rt_tg_') ? [factId] : extractEmbeddedMsgIds(body, extraMids)
    const vis = sanitizeVisibleFactFields({ factId, refId, channel, speaker, role })
    const deliveryMids = Array.isArray(r.deliveryMids)
      ? [...new Set(r.deliveryMids.map(v => String(v ?? '').trim()).filter(v => v && v !== '?'))]
      : []
    const allRefs = [...new Set([factId, refId, vis.factId, vis.refId, ...mids, ...deliveryMids].filter((x) => x && x !== '?'))]

    let incomingTomb = r.tombstoned ? 1 : 0
    let hitPreTomb = false
    if (!incomingTomb) {
      for (const ref of allRefs) {
        if (checkTombApplied.get(ref)) {
          incomingTomb = 1
          hitPreTomb = true
          break
        }
      }
      // R3/R4：仅当入库记录是无 mid 的 heard 镜像，且同窗口存在已撤回同源原话、同时没有其他仍在世的带 mid 原话时，才预置墓碑
      if (!incomingTomb && mids.length === 0 && kind === 'heard' && (normHash || strippedHash) && ts > 0) {
        const tombTwin = selectTombTwinForHeard.get(
          speaker,
          ts - HEARD_MIRROR_AFTER_MS,
          ts + HEARD_MIRROR_BEFORE_MS,
          normHash || '__none__',
          strippedHash || '__none__',
        )
        if (tombTwin) {
          const liveOthers = selectLiveDistinctUtterances.all(
            speaker,
            ts - HEARD_MIRROR_AFTER_MS,
            ts + HEARD_MIRROR_BEFORE_MS,
            normHash || '__none__',
            strippedHash || '__none__',
          )
          const hasLiveMidUtterance = liveOthers.some((o) => getRowMids(o).length > 0)
          if (!hasLiveMidUtterance) {
            incomingTomb = 1
            hitPreTomb = true
          }
        }
      }
    }

    const prev = selectOld.get(factId)
    if (!prev) {
      let mergedTarget = null
      const refCand = selectCanonicalViaRef.get(factId)
      if (refCand && !hasDistinctExplicitMids(mids, getRowMids(refCand))) {
        mergedTarget = refCand
      }
      if (!mergedTarget && mids.length > 0) {
        for (const mid of mids) {
          const midCand = selectCanonicalViaRef.get(mid)
          if (midCand) {
            mergedTarget = midCand
            break
          }
        }
      }

      if (!mergedTarget && !deliveryMids.length && ts > 0 && (normHash || strippedHash)) {
        const winStart = kind === 'heard' ? ts - HEARD_MIRROR_AFTER_MS : ts - HEARD_MIRROR_BEFORE_MS
        const winEnd = kind === 'heard' ? ts + HEARD_MIRROR_BEFORE_MS : ts + HEARD_MIRROR_AFTER_MS
        const hashCands = selectByHashInWindow.all(
          speaker,
          winStart,
          winEnd,
          normHash || '__none__',
          strippedHash || '__none__',
        )
        const matchHashCand = (c) => {
          const cMeta = parseMetaSafe(c.meta_json)
          if (cMeta._deliveryMids?.length) return false
          const cMids = getRowMids(c)
          if (hasDistinctExplicitMids(mids, cMids)) return false
          if (mids.length > 0 && cMids.length > 0 && cMids.some((m) => mids.includes(m))) return true
          if (mids.length > 0 && cMids.length > 0) return false
          if (!isCrossSourceMirrorPair(speaker, { fact_id: factId, kind, channel }, c)) return false
          if (kind === 'heard') {
            if (cMeta._pairedHeard && cMeta._pairedHeard !== factId) return false
            if (String(c.kind) === 'heard' && Math.abs(Number(c.ts) - ts) > DEDUP_WINDOW_MS) return false
            return true
          }
          if (mids.length > 0) {
            if (cMeta._pairedHeard && cMeta._pairedHeard !== factId) return false
            if (String(c.kind) !== 'heard' && Math.abs(Number(c.ts) - ts) > DEDUP_WINDOW_MS) return false
            return true
          }
          if (String(c.kind) === 'heard' && cMeta._pairedHeard && cMeta._pairedHeard !== factId) return false
          if (String(c.kind) !== 'heard' && Math.abs(Number(c.ts) - ts) > DEDUP_WINDOW_MS) return false
          return true
        }
        mergedTarget = hashCands.find(matchHashCand) ?? null

        if (!mergedTarget) {
          const inStrippedCore = normalizeStrippedCore(body)
          if (inStrippedCore.length >= 6) {
            if (kind === 'heard') {
              const cands = selectCandidatesInWindow.all(speaker, winStart, winEnd)
              mergedTarget = cands.find((c) => {
                const cMeta = parseMetaSafe(c.meta_json)
                if (cMeta._pairedHeard && cMeta._pairedHeard !== factId) return false
                if (String(c.kind) === 'heard' && Math.abs(Number(c.ts) - ts) > DEDUP_WINDOW_MS) return false
                return isHeardCoreSubstringMatch(inStrippedCore, 'heard', normalizeStrippedCore(c.body), c.kind)
              }) ?? null
            } else {
              // 仅通过 idx_facts_speaker_kind_ts 索引查同窗口内 kind='heard' 候选，O(log N) 零扫描非 heard 行
              const heardCands = selectHeardInWindow.all(speaker, winStart, winEnd)
              mergedTarget = heardCands.find((c) => {
                const cMeta = parseMetaSafe(c.meta_json)
                if (cMeta._pairedHeard && cMeta._pairedHeard !== factId) return false
                return isHeardCoreSubstringMatch(inStrippedCore, kind, normalizeStrippedCore(c.body), 'heard')
              }) ?? null
            }
          }
        }
      }

      if (mergedTarget) {
        const wasTomb = Number(mergedTarget.tombstoned) === 1
        const mergedTomb = wasTomb || incomingTomb ? 1 : 0
        if (!wasTomb && hitPreTomb) preTombstoned++

        const oldMeta = parseMetaSafe(mergedTarget.meta_json)
        const newMeta = isObj(r.meta) ? { ...r.meta, ...oldMeta } : { ...oldMeta }
        const mergedMids = [...new Set([...(Array.isArray(oldMeta._mids) ? oldMeta._mids : []), ...mids])]
        const mergedRefs = [...new Set([...(Array.isArray(oldMeta._refs) ? oldMeta._refs : []), ...allRefs])]
        if (mergedMids.length > 0) newMeta._mids = mergedMids
        if (mergedRefs.length > 0) newMeta._refs = mergedRefs
        if (deliveryMids.length) newMeta._deliveryMids = deliveryMids
        if (kind === 'heard' || String(mergedTarget.kind) === 'heard') {
          newMeta._pairedHeard = kind === 'heard' ? factId : mergedTarget.fact_id
        }

        let oldReaders = ['fish']
        try { oldReaders = normalizeReadersList(JSON.parse(String(mergedTarget.readers_json || '["fish"]'))) } catch { oldReaders = ['fish'] }
        const targetCh = String(mergedTarget.channel ?? '')
        const effectiveChannel = targetCh.startsWith('qq:private:h')
          ? targetCh
          : (channel.startsWith('qq:private:h') ? channel : (String(mergedTarget.kind) !== 'heard' ? targetCh : channel))
        const mergedReaders = mergeFactReaders(oldReaders, readers, {
          kindA: mergedTarget.kind,
          kindB: kind,
          channel: effectiveChannel,
        })
        const mergedReadersJson = JSON.stringify(mergedReaders)
        const mergedChannel = String(mergedTarget.kind) === 'heard' && kind !== 'heard' && channel && channel !== 'qq:stranger'
          ? channel
          : (targetCh || channel)

        const mergedTopic = String(mergedTarget.topic || topic || '')
        const oldBodyStr = String(mergedTarget.body)
        const oldCore = normalizeBodyCore(oldBodyStr)
        const newCore = normalizeBodyCore(body)
        const oldHasXml = /<msg\b/i.test(oldBodyStr)
        const newHasXml = /<msg\b/i.test(body)
        // 若旧行是截断单句的 heard 而新行是完整多句原话，升级为完整原话与 utterance 类别
        const preferNewBody = (String(mergedTarget.kind) === 'heard' && kind !== 'heard' && newCore.length > oldCore.length) || (oldHasXml && !newHasXml && newCore.length >= oldCore.length)
        const mergedBody = preferNewBody ? body : oldBodyStr
        const mergedKind = String(mergedTarget.kind) === 'heard' && kind !== 'heard' ? kind : String(mergedTarget.kind || kind)
        const mergedNormHash = computeUtteranceNormHash(speaker, mergedBody, role) || normHash
        const mergedStrippedHash = computeUtteranceStrippedHash(speaker, mergedBody, role) || strippedHash
        const mergedUnfolded = r.unfolded === false ? 0 : (Number(mergedTarget.unfolded) === 1 || r.unfolded ? 1 : 0)

        deleteFtsByRowid.run(mergedTarget.rowid)
        updateMergedFact.run(
          mergedChannel, mergedKind, mergedTopic, mergedBody, mergedNormHash, mergedStrippedHash,
          mergedReadersJson, mergedTomb, mergedUnfolded, JSON.stringify(newMeta), mergedTarget.rowid,
        )
        for (const ref of allRefs) {
          insertRef.run(ref, mergedTarget.fact_id)
          if (mergedTomb) recordTombApplied.run(ref)
        }
        if (!mergedTomb) {
          const grams = encodeFtsGrams(`${mergedTopic ? mergedTopic + ' ' : ''}${mergedBody}`)
          if (grams || mergedTopic) insertFtsByRowid.run(mergedTarget.rowid, grams, mergedTopic)
        }
        count++
        continue
      }
    }

    const wasPrevTomb = Number(prev?.tombstoned) === 1
    const tombstoned = wasPrevTomb || incomingTomb ? 1 : 0
    if (!wasPrevTomb && hitPreTomb) preTombstoned++

    const unfolded = r.unfolded ? 1 : 0
    let finalReaders = readers
    if (prev) {
      let prevReaders = ['fish']
      try { prevReaders = normalizeReadersList(JSON.parse(String(prev.readers_json || '["fish"]'))) } catch { prevReaders = ['fish'] }
      finalReaders = mergeFactReaders(prevReaders, readers, {
        kindA: prev.kind,
        kindB: kind,
        channel: String(prev.channel || channel),
      })
    }
    const readersJson = JSON.stringify(finalReaders)
    const prevMeta = prev ? parseMetaSafe(prev.meta_json) : {}
    const baseMeta = isObj(r.meta) ? { ...prevMeta, ...r.meta } : { ...prevMeta }
    const mergedMids = [...new Set([...(Array.isArray(prevMeta._mids) ? prevMeta._mids : []), ...mids])]
    const mergedRefs = [...new Set([...(Array.isArray(prevMeta._refs) ? prevMeta._refs : []), ...allRefs])]
    if (mergedMids.length > 0) baseMeta._mids = mergedMids
    if (mergedRefs.length > 0) baseMeta._refs = mergedRefs
    if (deliveryMids.length) baseMeta._deliveryMids = deliveryMids
    const metaJson = JSON.stringify(baseMeta)

    if (
      prev &&
      prev.body === body &&
      String(prev.topic ?? '') === topic &&
      String(prev.stripped_hash ?? '') === strippedHash &&
      Number(prev.tombstoned) === tombstoned &&
      Number(prev.unfolded) === unfolded &&
      Number(prev.seq) === seq &&
      Number(prev.ts) === ts &&
      String(prev.channel) === channel &&
      String(prev.readers_json) === readersJson &&
      String(prev.meta_json) === metaJson
    ) {
      count++
      continue
    }

    const ftsChanged = !prev || prev.body !== body || String(prev.topic ?? '') !== topic || Number(prev.tombstoned) !== tombstoned
    if (prev && ftsChanged) {
      deleteFtsByRowid.run(prev.rowid)
    }
    const upRes = upsertFact.run(
      factId, seq, refId, ts, dayKey, channel, speaker, role, kind, topic,
      body, normHash, strippedHash, readersJson, tombstoned, unfolded, metaJson,
    )
    const rowid = prev ? prev.rowid : upRes.lastInsertRowid
    for (const ref of allRefs) {
      insertRef.run(ref, factId)
      if (tombstoned) recordTombApplied.run(ref)
    }
    if (!tombstoned && ftsChanged) {
      const grams = encodeFtsGrams(`${topic ? topic + ' ' : ''}${body}`)
      if (grams || topic) insertFtsByRowid.run(rowid, grams, topic)
    }
    count++
  }
  return { inserted: count, preTombstoned }
}

export function ingestFacts(db, records, opts = {}) {
  if (!Array.isArray(records) || records.length === 0) return { inserted: 0 }
  const batchSize = Math.max(1, Math.min(2000, Math.trunc(Number(opts?.batchSize) || INGEST_BATCH_SIZE)))
  const maxRetries = Number.isFinite(Number(opts?.maxRetries)) ? Math.max(0, Math.trunc(Number(opts.maxRetries))) : SYNC_MAX_RETRIES
  let totalInserted = 0
  let totalPreTomb = 0

  for (let offset = 0; offset < records.length; offset += batchSize) {
    const slice = records.slice(offset, offset + batchSize)
    const part = withSqliteBusyRetry(() => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const res = ingestFactsCore(db, slice, opts)
        db.exec('COMMIT')
        return res
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* */ }
        throw err
      }
    }, maxRetries)
    totalInserted += part.inserted
    totalPreTomb += part.preTombstoned ?? 0
  }
  return { inserted: totalInserted, preTombstoned: totalPreTomb }
}

function ingestNotesCore(db, notes, opts = {}) {
  const list = Array.isArray(notes) ? notes : []
  const replaceAll = opts?.replaceAll === true
  if (list.length === 0 && !replaceAll) return { upserted: 0 }

  const upsert = db.prepare(`
    INSERT OR REPLACE INTO notes (
      note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant, readers_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  if (replaceAll) db.exec('DELETE FROM notes')
  let count = 0
  for (const n of list) {
    if (!isObj(n)) continue
    const noteId = String(n.noteId ?? n.id ?? '').trim()
    const title = String(n.title ?? n.text ?? '').trim()
    if (!noteId || !title) continue
    const status = String(n.status ?? 'open').trim() || 'open'
    const summary = String(n.summary ?? n.progress ?? '').trim()
    const dueDay = String(n.dueDay ?? n.due ?? '').trim()
    const supersededBy = String(n.supersededBy ?? '').trim()
    const updatedTs = Number.isFinite(Number(n.updatedTs ?? n.updatedAt ?? n.ts)) ? Math.trunc(Number(n.updatedTs ?? n.updatedAt ?? n.ts)) : 0
    const dormant = n.dormant ? 1 : 0
    const readers = normalizeReadersList(Array.isArray(n.readers) ? n.readers : ['fish', 'owner'])
    upsert.run(noteId, status, title, summary, dueDay, supersededBy, updatedTs, dormant, JSON.stringify(readers))
    count++
  }
  return { upserted: count }
}

export function ingestNotes(db, notes, opts = {}) {
  const list = Array.isArray(notes) ? notes : []
  const replaceAll = opts?.replaceAll === true
  if (list.length === 0 && !replaceAll) return { upserted: 0 }
  return withSqliteBusyRetry(() => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const res = ingestNotesCore(db, list, opts)
      db.exec('COMMIT')
      return res
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* */ }
      throw err
    }
  })
}

function ingestBeliefsCore(db, beliefs, opts = {}) {
  const list = Array.isArray(beliefs) ? beliefs : []
  const replaceAll = opts?.replaceAll === true
  const tzOffsetMin = tzOf(db, opts)
  const rolloverHour = typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR
  if (list.length === 0 && !replaceAll) return { upserted: 0 }

  const checkTombApplied = db.prepare('SELECT 1 AS hit FROM tombstones_applied WHERE tomb_id = ?')
  const selectOld = db.prepare('SELECT tombstoned FROM beliefs WHERE belief_id = ?')
  if (replaceAll) {
    // 保留已被单调墓碑锁定的 belief_id，使用 belief: 前缀避免与同 ID 的在世 fact 互相污染
    const oldTombs = db.prepare('SELECT belief_id FROM beliefs WHERE tombstoned = 1').all()
    const insTomb = db.prepare('INSERT OR IGNORE INTO tombstones_applied (tomb_id) VALUES (?)')
    for (const r of oldTombs) insTomb.run(`belief:${String(r.belief_id)}`)
    db.exec('DELETE FROM beliefs')
  }

  const upsert = db.prepare(`
    INSERT INTO beliefs (
      belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body, readers_json, tombstoned, refs_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(belief_id) DO UPDATE SET
      kind = excluded.kind,
      subject = excluded.subject,
      topic = excluded.topic,
      verdict = excluded.verdict,
      confidence = excluded.confidence,
      superseded_by = excluded.superseded_by,
      ts = excluded.ts,
      day_key = excluded.day_key,
      body = excluded.body,
      readers_json = excluded.readers_json,
      tombstoned = MAX(beliefs.tombstoned, excluded.tombstoned),
      refs_json = excluded.refs_json
  `)

  let count = 0
  for (const b of list) {
    if (!isObj(b)) continue
    const beliefId = String(b.beliefId ?? b.id ?? '').trim()
    const body = String(b.body ?? b.text ?? '').trim()
    if (!beliefId || !body) continue
    const kind = String(b.kind ?? 'revise').trim() || 'revise'
    const subject = String(b.subject ?? b.who ?? '').trim()
    const topic = String(b.topic ?? '').trim()
    const verdict = String(b.verdict ?? '').trim()
    const confidence = String(b.confidence ?? '').trim()
    const supersededBy = String(b.supersededBy ?? '').trim()
    const ts = Number.isFinite(Number(b.ts)) ? Math.trunc(Number(b.ts)) : 0
    const dayKey = isStr(b.dayKey) && /^\d{4}-\d{2}-\d{2}$/.test(b.dayKey) ? b.dayKey : dayKeyOf(ts, tzOffsetMin, rolloverHour)
    const readers = normalizeReadersList(Array.isArray(b.readers) ? b.readers : ['fish', 'owner'])
    const refs = Array.isArray(b.refs) ? b.refs.map((x) => String(x ?? '').trim()).filter(Boolean) : []
    const prev = selectOld.get(beliefId)
    const hasRefTomb = refs.some((refId) => Boolean(checkTombApplied.get(refId)))
    const tombstoned = b.tombstoned || Number(prev?.tombstoned) === 1 || checkTombApplied.get(beliefId) || checkTombApplied.get(`belief:${beliefId}`) || hasRefTomb ? 1 : 0
    upsert.run(beliefId, kind, subject, topic, verdict, confidence, supersededBy, ts, dayKey, body, JSON.stringify(readers), tombstoned, JSON.stringify(refs))
    count++
  }
  return { upserted: count }
}

export function ingestBeliefs(db, beliefs, opts = {}) {
  const list = Array.isArray(beliefs) ? beliefs : []
  const replaceAll = opts?.replaceAll === true
  if (list.length === 0 && !replaceAll) return { upserted: 0 }
  return withSqliteBusyRetry(() => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const res = ingestBeliefsCore(db, list, opts)
      db.exec('COMMIT')
      return res
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* */ }
      throw err
    }
  })
}

function markTombstonedCore(db, { ids = [], markers = [], forceRescan = false } = {}) {
  const rawIds = ids instanceof Set ? [...ids] : (Array.isArray(ids) ? ids : [])
  const idList = [...new Set(rawIds.filter((x) => isStr(x) && x.trim()).map((x) => x.trim()))]
  const mkList = [...new Set((Array.isArray(markers) ? markers : []).filter((x) => isStr(x) && x.trim()))]
  if (idList.length === 0 && mkList.length === 0) return { marked: 0 }

  const hasApplied = db.prepare('SELECT 1 AS hit FROM tombstones_applied WHERE tomb_id = ?')
  const recordApplied = db.prepare('INSERT OR IGNORE INTO tombstones_applied (tomb_id) VALUES (?)')
  const findByRefTable = db.prepare(`
    SELECT f.rowid, f.fact_id, f.ref_id, f.ts, f.speaker, f.role, f.kind, f.norm_hash, f.stripped_hash, f.body, f.tombstoned, f.meta_json
    FROM fact_refs r
    JOIN facts f ON f.fact_id = r.fact_id
    WHERE r.ref_id = ?
  `)
  const findByDirect = db.prepare(`
    SELECT rowid, fact_id, ref_id, ts, speaker, role, kind, norm_hash, stripped_hash, body, tombstoned, meta_json
    FROM facts
    WHERE fact_id = ? OR ref_id = ?
  `)
  const findSpeakerWindow = db.prepare(`
    SELECT rowid, fact_id, ref_id, ts, speaker, role, kind, norm_hash, stripped_hash, body, tombstoned, meta_json
    FROM facts
    WHERE speaker = ? AND ts BETWEEN ? AND ?
  `)
  const findRefsOfFact = db.prepare('SELECT ref_id FROM fact_refs WHERE fact_id = ?')
  const findByMarker = db.prepare(
    forceRescan
      ? 'SELECT rowid, fact_id, ref_id, ts, speaker, role, kind, norm_hash, stripped_hash, body, tombstoned, meta_json FROM facts'
      : 'SELECT rowid, fact_id, ref_id, ts, speaker, role, kind, norm_hash, stripped_hash, body, tombstoned, meta_json FROM facts WHERE tombstoned = 0',
  )
  const markFactByRowid = db.prepare('UPDATE facts SET tombstoned = 1 WHERE rowid = ? AND tombstoned = 0')
  const delFtsByRowid = db.prepare('DELETE FROM facts_fts WHERE rowid = ?')
  const markBeliefById = db.prepare('UPDATE beliefs SET tombstoned = 1 WHERE belief_id = ? AND tombstoned = 0')
  const findActiveBeliefs = db.prepare('SELECT belief_id, subject, ts, superseded_by, body, refs_json FROM beliefs WHERE tombstoned = 0')
  const findLiveFactsByHash = db.prepare(`
    SELECT rowid, fact_id, ts, kind, norm_hash, stripped_hash, body, meta_json
    FROM facts
    WHERE tombstoned = 0 AND kind != 'heard' AND (norm_hash = ? OR stripped_hash = ?)
  `)

  const hitFactsByRowid = new Map()
  let markedBeliefs = 0

  for (const id of idList) {
    const already = !forceRescan && Boolean(hasApplied.get(id))
    if (!already) recordApplied.run(id)
    if (already) continue
    for (const row of findByRefTable.all(id)) hitFactsByRowid.set(Number(row.rowid), row)
    for (const row of findByDirect.all(id, id)) hitFactsByRowid.set(Number(row.rowid), row)
    const bRes = markBeliefById.run(id)
    if (Number(bRes?.changes ?? 0) > 0) {
      markedBeliefs += Number(bRes.changes)
      recordApplied.run(id)
    }
  }

  if (mkList.length > 0) {
    for (const row of findByMarker.all()) {
      if (mkList.some((m) => String(row.body).includes(m))) {
        hitFactsByRowid.set(Number(row.rowid), row)
      }
    }
  }

  // R3 & R4：联动无 mid 的 heard 镜像（含剥除 [图片]/CQ/@/引用 后的短文本及最多 24h 滞后），但绝不误杀同句话的另一条不同 mid 在世原话
  for (const row of [...hitFactsByRowid.values()]) {
    const ts = Number(row.ts ?? 0)
    if (ts <= 0) continue
    const spk = normalizeSpeaker(row.speaker, row.role)
    const nh = String(row.norm_hash ?? '') || computeUtteranceNormHash(spk, row.body, row.role)
    const sh = String(row.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, row.body, row.role)
    const rowStrippedCore = normalizeStrippedCore(row.body)
    const rowMids = getRowMids(row)
    const rowMeta = parseMetaSafe(row.meta_json)

    const winStart = String(row.kind) === 'heard' ? ts - HEARD_MIRROR_AFTER_MS : ts - HEARD_MIRROR_BEFORE_MS
    const winEnd = String(row.kind) === 'heard' ? ts + HEARD_MIRROR_BEFORE_MS : ts + HEARD_MIRROR_AFTER_MS
    const windowRows = findSpeakerWindow.all(spk, winStart, winEnd)

    for (const cand of windowRows) {
      const candRid = Number(cand.rowid)
      if (hitFactsByRowid.has(candRid)) continue
      const candMids = getRowMids(cand)
      // R4：带显式 mid 的在世行只有在共享同一 mid 时才联动，绝不跨 distinct mid 误伤
      if (candMids.length > 0) {
        if (rowMids.length > 0 && candMids.some((m) => rowMids.includes(m))) {
          hitFactsByRowid.set(candRid, cand)
        }
        continue
      }
      if (String(cand.kind) !== 'heard') continue

      const candNh = String(cand.norm_hash ?? '') || computeUtteranceNormHash(spk, cand.body, cand.role)
      const candSh = String(cand.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, cand.body, cand.role)
      const candStrippedCore = normalizeStrippedCore(cand.body)
      const hashMatch = (nh && candNh === nh) || (sh && candSh === sh)
      const subMatch = isHeardCoreSubstringMatch(rowStrippedCore, row.kind, candStrippedCore, cand.kind)
      if (!hashMatch && !subMatch) continue

      const candMeta = parseMetaSafe(cand.meta_json)
      const explicitlyPaired =
        rowMeta._pairedHeard === cand.fact_id ||
        candMeta._pairedTo === row.fact_id ||
        (rowMids.length > 0 && Array.isArray(candMeta._mids) && candMeta._mids.some((m) => rowMids.includes(String(m))))

      if (explicitlyPaired) {
        hitFactsByRowid.set(candRid, cand)
        continue
      }

      // 仅当同一窗口内不存在其他带显式 mid 的在世 utterance 时，才撤回该无 mid heard 镜像
      const candTs = Number(cand.ts ?? 0)
      const candWin = candTs > 0
        ? findSpeakerWindow.all(spk, candTs - HEARD_MIRROR_AFTER_MS, candTs + HEARD_MIRROR_BEFORE_MS)
        : windowRows
      const hasOtherLiveMidUtterance = candWin.some((other) => {
        const oRid = Number(other.rowid)
        if (oRid === candRid || hitFactsByRowid.has(oRid) || Number(other.tombstoned) !== 0) return false
        if (String(other.kind) === 'heard') return false
        const oMids = getRowMids(other)
        if (oMids.length === 0) return false
        if (rowMids.length > 0 && !hasDistinctExplicitMids(rowMids, oMids)) return false
        const oSh = String(other.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, other.body, other.role)
        const oNh = String(other.norm_hash ?? '') || computeUtteranceNormHash(spk, other.body, other.role)
        return (candSh && oSh === candSh) || (candNh && oNh === candNh)
      })
      if (!hasOtherLiveMidUtterance) {
        hitFactsByRowid.set(candRid, cand)
      }
    }
  }

  const allTombRefIds = new Set(idList)
  const tombQuotes = []
  const tombNormHashes = new Set()
  const tombStrippedHashes = new Set()
  let newlyMarkedFacts = 0

  for (const row of hitFactsByRowid.values()) {
    const fid = String(row.fact_id)
    const rid = String(row.ref_id)
    allTombRefIds.add(fid)
    allTombRefIds.add(rid)
    recordApplied.run(fid)
    if (rid) recordApplied.run(rid)
    for (const refRow of findRefsOfFact.all(fid)) {
      const refStr = String(refRow.ref_id ?? '').trim()
      if (refStr) {
        allTombRefIds.add(refStr)
        recordApplied.run(refStr)
      }
    }
    const cleanBody = stripEnvelopeNoiseForDedup(row.body)
    if (cleanBody.length >= 4) tombQuotes.push(cleanBody)
    const coreBody = normalizeBodyCore(row.body)
    if (coreBody.length >= 6) tombQuotes.push(coreBody)
    const strippedBody = stripMediaAndRoutingMarkers(row.body)
    if (strippedBody.length >= 4) tombQuotes.push(strippedBody)
    if (row.norm_hash) tombNormHashes.add(String(row.norm_hash))
    if (row.stripped_hash) tombStrippedHashes.add(String(row.stripped_hash))

    const fRes = markFactByRowid.run(row.rowid)
    newlyMarkedFacts += Number(fRes?.changes ?? 0)
    delFtsByRowid.run(row.rowid)
  }

  // 同步墓碑化任何引用了已撤回 fact/ref/mid、命中撤回 marker 或直接引用已撤回原话正文的 beliefs
  // R4 防护：若某 belief 仅按正文/hash 撞上，但关联或同窗口仍存在带不同显式 mid 的在世 utterance，则绝不误杀该 belief，也不污染 tombstones_applied
  if (allTombRefIds.size > 0 || mkList.length > 0 || tombQuotes.length > 0) {
    const longIds = [...allTombRefIds].filter((x) => x.length >= 4)
    for (const bRow of findActiveBeliefs.all()) {
      const bid = String(bRow.belief_id)
      const bBody = String(bRow.body ?? '')
      const bTs = Number(bRow.ts ?? 0)
      let parsedRefs = []
      if (bRow.refs_json && bRow.refs_json !== '[]') {
        try {
          const refs = JSON.parse(String(bRow.refs_json))
          if (Array.isArray(refs)) parsedRefs = refs.map((r) => String(r ?? '').trim()).filter(Boolean)
        } catch { /* ignore */ }
      }

      let directHit = allTombRefIds.has(bid) || (bRow.superseded_by && allTombRefIds.has(String(bRow.superseded_by)))
      if (!directHit && parsedRefs.some((r) => allTombRefIds.has(r))) directHit = true
      if (!directHit && mkList.length > 0 && mkList.some((m) => bBody.includes(m))) directHit = true
      if (!directHit && longIds.some((id) => bBody.includes(id))) directHit = true

      let bodyHashHit = false
      if (!directHit && tombQuotes.some((q) => bBody.includes(q))) bodyHashHit = true
      if (!directHit && !bodyHashHit && tombQuotes.length > 0) {
        const bCore = normalizeBodyCore(bBody)
        if (bCore.length >= 6 && tombQuotes.some((q) => bCore.includes(q) || (q.length >= 6 && q.includes(bCore)))) {
          bodyHashHit = true
        }
      }
      const bNhOwner = computeUtteranceNormHash('owner', bBody, 'user')
      const bNhFish = computeUtteranceNormHash('fish', bBody, 'assistant')
      const bShOwner = computeUtteranceStrippedHash('owner', bBody, 'user')
      const bShFish = computeUtteranceStrippedHash('fish', bBody, 'assistant')
      if (!directHit && !bodyHashHit && (tombNormHashes.size > 0 || tombStrippedHashes.size > 0)) {
        if (
          tombNormHashes.has(bNhOwner) ||
          tombNormHashes.has(bNhFish) ||
          tombStrippedHashes.has(bShOwner) ||
          tombStrippedHashes.has(bShFish)
        ) {
          bodyHashHit = true
        }
      }

      if (!directHit && bodyHashHit) {
        // 1) 若该 belief 显式关联（belief_id 或 refs_json）到仍在世且带显式 mid 的 fact，则不得按文本/hash 跨 mid 误杀
        let protectedByLiveMidFact = false
        for (const refId of [bid, ...parsedRefs]) {
          for (const lf of findByDirect.all(refId, refId)) {
            if (Number(lf.tombstoned) === 0 && !hitFactsByRowid.has(Number(lf.rowid)) && getRowMids(lf).length > 0) {
              protectedByLiveMidFact = true
              break
            }
          }
          if (protectedByLiveMidFact) break
          for (const lf of findByRefTable.all(refId)) {
            if (Number(lf.tombstoned) === 0 && !hitFactsByRowid.has(Number(lf.rowid)) && getRowMids(lf).length > 0) {
              protectedByLiveMidFact = true
              break
            }
          }
          if (protectedByLiveMidFact) break
        }
        // 2) 若同窗口内仍有带显式 mid 的在世 utterance 匹配该正文 hash，同样不按 body/hash 跨 mid 误杀
        if (!protectedByLiveMidFact) {
          const hashPairs = [
            [bNhOwner, bShOwner],
            [bNhFish, bShFish],
          ]
          for (const [nh, sh] of hashPairs) {
            if (!nh && !sh) continue
            for (const lf of findLiveFactsByHash.all(nh || '__none__', sh || '__none__')) {
              if (hitFactsByRowid.has(Number(lf.rowid))) continue
              if (getRowMids(lf).length === 0) continue
              const fTs = Number(lf.ts ?? 0)
              if (bTs > 0 && fTs > 0 && (bTs < fTs - HEARD_MIRROR_BEFORE_MS || bTs > fTs + HEARD_MIRROR_AFTER_MS)) {
                continue
              }
              protectedByLiveMidFact = true
              break
            }
            if (protectedByLiveMidFact) break
          }
        }
        if (protectedByLiveMidFact) bodyHashHit = false
      }

      if (directHit || bodyHashHit) {
        const bRes = markBeliefById.run(bid)
        if (Number(bRes?.changes ?? 0) > 0) {
          markedBeliefs += Number(bRes.changes)
          recordApplied.run(directHit ? bid : `belief:${bid}`)
        }
      }
    }
  }

  return { marked: newlyMarkedFacts + markedBeliefs }
}

/**
 * 在库中单调持久化标记撤回墓碑（同步覆盖 facts + facts_fts(rowid) + 同窗口 norm_hash 镜像 + 关联 beliefs）。
 */
export function markTombstoned(db, opts = {}) {
  return withSqliteBusyRetry(() => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const res = markTombstonedCore(db, opts)
      db.exec('COMMIT')
      return res
    } catch (err) {
      try { db.exec('ROLLBACK') } catch { /* */ }
      throw err
    }
  })
}

export const applyPendingTombstones = markTombstoned

function buildLiveTombMirrorExcludedSet(db, liveTomb) {
  const lt = normalizeLiveTombSet(liveTomb)
  if (lt.ids === null && lt.markers.length === 0) return null
  if (!hasTable(db, 'facts')) return null

  const hasFactRefs = hasTable(db, 'fact_refs')
  const hasNormCol = hasColumn(db, 'facts', 'norm_hash')
  const hasStrippedCol = hasColumn(db, 'facts', 'stripped_hash')
  const normSel = hasNormCol ? 'f.norm_hash' : "'' AS norm_hash"
  const strippedSel = hasStrippedCol ? 'f.stripped_hash' : "'' AS stripped_hash"

  const directHits = new Map()
  if (lt.ids !== null) {
    const byDirect = db.prepare(`SELECT f.rowid, f.fact_id, f.ref_id, f.ts, f.speaker, f.role, f.kind, ${normSel}, ${strippedSel}, f.body, f.meta_json FROM facts f WHERE f.tombstoned = 0 AND (f.fact_id = ? OR f.ref_id = ?)`)
    const byRef = hasFactRefs
      ? db.prepare(`SELECT f.rowid, f.fact_id, f.ref_id, f.ts, f.speaker, f.role, f.kind, ${normSel}, ${strippedSel}, f.body, f.meta_json FROM fact_refs r JOIN facts f ON f.fact_id = r.fact_id WHERE f.tombstoned = 0 AND r.ref_id = ?`)
      : null
    for (const id of lt.ids) {
      for (const r of byDirect.all(id, id)) directHits.set(Number(r.rowid), r)
      if (byRef) {
        for (const r of byRef.all(id)) directHits.set(Number(r.rowid), r)
      }
    }
  }
  if (lt.markers.length > 0) {
    const allLive = db.prepare(`SELECT f.rowid, f.fact_id, f.ref_id, f.ts, f.speaker, f.role, f.kind, ${normSel}, ${strippedSel}, f.body, f.meta_json FROM facts f WHERE f.tombstoned = 0`)
    for (const r of allLive.iterate()) {
      if (lt.markers.some((m) => String(r.body).includes(m))) {
        directHits.set(Number(r.rowid), r)
      }
    }
  }

  if (directHits.size === 0) return null

  const excluded = new Set()
  const selWindow = db.prepare(`SELECT rowid, fact_id, ts, speaker, role, kind, ${normSel.replace('f.', '')}, ${strippedSel.replace('f.', '')}, body, tombstoned, meta_json FROM facts WHERE speaker = ? AND tombstoned = 0 AND ts BETWEEN ? AND ?`)
  for (const row of directHits.values()) {
    excluded.add(String(row.fact_id))
    const ts = Number(row.ts ?? 0)
    if (ts <= 0) continue
    const spk = normalizeSpeaker(row.speaker, row.role)
    const nh = String(row.norm_hash ?? '') || computeUtteranceNormHash(spk, row.body, row.role)
    const sh = String(row.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, row.body, row.role)
    const rowStrippedCore = normalizeStrippedCore(row.body)
    const rowMids = getRowMids(row)
    const rowMeta = parseMetaSafe(row.meta_json)

    const winStart = String(row.kind) === 'heard' ? ts - HEARD_MIRROR_AFTER_MS : ts - HEARD_MIRROR_BEFORE_MS
    const winEnd = String(row.kind) === 'heard' ? ts + HEARD_MIRROR_BEFORE_MS : ts + HEARD_MIRROR_AFTER_MS
    const cands = selWindow.all(spk, winStart, winEnd)
    for (const cand of cands) {
      const cRid = Number(cand.rowid)
      if (directHits.has(cRid) || excluded.has(String(cand.fact_id))) continue
      const candMids = getRowMids(cand)
      if (candMids.length > 0 || String(cand.kind) !== 'heard') continue
      const candNh = String(cand.norm_hash ?? '') || computeUtteranceNormHash(spk, cand.body, cand.role)
      const candSh = String(cand.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, cand.body, cand.role)
      const hashMatch = (nh && candNh === nh) || (sh && candSh === sh)
      const subMatch = isHeardCoreSubstringMatch(rowStrippedCore, row.kind, normalizeStrippedCore(cand.body), cand.kind)
      if (!hashMatch && !subMatch) continue

      const candMeta = parseMetaSafe(cand.meta_json)
      const explicitlyPaired =
        rowMeta._pairedHeard === cand.fact_id ||
        candMeta._pairedTo === row.fact_id ||
        (rowMids.length > 0 && Array.isArray(candMeta._mids) && candMeta._mids.some((m) => rowMids.includes(String(m))))
      if (explicitlyPaired) {
        excluded.add(String(cand.fact_id))
        continue
      }

      const candTs = Number(cand.ts ?? 0)
      const candWin = candTs > 0
        ? selWindow.all(spk, candTs - HEARD_MIRROR_AFTER_MS, candTs + HEARD_MIRROR_BEFORE_MS)
        : cands
      const hasOtherLiveMidUtterance = candWin.some((other) => {
        const oRid = Number(other.rowid)
        if (oRid === cRid || directHits.has(oRid) || excluded.has(String(other.fact_id))) return false
        if (String(other.kind) === 'heard') return false
        const oMids = getRowMids(other)
        if (oMids.length === 0) return false
        if (rowMids.length > 0 && !hasDistinctExplicitMids(rowMids, oMids)) return false
        const oSh = String(other.stripped_hash ?? '') || computeUtteranceStrippedHash(spk, other.body, other.role)
        const oNh = String(other.norm_hash ?? '') || computeUtteranceNormHash(spk, other.body, other.role)
        return (candSh && oSh === candSh) || (candNh && oNh === candNh)
      })
      if (!hasOtherLiveMidUtterance) {
        excluded.add(String(cand.fact_id))
      }
    }
  }
  return excluded.size > 0 ? excluded : null
}

function bindAudienceFunction(db, audience, liveTomb, extraExcludedFactIds = null) {
  db.function(
    'audience_ok',
    { deterministic: false },
    (factId, refId, readersJson, tombstoned, body, metaJson) => {
      const fid = String(factId ?? '')
      if (extraExcludedFactIds && extraExcludedFactIds.has(fid)) return 0
      return isFactAllowedForAudience(readersJson, tombstoned, audience, liveTomb, fid, String(refId ?? ''), String(body ?? ''), String(metaJson ?? '')) ? 1 : 0
    },
  )
}

function buildExcerpt(body, positiveRuns, maxChars = 220, weights = null) {
  const text = String(body ?? '').replace(/\s+/g, ' ').trim()
  if (text.length <= maxChars) return text
  const lower = text.toLowerCase()
  let bestPos = weights ? bestSpot(lower, weights) : -1
  if (!weights) for (const r of positiveRuns) {
    const idx = lower.indexOf(r.toLowerCase())
    if (idx >= 0 && (bestPos < 0 || idx < bestPos)) bestPos = idx
  }
  if (bestPos < 0) return text.slice(0, maxChars) + '…'
  const half = Math.max(20, Math.floor((maxChars - 10) / 2))
  const start = Math.max(0, bestPos - half)
  const end = Math.min(text.length, start + maxChars)
  return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

/**
 * 二次字面与双字覆盖率完整性校验：
 * - 拒绝「周末去看电影」仅凭单双字「看电」「去看」误中「看电视」「去看医生」；
 * - strict=true（聚合统计）要求每个正向词段都达标（<=4字精确包含，>=5字至少 75% 双字命中）。
 */
function scoreRunIntegrity(body, positiveRuns, negativeTerms, { strict = false } = {}) {
  const lower = String(body ?? '').toLowerCase()
  for (const neg of negativeTerms) {
    if (neg && lower.includes(neg)) return { blocked: true, matchedRuns: 0, exactRatio: 0 }
  }
  if (!positiveRuns || positiveRuns.length === 0) {
    return { blocked: false, matchedRuns: 0, exactRatio: 1 }
  }
  let matchedUnits = 0
  let exactHits = 0
  for (const rawRun of positiveRuns) {
    const r = rawRun.toLowerCase()
    if (lower.includes(r)) {
      matchedUnits += 1
      exactHits += 1
      continue
    }
    const isCjkRun = [...r].every((ch) => isCjkCode(ch.charCodeAt(0)))
    if (!isCjkRun || r.length <= 4) {
      if (strict) return { blocked: true, matchedRuns: 0, exactRatio: 0 }
      continue
    }
    const totalBg = r.length - 1
    let bgHits = 0
    for (let k = 0; k < totalBg; k++) {
      if (lower.includes(r.slice(k, k + 2))) bgHits++
    }
    const minBg = strict ? Math.ceil(totalBg * 0.75) : Math.max(2, Math.ceil(totalBg * 0.6))
    if (bgHits >= minBg) {
      matchedUnits += bgHits / totalBg
    } else if (strict) {
      return { blocked: true, matchedRuns: 0, exactRatio: 0 }
    }
  }

  const ratio = matchedUnits / positiveRuns.length
  if (strict) {
    if (matchedUnits < positiveRuns.length * 0.75) return { blocked: true, matchedRuns: 0, exactRatio: 0 }
  } else if (matchedUnits === 0 || (positiveRuns.length >= 2 && ratio < 0.5)) {
    return { blocked: true, matchedRuns: 0, exactRatio: 0 }
  }

  return {
    blocked: false,
    matchedRuns: exactHits,
    exactRatio: Math.min(1, ratio),
  }
}

function getDeliveryMids(row) {
  if (!row.meta_json?.includes('"_deliveryMids"')) return null
  const links = parseMetaSafe(row.meta_json)._deliveryMids
  return Array.isArray(links) && links.length ? links : null
}

function createMirrorDeduper() {
  const bySig = new Map()
  return (r) => {
    if (getDeliveryMids(r)) return true
    const sh = isStr(r.stripped_hash) && r.stripped_hash
      ? r.stripped_hash
      : computeUtteranceStrippedHash(r.speaker, r.body, r.role)
    const nh = isStr(r.norm_hash) && r.norm_hash
      ? r.norm_hash
      : computeUtteranceNormHash(r.speaker, r.body, r.role)
    const keyHash = sh || nh
    if (!keyHash) return true
    const spk = normalizeSpeaker(r.speaker, r.role)
    const sig = `${spk}\u0000${keyHash}`
    const ts = Number(r.ts) || 0
    const mids = getRowMids(r)
    const kind = String(r.kind ?? '')
    const prevList = bySig.get(sig)
    if (prevList) {
      for (const p of prevList) {
        if (mids.length > 0 && p.mids.length > 0) {
          if (!hasDistinctExplicitMids(mids, p.mids)) return false
          continue
        }
        if (!isCrossSourceMirrorPair(spk, r, p)) continue
        if (p.paired) continue
        let inWindow = false
        if (kind === 'heard' && p.kind !== 'heard') {
          inWindow = ts >= p.ts - HEARD_MIRROR_BEFORE_MS && ts <= p.ts + HEARD_MIRROR_AFTER_MS
        } else if (p.kind === 'heard' && kind !== 'heard') {
          inWindow = p.ts >= ts - HEARD_MIRROR_BEFORE_MS && p.ts <= ts + HEARD_MIRROR_AFTER_MS
        } else {
          inWindow = Math.abs(ts - p.ts) <= DEDUP_WINDOW_MS
        }
        if (inWindow) {
          p.paired = true
          return false
        }
      }
      prevList.push({ ts, mids, kind, fact_id: r.fact_id, channel: r.channel, paired: false })
    } else {
      if (bySig.size > 4096) bySig.delete(bySig.keys().next().value)
      bySig.set(sig, [{ ts, mids, kind, fact_id: r.fact_id, channel: r.channel, paired: false }])
    }
    return true
  }
}

// 只读 SQL 展开整段历史。只有同一受众看得到对应的全部气泡时才省去原段。
function coveredByVisibleDelivery(db, row, audience, liveTomb, excluded) {
  const links = getDeliveryMids(row)
  if (!links) return false
  const lookup = db.prepare('SELECT f.* ' + CANONICAL_REF_FROM)
  let text = ''
  for (const mid of links) {
    const part = lookup.get(mid)
    if (!part || part.channel !== row.channel || part.speaker !== row.speaker || excluded?.has(part.fact_id)) return false
    if (!isFactAllowedForAudience(part.readers_json, part.tombstoned, audience, liveTomb, part.fact_id, part.ref_id, part.body, part.meta_json)) return false
    text += part.body
  }
  return text.replace(/\s+/g, '').includes(row.body.replace(/\s+/g, ''))
}

function dedupeCrossSourceMirrors(rows, anchor) {
  if (rows.length <= 1) return rows
  const accept = createMirrorDeduper()
  const kept = rows.filter(accept)
  const linked = kept.filter(getDeliveryMids)
  if (!linked.length) return kept
  const bubbles = new Map()
  for (const r of kept) {
    for (const id of getRowMids(r)) bubbles.set(id, r)
  }
  const covered = new Set()
  for (const para of linked) {
    const text = para.body.replace(/\s+/g, '')
    for (const id of getDeliveryMids(para)) {
      const part = bubbles.get(id)
      if (!part || part === para || part.channel !== para.channel || part.speaker !== para.speaker) continue
      const fragment = part.body.replace(/\s+/g, '')
      if (text.includes(fragment)) covered.add(part)
      else if (fragment.includes(text)) covered.add(para)
    }
  }
  return kept.filter(r => r === anchor || !covered.has(r))
}

/**
 * 主人和她私下说的（受众 owner-only 用）。光看读者不够：两份记录合并时读者取交集，群里的话也可能只剩主人和她。
 * 桌面那个频道里还有她和维护助手的来往，所以只认主人说的。没列出来的频道不算。
 * QQ 私聊有的库记成 qq:private，有的后面带着主人的号；qq:private:h 开头的是来客。
 */
const BETWEEN_US = "(((f.channel IN ('qq:private', 'telegram:owner') OR (f.channel LIKE 'qq:private:%' AND f.channel NOT LIKE 'qq:private:h%')) AND f.speaker IN ('owner', 'fish')) OR (f.channel = 'claude:desk' AND f.speaker = 'owner'))"

function buildFilterClauses(opts, tzOffsetMin, rolloverHour) {
  const clauses = ['audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1']
  const params = []
  if (opts?.audience?.mode === 'owner-only') clauses.push(BETWEEN_US)

  const sinceMs = dayBoundMs(opts?.since, false, tzOffsetMin, rolloverHour)
  if (sinceMs !== null) {
    clauses.push('f.ts >= ?')
    params.push(sinceMs)
  }
  const untilMs = dayBoundMs(opts?.until, true, tzOffsetMin, rolloverHour)
  if (untilMs !== null) {
    clauses.push('f.ts <= ?')
    params.push(untilMs)
  }
  if (isStr(opts?.speaker) && opts.speaker.trim()) {
    clauses.push('f.speaker = ?')
    params.push(normalizeSpeaker(opts.speaker.trim()))
  }
  if (isStr(opts?.channel) && opts.channel.trim()) {
    const ch = opts.channel.trim()
    if (ch === 'qq:private') {
      clauses.push("(f.channel = 'qq:private' OR f.channel LIKE 'qq:private:%')")
    } else {
      clauses.push('f.channel = ?')
      params.push(ch)
    }
  }
  if (isStr(opts?.kind) && opts.kind.trim()) {
    clauses.push('f.kind = ?')
    params.push(opts.kind.trim())
  }
  if (isStr(opts?.topic) && opts.topic.trim()) {
    clauses.push('f.topic = ?')
    params.push(opts.topic.trim())
  }
  if (opts?.includeUnfolded === false) {
    clauses.push('f.unfolded = 0')
  }
  return { whereSql: clauses.join(' AND '), params }
}

function findRelatedEvolutionState(db, parsed, audience, liveTomb) {
  if (!parsed || parsed.empty || !Array.isArray(parsed.positiveRuns) || parsed.positiveRuns.length === 0) {
    return null
  }
  if (!isObj(audience) || (audience.mode !== 'owner' && audience.mode !== 'single')) {
    return null
  }
  const matchesQuery = (blob) => {
    const chk = scoreRunIntegrity(blob, parsed.positiveRuns, parsed.negativeTerms, { strict: false })
    return !chk.blocked
  }

  const notesByFinalId = new Map()
  if (hasTable(db, 'notes')) {
    const allNotes = db.prepare(`
      SELECT note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant, readers_json
      FROM notes
    `).all()
    const noteMap = new Map(allNotes.map((n) => [String(n.note_id), n]))
    for (const n of allNotes) {
      if (!isFactAllowedForAudience(n.readers_json, 0, audience, liveTomb, String(n.note_id), '', `${n.title} ${n.summary}`)) {
        continue
      }
      if (!matchesQuery(`${n.title} ${n.summary}`)) continue
      const chain = [String(n.note_id)]
      const seen = new Set(chain)
      let cur = n
      for (let hop = 0; hop < 4 && cur.superseded_by; hop++) {
        const nextId = String(cur.superseded_by).trim()
        if (!nextId || seen.has(nextId)) break
        const nextRow = noteMap.get(nextId)
        if (!nextRow) break
        if (!isFactAllowedForAudience(nextRow.readers_json, 0, audience, liveTomb, String(nextRow.note_id), '', `${nextRow.title} ${nextRow.summary}`)) {
          break
        }
        seen.add(nextId)
        chain.push(nextId)
        cur = nextRow
      }
      const finalId = String(cur.note_id)
      const prev = notesByFinalId.get(finalId)
      if (!prev || chain.length > prev.rawChainLen) {
        notesByFinalId.set(finalId, {
          rawChainLen: chain.length,
          noteId: sanitizeVisibleId(finalId),
          status: String(cur.status),
          title: scrubDigitsPreservingHmac(String(cur.title), (m) => `h${safeHex12(m)}`),
          summary: scrubDigitsPreservingHmac(String(cur.summary || ''), (m) => `h${safeHex12(m)}`),
          dueDay: String(cur.due_day || ''),
          dormant: Number(cur.dormant) === 1,
          chain: chain.map((id) => sanitizeVisibleId(id)),
          updatedTs: Number(cur.updated_ts || 0),
        })
      }
    }
  }

  const beliefsByFinalId = new Map()
  if (hasTable(db, 'beliefs')) {
    const allBeliefs = db.prepare(`
      SELECT belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body, readers_json, tombstoned
      FROM beliefs
      WHERE tombstoned = 0
    `).all()
    const beliefMap = new Map(allBeliefs.map((b) => [String(b.belief_id), b]))
    for (const b of allBeliefs) {
      if (!isFactAllowedForAudience(b.readers_json, b.tombstoned, audience, liveTomb, String(b.belief_id), '', String(b.body))) {
        continue
      }
      if (!matchesQuery(`${b.topic} ${b.body}`)) continue
      const chain = [String(b.belief_id)]
      const seen = new Set(chain)
      let cur = b
      for (let hop = 0; hop < 4 && cur.superseded_by; hop++) {
        const nextId = String(cur.superseded_by).trim()
        if (!nextId || seen.has(nextId)) break
        const nextRow = beliefMap.get(nextId)
        if (!nextRow || Number(nextRow.tombstoned) !== 0) break
        if (!isFactAllowedForAudience(nextRow.readers_json, nextRow.tombstoned, audience, liveTomb, String(nextRow.belief_id), '', String(nextRow.body))) {
          break
        }
        seen.add(nextId)
        chain.push(nextId)
        cur = nextRow
      }
      const finalId = String(cur.belief_id)
      const prev = beliefsByFinalId.get(finalId)
      if (!prev || chain.length > prev.rawChainLen) {
        beliefsByFinalId.set(finalId, {
          rawChainLen: chain.length,
          beliefId: sanitizeVisibleId(finalId),
          topic: String(cur.topic || ''),
          verdict: String(cur.verdict || ''),
          subject: sanitizeVisibleSpeaker(cur.subject || '', 'user'),
          dayKey: String(cur.day_key || ''),
          body: scrubDigitsPreservingHmac(String(cur.body), (m) => `h${safeHex12(m)}`),
          chain: chain.map((id) => sanitizeVisibleId(id)),
          ts: Number(cur.ts || 0),
        })
      }
    }
  }

  const notes = [...notesByFinalId.values()]
    .sort((a, b) => b.updatedTs - a.updatedTs)
    .slice(0, 3)
    .map(({ rawChainLen, ...rest }) => rest)
  const beliefs = [...beliefsByFinalId.values()]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 3)
    .map(({ rawChainLen, ...rest }) => rest)

  if (notes.length === 0 && beliefs.length === 0) return null

  const footerLines = ['关联便条与判断演进：']
  for (const n of notes) {
    const tags = [n.noteId, n.status, n.dueDay ? `due:${n.dueDay}` : '', n.dormant ? '静置' : ''].filter(Boolean).join(' · ')
    const chainText = n.chain.length > 1 ? `（演进：${n.chain.join(' → ')}）` : ''
    footerLines.push(`- [便条 ${tags}] ${n.title}${n.summary ? `｜${n.summary}` : ''}${chainText}`)
  }
  for (const b of beliefs) {
    const tags = [b.beliefId, b.topic ? `#${b.topic}` : '', b.verdict || '', b.dayKey].filter(Boolean).join(' · ')
    const chainText = b.chain.length > 1 ? `（演进：${b.chain.join(' → ')}）` : ''
    footerLines.push(`- [判断 ${tags}] ${b.body}${chainText}`)
  }

  return {
    relatedState: { notes, beliefs },
    footerText: footerLines.join('\n'),
  }
}

const textOf = (row) => row.body + (row.topic ? ' ' + row.topic : '')
const hasNegative = (row, negativeTerms) => {
  if (negativeTerms.length === 0) return false
  const lower = textOf(row).toLowerCase()
  return negativeTerms.some((neg) => neg && lower.includes(neg))
}

/** 关键词查询：每个词都要基本完整地出现，分数是 bm25 乘上字面命中的加成。 */
function rankKeywords(rows, parsed) {
  const ranked = []
  for (const row of rows) {
    const check = scoreRunIntegrity(textOf(row), parsed.positiveRuns, parsed.negativeTerms, { strict: false })
    if (check.blocked) continue
    ranked.push({ row, score: Math.max(0.01, -Number(row.bm25_raw || 0)) * (1 + 0.5 * check.exactRatio), coverage: Math.round(check.exactRatio * 100) })
  }
  return ranked
}

/**
 * 名字更长的别人：问句里写着他的名字，names 里有一个只是这个名字的一截，而他不在 known 里。
 * 只要问的人看得见他说过话的，看不见的人不能影响翻出来的。有哪些说话人是顺着索引一个一个跳着取的，不用把每一行都看一遍。
 */
function longerNamed(db, asked, names, known) {
  const text = asked.toLowerCase()
  const all = db.prepare(`WITH RECURSIVE s(who) AS (
    SELECT min(speaker) FROM facts
    UNION ALL SELECT (SELECT min(f.speaker) FROM facts f WHERE f.speaker > s.who) FROM s WHERE s.who IS NOT NULL
  ) SELECT who FROM s WHERE who IS NOT NULL`).all().map((r) => String(r.who))
  const longer = (who) => namesIn(text, who).some((long) => names.some((name) => long !== name && long.includes(name)))
  const seen = db.prepare(`SELECT 1 AS hit FROM facts f WHERE f.speaker = ?
    AND audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1 ORDER BY f.ts DESC LIMIT 1`)
  return all.filter((who) => !known.has(who) && longer(who) && seen.get(who))
}

/** 数一个人说过多少行，最多数到这么多：每一行都要判一次受众，主人说过几万句时全数一遍要一百多毫秒。 */
const SPOKEN_COUNT_CAP = 5000

/**
 * 整句提问（算法见 fact-rank.mjs）。一条原话几乎不可能含有大半个问句，所以只看对上的词有多少分量，不按比例拦掉。
 *
 * 先只取看得见的行号，数清每个词在看得见的行里出现几次，再决定哪几行列出来。
 * 词频要是按整张表数，群里的人问一句，翻出来的条数会随着别人私聊里有没有那个词变。
 * 排除词跟着写进第一句：留到取完正文再筛，带着排除词的行会先把名额占满。
 */
function searchQuestion(db, plan, parsed, { select, joinCond, whereSql, params, fetchCap, asker }) {
  const visible = db.prepare(`SELECT f.rowid AS n, f.ts AS ts, f.speaker AS speaker FROM facts_fts JOIN facts f ON ${joinCond} WHERE facts_fts MATCH ? AND ${whereSql}`)
  const containing = db.prepare(ftsUsesRowid(db)
    ? 'SELECT rowid AS n FROM facts_fts WHERE facts_fts MATCH ?'
    : `SELECT f.rowid AS n FROM facts_fts JOIN facts f ON ${joinCond} WHERE facts_fts MATCH ?`)
  const units = []
  const df = []
  const found = new Map()
  const collect = (more) => {
    if (more.length === 0) return
    for (const r of visible.all(`(${more.map(unitFts).join(' OR ')})${parsed.notFts}`, ...params)) {
      if (!found.has(r.n)) found.set(r.n, { n: r.n, ts: Number(r.ts), speaker: String(r.speaker), at: [] })
    }
    for (const unit of more) {
      const i = units.push(unit) - 1
      df.push(0)
      for (const r of containing.all(unitFts(unit))) {
        const hit = found.get(r.n)
        if (hit) { hit.at.push(i); df[i]++ }
      }
    }
  }
  collect(plan.units)
  collect(uncovered(plan, new Map(units.map((u, i) => [u.key, df[i]]))))

  const total = Number(db.prepare('SELECT max(rowid) AS n FROM facts').get()?.n ?? 0)
  const candidates = [...found.values()]
  // 问的是谁的事，要在挑出 fetchCap 条之前认：库一大，光是别人说的就能把名额占满，他自己说的一条都进不来
  const speakers = [...new Set(candidates.map((hit) => hit.speaker))]
  let subject = subjectOf(parsed.asked, speakers, asker)
  // 点到名了，再看有没有名字更长、只是没翻到他的话的人：漏了小林子，「小林子喝什么」就会当成在问小林
  if (subject?.names.length > 0) subject = subjectOf(parsed.asked, speakers, asker, longerNamed(db, parsed.asked, subject.names, new Set(speakers)))
  const names = subject?.names ?? []
  const nameIn = (row) => subject?.who.get(row.speaker) ?? ''
  const topicRuns = cutNames(plan.runs, names, subject?.words)
  const parts = nameParts(units, topicRuns, names)
  // 存的原话里没有说话人的名字，名字在 speaker 那一栏：这个人说的每一行都算写着自己的名字。
  // 他一共说过多少行：不多就真数；数到上限还没完，就拿翻到的里面他占几成来估（库大时翻到的也多，估得准）
  const countSpoken = db.prepare(`SELECT count(*) AS n FROM (SELECT 1 FROM facts f WHERE f.speaker = ? AND ${whereSql} LIMIT ${SPOKEN_COUNT_CAP})`)
  const counts = [...(subject?.who ?? [])].map(([speaker, name]) => (name ? Number(countSpoken.get(speaker, ...params).n) : 0))
  const spoken = Math.max(counts.reduce((a, n) => a + n, 0), counts.includes(SPOKEN_COUNT_CAP) ? total * candidates.filter(nameIn).length / candidates.length : 0)
  const weights = without(weighUnits(units, df.map((d, i) => (parts[i] === 'name' ? d + spoken : d)), total), parts.map((p) => p === 'edge'))
  // 对没对上要看问的那件事：光对上名字不算
  const topic = without(weights, parts.map(Boolean))
  // 每个名字由哪几个单位拼成，一行里全有就算提到了他。这时还没取正文，不能直接在正文里找
  const nameUnits = names
    .map((name) => units.flatMap((u, i) => (parts[i] === 'name' && u.key.length > 1 && name.includes(u.key) ? [i] : [])))
    .filter((at) => at.length > 0)
  for (const hit of candidates) {
    Object.assign(hit, judge(hit.at, topic), { about: 1 })
    if (!subject) continue
    const has = new Set(hit.at)
    const mentioned = nameUnits.some((at) => at.every((i) => has.has(i)))
    if (!subject.who.has(hit.speaker)) hit.about = names.length === 0 ? NOT_ASKER : mentioned ? MENTIONED : NOT_NAMED
    const name = nameIn(hit)
    hit.share = hit.about * judge(units.flatMap((u, i) => (has.has(i) || (parts[i] === 'name' && name.includes(u.key)) ? [i] : [])), weights).share
    // 只提到名字的也列出来，标成只对上一部分：问「小林去哪了」，答的可能是「小林出差了」
    hit.relevant ||= mentioned
    // 说「我」的不在这里降：她照抄主人的问句时，「我」是主人，那句对全了就是对全了
    hit.whole &&= hit.about !== NOT_NAMED
  }
  candidates.sort((a, b) => b.share - a.share || b.ts - a.ts || b.n - a.n)
  const picked = new Map(candidates.slice(0, fetchCap).map((hit) => [hit.n, hit]))
  const loaded = new Map()
  // 取正文时再核一遍可见范围：上面几句之间别的进程可能写过库，同一个行号这时也许已经是主人私聊里的话
  const rowStmt = db.prepare(`SELECT ${select}, 0.0 AS bm25_raw FROM facts f WHERE f.rowid IN (SELECT value FROM json_each(?)) AND ${whereSql}`)
  for (const row of rowStmt.all(JSON.stringify([...picked.keys()]), ...params)) loaded.set(row.row_no, row)
  const rows = dedupeCrossSourceMirrors([...picked.keys()].map((n) => loaded.get(n)).filter((row) => row && !hasNegative(row, parsed.negativeTerms)))

  const near = rows.slice(0, RANK_ROWS)
  const own = scoreOwn(near.map((row) => (nameIn(row) ? { ...row, body: `${nameIn(row)} ${row.body}` } : row)), weights)
  const entries = near.map((row, i) => {
    const hit = picked.get(row.row_no)
    const check = scoreRunIntegrity(textOf(row), topicRuns, [], { strict: false })
    return {
      row, id: Number(row.row_no), channel: String(row.channel), ts: hit.ts, tf: own[i].tf,
      // 问「我」的：别人的长回答不光自己打折，给前后句子加的分也要跟着少
      base: own[i].own * (1 + 0.5 * check.exactRatio) * (hit.about === NOT_ASKER ? NOT_ASKER : 1),
      share: hit.share, relevant: hit.relevant, whole: hit.whole,
    }
  })
  // 挨不挨着也只看问的人看得见的行：按整张表算，排名会随着中间有没有别人的私聊变
  const nextStmt = db.prepare(`SELECT f.rowid AS n FROM facts f WHERE f.channel = ? AND f.ts >= ? AND NOT (f.ts = ? AND f.rowid <= ?)
    AND audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1 ORDER BY f.ts ASC, f.rowid ASC LIMIT 1`)
  addContext(entries, weights, (a, b) => Number(nextStmt.get(a.channel, a.ts, a.ts, a.id)?.n) === b.id)
  const out = ({ row, ts, share, whole }, score) => ({ row, ts, share, score, coverage: Math.round(share * 100), partial: !whole })
  const ranked = entries.filter((e) => e.relevant).map((e) => out(e, e.score * picked.get(e.id).about))
  if (plan.latest) preferLatest(ranked)
  else if (plan.still && subject) liftLatest(ranked, (r) => subject.who.has(String(r.row.speaker)))
  // 没细算的尾巴接在后面，彼此按对上的分量排，一样的新的在前
  const floor = ranked.reduce((m, r) => Math.min(m, r.score), 1)
  const tail = rows.slice(RANK_ROWS).map((row) => ({ ...picked.get(row.row_no), row })).filter((hit) => hit.relevant)
  for (const hit of tail) ranked.push(out(hit, floor * 0.99 * hit.share / tail[0].share))
  return { ranked, weights, truncated: candidates.length > fetchCap && candidates[fetchCap].relevant }
}

/**
 * 原语一：context_search —— 受众隔离的 FTS5 全文/短语/过滤检索与 around 前后文展开（输出零真号）。
 * keywords: true 表示 query 是程序拼好的关键词，里面有「谁」「哪」也不当成提问。
 */
export function searchFacts(db, opts = {}) {
  return withSqliteBusyRetry(() => {
    const audience = opts?.audience ?? { mode: 'closed' }
    const liveTomb = opts?.tombstones ?? null
    const tzOffsetMin = tzOf(db, opts)
    const rolloverHour = typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR
    const limit = Math.max(1, Math.min(30, Number(opts?.limit) || 8))
    const offset = Math.max(0, Math.trunc(Number(opts?.offset) || 0))
    const excerptChars = Math.max(60, Math.min(800, Number(opts?.excerptChars) || 220))
    const annotate = typeof opts?.annotate === 'function' ? opts.annotate : null

    const extraExcluded = buildLiveTombMirrorExcludedSet(db, liveTomb)
    bindAudienceFunction(db, audience, liveTomb, extraExcluded)

    const hasNormCol = hasColumn(db, 'facts', 'norm_hash')
    const hasStrippedCol = hasColumn(db, 'facts', 'stripped_hash')
    const normSel = hasNormCol ? 'f.norm_hash' : "'' AS norm_hash"
    const strippedSel = hasStrippedCol ? 'f.stripped_hash' : "'' AS stripped_hash"

    if (isStr(opts?.aroundRef) && opts.aroundRef.trim() !== '') {
      const targetRef = opts.aroundRef.trim()
      const span = Math.max(1, Math.min(20, Number(opts?.aroundWindow) || 5))
      const hasFactRefs = hasTable(db, 'fact_refs')
      const anchorWhereRef = hasFactRefs
        ? `(f.ref_id = ? OR f.fact_id = ? OR f.fact_id IN (SELECT f.fact_id ${CANONICAL_REF_FROM}))`
        : '(f.ref_id = ? OR f.fact_id = ?)'
      const anchorParams = hasFactRefs ? [targetRef, targetRef, targetRef] : [targetRef, targetRef]
      const anchor = db.prepare(`
        SELECT f.rowid, f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json, f.readers_json,
               ${normSel}, ${strippedSel}
        FROM facts f
        WHERE ${anchorWhereRef}
          AND audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1
        ORDER BY f.ts DESC, f.rowid DESC
        LIMIT 1
      `).get(...anchorParams)

      if (!anchor) {
        const safeTarget = sanitizeVisibleId(targetRef)
        return {
          ok: true,
          mode: 'around',
          totalMatched: 0,
          items: [],
          text: `当前可见范围内没找到编号 ${safeTarget}。`,
        }
      }

      // R5：严格按 (ts, rowid) 时间先后顺序取同通道邻居，且 legacy un-hashed 'qq:private' 按 readers_json 隔离
      const isLegacyPrivate = String(anchor.channel) === 'qq:private'
      const privClause = isLegacyPrivate ? ' AND f.readers_json = ?' : ''
      const beforeParams = isLegacyPrivate
        ? [anchor.channel, anchor.readers_json, anchor.ts, anchor.ts, anchor.rowid, span]
        : [anchor.channel, anchor.ts, anchor.ts, anchor.rowid, span]
      const afterParams = isLegacyPrivate
        ? [anchor.channel, anchor.readers_json, anchor.ts, anchor.ts, anchor.rowid, span]
        : [anchor.channel, anchor.ts, anchor.ts, anchor.rowid, span]

      const beforeRows = db.prepare(`
        SELECT f.rowid, f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json,
               ${normSel}, ${strippedSel}
        FROM facts f
        WHERE f.channel = ?${privClause}
          AND (f.ts < ? OR (f.ts = ? AND f.rowid < ?))
          AND audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1
        ORDER BY f.ts DESC, f.rowid DESC
        LIMIT ?
      `).all(...beforeParams).reverse()

      const afterRows = db.prepare(`
        SELECT f.rowid, f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json,
               ${normSel}, ${strippedSel}
        FROM facts f
        WHERE f.channel = ?${privClause}
          AND (f.ts > ? OR (f.ts = ? AND f.rowid > ?))
          AND audience_ok(f.fact_id, f.ref_id, f.readers_json, f.tombstoned, f.body, f.meta_json) = 1
        ORDER BY f.ts ASC, f.rowid ASC
        LIMIT ?
      `).all(...afterParams)

      const combined = dedupeCrossSourceMirrors([...beforeRows, anchor, ...afterRows], anchor)
      const anchorVis = sanitizeVisibleFactFields({
        factId: anchor.fact_id,
        refId: anchor.ref_id,
        channel: anchor.channel,
        speaker: anchor.speaker,
        role: anchor.role,
      })
      const items = combined.map((row) => {
        const rawBody = String(row.body)
        const shown = annotate ? annotate(rawBody, row.ts) : rawBody
        const vis = sanitizeVisibleFactFields({
          factId: row.fact_id,
          refId: row.ref_id,
          channel: row.channel,
          speaker: row.speaker,
          role: row.role,
        })
        return {
          factId: vis.factId,
          refId: vis.refId,
          seq: Number(row.seq),
          ts: Number(row.ts),
          dayKey: String(row.day_key),
          channel: vis.channel,
          speaker: vis.speaker,
          kind: String(row.kind),
          topic: sanitizeVisibleTopic(row.topic),
          unfolded: Number(row.unfolded) === 1,
          isAnchor: row.fact_id === anchor.fact_id,
          excerpt: shown.slice(0, excerptChars * 2),
        }
      })
      const lines = [
        `围绕 ${anchorVis.refId}（${anchor.day_key} · ${anchorVis.channel}）的前后 ${items.length} 条原话：`,
        ...items.map((it) => `${it.isAnchor ? '▶ ' : '  '}[${it.dayKey} · ${it.speaker}${it.topic ? ` · #${it.topic}` : ''} · ${it.refId}] ${it.excerpt}`),
      ]
      return {
        ok: true,
        mode: 'around',
        totalMatched: items.length,
        items,
        text: lines.join('\n'),
      }
    }

    const parsed = parseFactQuery(opts?.query)
    const { whereSql, params } = buildFilterClauses(opts, tzOffsetMin, rolloverHour)
    const fetchCap = Math.min(20000, Math.max(1000, (offset + limit) * 4))
    const joinCond = ftsUsesRowid(db) ? 'f.rowid = facts_fts.rowid' : 'f.fact_id = facts_fts.fact_id'

    const select = `f.rowid AS row_no, f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker,
               f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json,
               ${normSel}, ${strippedSel}`
    const plan = parsed.empty || opts?.keywords === true ? null : planQuestion(parsed.asked, parsed.positiveRuns, parsed.lone)
    let scored
    let truncated
    let weights = null
    if (plan) {
      const result = searchQuestion(db, plan, parsed, { select, joinCond, whereSql, params, fetchCap, asker: isStr(opts?.asker) ? normalizeSpeaker(opts.asker) : '' })
      scored = result.ranked
      truncated = result.truncated
      weights = result.weights
    } else if (!parsed.empty) {
      const candidateRows = db.prepare(`
        SELECT ${select},
               bm25(facts_fts) AS bm25_raw
        FROM facts_fts
        JOIN facts f ON ${joinCond}
        WHERE facts_fts MATCH ? AND ${whereSql}
        ORDER BY bm25(facts_fts) ASC, f.ts DESC
        LIMIT ?
      `).all(parsed.ftsQuery, ...params, fetchCap)
      scored = rankKeywords(dedupeCrossSourceMirrors(candidateRows), parsed)
      truncated = candidateRows.length >= fetchCap
    } else {
      const hasFilter = Boolean(opts?.since || opts?.until || opts?.speaker || opts?.channel || opts?.kind || opts?.topic)
      if (!hasFilter) {
        return { ok: true, mode: 'search', totalMatched: 0, items: [], text: '请提供要检索的关键词或筛选条件（如 since / until / speaker / topic / aroundRef）。' }
      }
      const candidateRows = db.prepare(`
        SELECT ${select},
               0.0 AS bm25_raw
        FROM facts f
        WHERE ${whereSql}
        ORDER BY f.ts DESC, f.seq DESC
        LIMIT ?
      `).all(...params, fetchCap)
      scored = dedupeCrossSourceMirrors(candidateRows).filter((row) => !hasNegative(row, parsed.negativeTerms)).map((row) => ({ row, score: 0.01 * 1.5, coverage: 100 }))
      truncated = candidateRows.length >= fetchCap
    }

    for (const r of scored) r.score = Number(r.score.toFixed(4))
    scored.sort((a, b) => b.score - a.score || Number(b.row.ts) - Number(a.row.ts) || Number(b.row.seq) - Number(a.row.seq))
    const totalMatched = scored.length
    const page = scored.slice(offset, offset + limit)

    const items = page.map(({ row, score, coverage, partial }) => {
      const excerptRaw = buildExcerpt(row.body, parsed.positiveRuns, excerptChars, weights)
      const excerpt = annotate ? annotate(excerptRaw, row.ts) : excerptRaw
      const meta = parseMetaSafe(row.meta_json)
      const vis = sanitizeVisibleFactFields({
        factId: row.fact_id,
        refId: row.ref_id,
        channel: row.channel,
        speaker: row.speaker,
        role: row.role,
      })
      return {
        factId: vis.factId,
        refId: vis.refId,
        seq: Number(row.seq),
        ts: Number(row.ts),
        dayKey: String(row.day_key),
        channel: vis.channel,
        speaker: vis.speaker,
        kind: String(row.kind),
        topic: sanitizeVisibleTopic(row.topic),
        unfolded: Number(row.unfolded) === 1,
        verdict: isStr(meta.verdict) ? meta.verdict : null,
        score,
        coverage,
        ...(partial ? { partial: true } : {}),
        excerpt,
      }
    })

    // A3：关键词检索附加受众允许的关联便条与判断演进链（绝不隐藏任何 raw facts 命中）
    const evolution = !parsed.empty ? findRelatedEvolutionState(db, parsed, audience, liveTomb) : null

    if (items.length === 0) {
      const baseEmpty = '当前可见范围内没有翻到符合条件的记录（未列出不等于从未发生）。'
      const out = {
        ok: true,
        mode: 'search',
        totalMatched: 0,
        truncated,
        items: [],
        text: evolution ? `${baseEmpty}\n\n${evolution.footerText}` : baseEmpty,
      }
      if (evolution) out.relatedState = evolution.relatedState
      return out
    }

    const count = `${totalMatched}${truncated ? '+' : ''} 条`
    const shown = `显示 ${offset + 1}–${offset + items.length}`
    // 一条整句对上的都没有，多半是没说过，别让人以为翻到了
    const head = scored.every((r) => r.partial)
      ? `当前可见范围内没有整句对上的，有 ${count}只对上一部分，说的可能是别的事（${shown}）：`
      : `当前可见范围内命中 ${count}（${shown}）：`
    const lines = items.map((it) => {
      const tags = [
        it.dayKey,
        it.speaker,
        it.kind,
        it.topic ? `#${it.topic}` : '',
        it.verdict ? `verdict:${it.verdict}` : '',
        it.unfolded ? '近期未折' : '',
        it.partial ? '只对上一部分' : '',
      ].filter(Boolean).join(' · ')
      return `- [${tags}] ${it.excerpt}（${it.refId}）`
    })

    const bodyText = [head, ...lines].join('\n')
    const out = {
      ok: true,
      mode: 'search',
      totalMatched,
      truncated,
      items,
      text: evolution ? `${bodyText}\n\n${evolution.footerText}` : bodyText,
    }
    if (evolution) out.relatedState = evolution.relatedState
    return out
  })
}

/** 问法、泛泛的说法和说今天昨天的词：答的那句里多半没有，不要求它有。 */
const ASKING_WORDS = [
  ...QUESTION_WORDS, '时候', '事情', '那件事', '这件事', '的事', '那件', '这件', '那个', '这个', '一下', '过来', '没有', '今天', '昨天', '前天', '最近', '现在', '目前',
].sort((a, b) => b.length - a.length)
/** 单个的字：语气词、代词去掉就行；别的也不要求它有，可它常和旁边的字是一个词（上海、没收、小说），去掉以后要看一眼。 */
const ASKED_BARE = new Set(Array.from('的吗呢吧啊呀嘛啦我你他她它们谁'))
const ASKED_SOFT = new Set([...WEAK_CHARS, ...'没几说聊讲提问写看'].filter((ch) => !ASKED_BARE.has(ch)))
/** 开头是这些字，多半和后面是一个词；去、在、和、给开头的多半不是。 */
const ASKED_LEAD = new Set(Array.from('上下里来没几会能过了着说讲提问写看'))
const ASKED_PART_RE = /[a-z0-9][a-z0-9_-]*|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|(?:(?![a-z0-9\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])[\p{L}\p{N}\p{M}])+/gu

/**
 * 问的是什么：去掉问法和虚词，剩下的中文片段、英文词、别的文字（假名这些，库里没有索引）。
 * pairs 是每个片段要连着出现的两个字，有一组就行：「上海」去掉「上」只剩「海」，得找「上海」，不然「海边」也算了。
 */
function askedParts(asked) {
  let s = String(asked ?? '').toLowerCase()
  for (const w of ASKING_WORDS) s = s.split(w).join(' ')
  const runs = []
  const pairs = []
  const words = []
  const others = []
  for (const [part] of s.matchAll(ASKED_PART_RE)) {
    if (isAsciiAlnum(part.charCodeAt(0))) { words.push(part.replace(/[-_]+$/, '')); continue }
    if (!isCjkCode(part.charCodeAt(0))) { others.push(part); continue }
    for (let i = 0, j = 0; i < part.length; i = j + 1) {
      for (j = i; j < part.length && !ASKED_BARE.has(part[j]) && !ASKED_SOFT.has(part[j]);) j++
      if (j === i) continue
      const run = part.slice(i, j)
      runs.push(run)
      if (i === 1 && ASKED_LEAD.has(part[0])) pairs.push([part.slice(0, 2)])
      if (run.length > 1) pairs.push([...run].slice(1).map((ch, k) => run[k] + ch))
      else {
        const glued = [i > 0 && ASKED_SOFT.has(part[i - 1]) && part.slice(i - 1, j), ASKED_SOFT.has(part[j]) && part.slice(i, j + 1)].filter(Boolean)
        if (glued.length > 0) pairs.push(glued)
      }
    }
  }
  const content = words.filter((w) => !EN_STOP_WORDS.has(w))
  // 全是虚词的照原样要：the who 也可能是乐队名
  return { runs, pairs, words: content.length + runs.length + others.length > 0 ? content : words, others }
}

/**
 * 照同样的条件，主人和她私下（私聊、桌面）有没有说过问的这件事。opts 和 searchFacts 一样，不用给 audience。
 * 只回有没有，不回是哪句、有几条。没给关键词的（按日期列、展开前后文）没有「相关」可言，不算。
 * 比 searchFacts 严：去掉问法和虚词，问的每个字都要在同一句里。少的那个常常就是人名，问「小林的生日」，「我的生日」不算。
 */
export function hasOwnerOnlyMatch(db, opts = {}) {
  const parsed = parseFactQuery(opts?.query)
  if (parsed.empty || (isStr(opts?.aroundRef) && opts.aroundRef.trim() !== '')) return false
  const asked = askedParts(parsed.asked)
  const need = [
    ...[...new Set(asked.runs.join(''))].map((ch) => unitFts({ kind: 'c', key: ch })),
    ...asked.words.map((w) => unitFts({ kind: 'w', forms: wordForms(w) })),
  ]
  if (need.length === 0) return false
  return withSqliteBusyRetry(() => {
    const liveTomb = opts?.tombstones ?? null
    const audience = { mode: 'owner-only' }
    bindAudienceFunction(db, audience, liveTomb, buildLiveTombMirrorExcludedSet(db, liveTomb))
    const rolloverHour = typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR
    const { whereSql, params } = buildFilterClauses({ ...opts, audience }, tzOf(db, opts), rolloverHour)
    const rows = db.prepare(`
      SELECT f.body, f.topic
      FROM facts_fts
      JOIN facts f ON ${ftsUsesRowid(db) ? 'f.rowid = facts_fts.rowid' : 'f.fact_id = facts_fts.fact_id'}
      WHERE facts_fts MATCH ? AND ${whereSql}
    `).iterate(need.join(' AND '), ...params)
    for (const row of rows) {
      if (hasNegative(row, parsed.negativeTerms)) continue
      const text = textOf(row).toLowerCase()
      // 字都在，还要有挨着的：「小区的树林」不是小林
      if (asked.pairs.every((any) => any.some((p) => text.includes(p))) && asked.others.every((w) => text.includes(w))) return true
    }
    return false
  })
}

/**
 * 辅助聚合函数（底层 API 兼容保留；模型可见输出统一脱敏）。
 */
export function aggregateFacts(db, opts = {}) {
  return withSqliteBusyRetry(() => {
    const mode = ['count', 'by_day', 'by_speaker', 'by_channel', 'by_topic', 'timeline'].includes(String(opts?.mode))
      ? String(opts.mode)
      : 'count'
    const audience = opts?.audience ?? { mode: 'closed' }
    const liveTomb = opts?.tombstones ?? null
    const tzOffsetMin = tzOf(db, opts)
    const rolloverHour = typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR
    const limit = Math.max(1, Math.min(100, Number(opts?.limit) || 30))
    const order = String(opts?.order || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC'

    const extraExcluded = buildLiveTombMirrorExcludedSet(db, liveTomb)
    bindAudienceFunction(db, audience, liveTomb, extraExcluded)
    const parsed = parseFactQuery(opts?.query)
    const { whereSql, params } = buildFilterClauses(opts, tzOffsetMin, rolloverHour)
    const joinCond = ftsUsesRowid(db) ? 'f.rowid = facts_fts.rowid' : 'f.fact_id = facts_fts.fact_id'
    const hasNormCol = hasColumn(db, 'facts', 'norm_hash')
    const hasStrippedCol = hasColumn(db, 'facts', 'stripped_hash')
    const normSel = hasNormCol ? 'f.norm_hash' : "'' AS norm_hash"
    const strippedSel = hasStrippedCol ? 'f.stripped_hash' : "'' AS stripped_hash"

    let rows = []
    if (!parsed.empty) {
      const sql = `
        SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker,
               f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json,
               ${normSel}, ${strippedSel}
        FROM facts_fts
        JOIN facts f ON ${joinCond}
        WHERE facts_fts MATCH ? AND ${whereSql}
        ORDER BY f.ts ${order}, f.seq ${order}
      `
      rows = db.prepare(sql).all(parsed.ftsQuery, ...params)
        .filter((r) => !scoreRunIntegrity(r.body + (r.topic ? ' ' + r.topic : ''), parsed.positiveRuns, parsed.negativeTerms, { strict: true }).blocked)
    } else {
      const sql = `
        SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker,
               f.role, f.kind, f.topic, f.body, f.unfolded, f.meta_json,
               ${normSel}, ${strippedSel}
        FROM facts f
        WHERE ${whereSql}
        ORDER BY f.ts ${order}, f.seq ${order}
      `
      rows = db.prepare(sql).all(...params)
    }

    rows = dedupeCrossSourceMirrors(rows)

    const days = new Set()
    const speakers = new Set()
    let firstDay = null
    let lastDay = null
    for (const r of rows) {
      const dk = String(r.day_key)
      const vis = sanitizeVisibleFactFields({
        factId: r.fact_id,
        refId: r.ref_id,
        channel: r.channel,
        speaker: r.speaker,
        role: r.role,
      })
      days.add(dk)
      speakers.add(vis.speaker)
      if (firstDay === null || dk < firstDay) firstDay = dk
      if (lastDay === null || dk > lastDay) lastDay = dk
    }

    const summary = {
      total: rows.length,
      distinctDays: days.size,
      distinctSpeakers: speakers.size,
      firstDay,
      lastDay,
    }

    if (rows.length === 0) {
      return {
        ok: true,
        mode,
        summary,
        buckets: [],
        items: [],
        text: '当前可见范围内未查到匹配记录（0 条；仅统计本轮可见且未撤回的已入库记录，不等于从未发生）。',
      }
    }

    if (mode === 'count') {
      return {
        ok: true,
        mode,
        summary,
        buckets: [],
        items: [],
        text: `当前可见范围统计：共 ${summary.total} 条匹配记录，横跨 ${summary.distinctDays} 天（${summary.firstDay} 至 ${summary.lastDay}），涉及 ${summary.distinctSpeakers} 位说话人。`,
      }
    }

    if (mode === 'timeline') {
      const sliced = rows.slice(0, limit)
      const items = sliced.map((r) => {
        const meta = parseMetaSafe(r.meta_json)
        const vis = sanitizeVisibleFactFields({
          factId: r.fact_id,
          refId: r.ref_id,
          channel: r.channel,
          speaker: r.speaker,
          role: r.role,
        })
        return {
          refId: vis.refId,
          dayKey: String(r.day_key),
          ts: Number(r.ts),
          speaker: vis.speaker,
          kind: String(r.kind),
          topic: String(r.topic || ''),
          verdict: isStr(meta.verdict) ? meta.verdict : null,
          snippet: buildExcerpt(r.body, parsed.positiveRuns, 100),
        }
      })
      const lines = [
        `当前可见范围时间线（共 ${rows.length} 条，${summary.firstDay} → ${summary.lastDay}，展示 ${items.length} 条）：`,
        ...items.map((it) => `- ${it.dayKey} · ${it.speaker}${it.topic ? ` [#${it.topic}]` : ''}${it.verdict ? ` (${it.verdict})` : ''}：${it.snippet}（${it.refId}）`),
      ]
      return { ok: true, mode, summary, buckets: [], items, text: lines.join('\n') }
    }

    const fieldOf = {
      by_day: (r) => String(r.day_key),
      by_speaker: (r) => sanitizeVisibleSpeaker(r.speaker, r.role),
      by_channel: (r) => sanitizeVisibleChannel(r.channel),
      by_topic: (r) => String(r.topic || '（未标话题）'),
    }[mode]

    const map = new Map()
    for (const r of rows) {
      const key = fieldOf(r)
      let b = map.get(key)
      if (!b) {
        b = { key, count: 0, firstDay: String(r.day_key), lastDay: String(r.day_key), sampleRefs: [] }
        map.set(key, b)
      }
      b.count++
      const dk = String(r.day_key)
      if (dk < b.firstDay) b.firstDay = dk
      if (dk > b.lastDay) b.lastDay = dk
      if (b.sampleRefs.length < 3) b.sampleRefs.push(sanitizeVisibleId(r.ref_id))
    }

    const buckets = [...map.values()]
    if (mode === 'by_day') {
      buckets.sort((a, b) => (order === 'DESC' ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key)))
    } else {
      buckets.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    }
    const shown = buckets.slice(0, limit)
    const lines = [
      `当前可见范围分组统计（${mode}，共 ${summary.total} 条 / ${buckets.length} 组）：`,
      ...shown.map((b) => `- ${b.key}：${b.count} 条（${b.firstDay === b.lastDay ? b.firstDay : `${b.firstDay}..${b.lastDay}`}，例：${b.sampleRefs.join(', ')}）`),
    ]

    return {
      ok: true,
      mode,
      summary,
      buckets: shown,
      items: [],
      text: lines.join('\n'),
    }
  })
}

function appendTurnFactsImpl(dbPath, payload = {}, opts = {}, retryCfg = {}) {
  if (!isStr(dbPath) || !dbPath.trim()) return { inserted: 0, notesUpserted: 0, beliefsUpserted: 0, marked: 0 }
  const facts = Array.isArray(payload?.facts) ? payload.facts : []
  const notes = Array.isArray(payload?.notes) ? payload.notes : []
  const beliefs = Array.isArray(payload?.beliefs) ? payload.beliefs : []
  const tomb = payload?.tombstones ?? null
  const hasTomb = isObj(tomb) && ((Array.isArray(tomb.ids) && tomb.ids.length > 0) || (tomb.ids instanceof Set && tomb.ids.size > 0) || (Array.isArray(tomb.markers) && tomb.markers.length > 0))
  if (facts.length === 0 && notes.length === 0 && beliefs.length === 0 && !hasTomb) {
    return { inserted: 0, notesUpserted: 0, beliefsUpserted: 0, marked: 0 }
  }
  const maxRetries = retryCfg.maxRetries ?? SYNC_MAX_RETRIES
  const maxSleepMs = retryCfg.maxSleepMs ?? 80
  const busyTimeoutMs = retryCfg.busyTimeoutMs ?? SYNC_BUSY_TIMEOUT_MS

  return withSqliteBusyRetry(() => {
    const db = openFactStore(dbPath, { readOnly: false, busyTimeoutMs, maxRetries, tzOffsetMin: opts?.tzOffsetMin ?? opts?.newDbTzOffsetMin })
    try {
      let inserted = 0
      let preTombstoned = 0
      let marked = 0
      let notesUpserted = 0
      let beliefsUpserted = 0

      if (facts.length <= INGEST_BATCH_SIZE) {
        db.exec('BEGIN IMMEDIATE')
        try {
          const tPre = hasTomb ? markTombstonedCore(db, tomb) : { marked: 0 }
          const fRes = facts.length > 0 ? ingestFactsCore(db, facts, opts) : { inserted: 0, preTombstoned: 0 }
          const nRes = notes.length > 0 ? ingestNotesCore(db, notes, opts) : { upserted: 0 }
          const bRes = beliefs.length > 0 ? ingestBeliefsCore(db, beliefs, opts) : { upserted: 0 }
          const tPost = hasTomb && (facts.length > 0 || beliefs.length > 0)
            ? markTombstonedCore(db, { ...tomb, forceRescan: Array.isArray(tomb.markers) && tomb.markers.length > 0 })
            : { marked: 0 }
          db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)').run('last_turn_sync_ts', String(Date.now()))
          db.exec('COMMIT')
          return {
            inserted: fRes.inserted,
            notesUpserted: nRes.upserted,
            beliefsUpserted: bRes.upserted,
            marked: tPre.marked + (fRes.preTombstoned ?? 0) + tPost.marked,
          }
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* */ }
          throw err
        }
      }

      if (hasTomb) {
        db.exec('BEGIN IMMEDIATE')
        try {
          marked += markTombstonedCore(db, tomb).marked
          db.exec('COMMIT')
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* */ }
          throw err
        }
      }
      for (let off = 0; off < facts.length; off += INGEST_BATCH_SIZE) {
        const slice = facts.slice(off, off + INGEST_BATCH_SIZE)
        db.exec('BEGIN IMMEDIATE')
        try {
          const fRes = ingestFactsCore(db, slice, opts)
          inserted += fRes.inserted
          preTombstoned += fRes.preTombstoned ?? 0
          db.exec('COMMIT')
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* */ }
          throw err
        }
      }
      db.exec('BEGIN IMMEDIATE')
      try {
        if (notes.length > 0) notesUpserted = ingestNotesCore(db, notes, opts).upserted
        if (beliefs.length > 0) beliefsUpserted = ingestBeliefsCore(db, beliefs, opts).upserted
        if (hasTomb) {
          marked += markTombstonedCore(db, { ...tomb, forceRescan: Array.isArray(tomb.markers) && tomb.markers.length > 0 }).marked
        }
        db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)').run('last_turn_sync_ts', String(Date.now()))
        db.exec('COMMIT')
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* */ }
        throw err
      }
      return { inserted, notesUpserted, beliefsUpserted, marked: marked + preTombstoned }
    } finally {
      try { db.close() } catch { /* */ }
    }
  }, maxRetries, maxSleepMs)
}

/**
 * 同步 WAL 增量入库（受 1000ms busy_timeout 与最多 2 次短重试上限保护，避免宿主线程长时间停顿）。
 */
export function appendTurnFacts(dbPath, payload = {}, opts = {}) {
  return appendTurnFactsImpl(dbPath, payload, opts, {
    busyTimeoutMs: SYNC_BUSY_TIMEOUT_MS,
    maxRetries: SYNC_MAX_RETRIES,
    maxSleepMs: 80,
  })
}

function repairShrunkReadersInDb(db) {
  const shrunk = db.prepare(`
    SELECT rowid, channel, speaker, kind
    FROM facts
    WHERE readers_json = '["fish"]'
      AND (
        channel LIKE 'qq:group:%'
        OR channel = 'claude:desk'
        OR (channel = 'qq:private' AND speaker = 'owner' AND kind != 'heard')
      )
  `).all()
  if (shrunk.length === 0) return 0
  const upd = db.prepare('UPDATE facts SET readers_json = ? WHERE rowid = ?')
  let repaired = 0
  for (let off = 0; off < shrunk.length; off += MIGRATION_CHUNK_SIZE) {
    const slice = shrunk.slice(off, off + MIGRATION_CHUNK_SIZE)
    withSqliteBusyRetry(() => {
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const r of slice) {
          const ch = String(r.channel ?? '').trim()
          if (ch.startsWith('qq:private:h')) continue
          let nextReaders = null
          if (ch.startsWith('qq:group:')) {
            nextReaders = normalizeReadersList(['fish', OWNER_ROLE, ch])
          } else if (ch === 'claude:desk' || (ch === 'qq:private' && String(r.speaker) === OWNER_ROLE)) {
            nextReaders = ['fish', OWNER_ROLE]
          }
          if (nextReaders) {
            upd.run(JSON.stringify(nextReaders), r.rowid)
            repaired++
          }
        }
        db.exec('COMMIT')
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* */ }
        throw err
      }
    }, WORKER_MAX_RETRIES, 150)
  }
  return repaired
}

/**
 * 夜间全量对账自愈（按 250 行分批提交写事务 + O(log N) rowid FTS5 增删 + v5 读者修复 + 单调墓碑保持 + 被动 WAL checkpoint）。
 */
export function reconcileFactStore(dbPath, payload = {}, opts = {}) {
  const batchSize = Math.max(1, Math.min(2000, Math.trunc(Number(opts?.batchSize) || INGEST_BATCH_SIZE)))
  const db = openFactStore(dbPath, {
    readOnly: false,
    busyTimeoutMs: opts?.busyTimeoutMs ?? WORKER_BUSY_TIMEOUT_MS,
    maxRetries: opts?.maxRetries ?? WORKER_MAX_RETRIES,
    tzOffsetMin: opts?.tzOffsetMin,
  })
  try {
    repairShrunkReadersInDb(db)
    const facts = Array.isArray(payload?.facts) ? payload.facts : []
    const notes = Array.isArray(payload?.notes) ? payload.notes : null
    const beliefs = Array.isArray(payload?.beliefs) ? payload.beliefs : null
    const tomb = payload?.tombstones ?? null

    const maxRowidRow = db.prepare('SELECT COALESCE(MAX(rowid), 0) AS max_rid FROM facts').get()
    const maxRowidAtStart = Number(maxRowidRow?.max_rid ?? 0)

    let totalInserted = 0
    let totalPreTomb = 0
    let notesUpserted = 0
    let beliefsUpserted = 0
    let totalMarked = 0

    if (isObj(tomb)) {
      totalMarked += withSqliteBusyRetry(() => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const res = markTombstonedCore(db, { ...tomb, forceRescan: true })
          db.exec('COMMIT')
          return res.marked
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* */ }
          throw err
        }
      }, WORKER_MAX_RETRIES, 150)
    }

    for (let off = 0; off < facts.length; off += batchSize) {
      const slice = facts.slice(off, off + batchSize)
      const part = withSqliteBusyRetry(() => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const res = ingestFactsCore(db, slice, opts)
          db.exec('COMMIT')
          return res
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* */ }
          throw err
        }
      }, WORKER_MAX_RETRIES, 150)
      totalInserted += part.inserted
      totalPreTomb += part.preTombstoned ?? 0
    }

    withSqliteBusyRetry(() => {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (notes !== null) {
          notesUpserted = ingestNotesCore(db, notes, { ...opts, replaceAll: opts?.replaceNotes !== false }).upserted
        }
        if (beliefs !== null) {
          beliefsUpserted = ingestBeliefsCore(db, beliefs, { ...opts, replaceAll: opts?.replaceBeliefs !== false }).upserted
        }
        if (isObj(tomb) && (facts.length > 0 || beliefs !== null)) {
          const t2 = markTombstonedCore(db, { ...tomb, forceRescan: true })
          totalMarked += totalPreTomb + t2.marked
        } else {
          totalMarked += totalPreTomb
        }
        if (opts?.pruneOrphanFacts === true && facts.length > 0 && maxRowidAtStart > 0) {
          const keep = new Set(facts.map((r) => String(r?.factId ?? r?.id ?? '').trim()).filter(Boolean))
          const existing = db.prepare('SELECT rowid, fact_id, tombstoned FROM facts WHERE rowid <= ?').all(maxRowidAtStart)
          const checkRefs = db.prepare('SELECT ref_id FROM fact_refs WHERE fact_id = ?')
          const delFact = db.prepare('DELETE FROM facts WHERE rowid = ?')
          const delRefs = db.prepare('DELETE FROM fact_refs WHERE fact_id = ?')
          const delFts = db.prepare('DELETE FROM facts_fts WHERE rowid = ?')
          for (const row of existing) {
            if (Number(row.tombstoned) !== 0) continue
            const fid = String(row.fact_id)
            if (keep.has(fid)) continue
            const aliasKept = checkRefs.all(fid).some((rr) => keep.has(String(rr.ref_id)))
            if (!aliasKept) {
              delFact.run(row.rowid)
              delRefs.run(fid)
              delFts.run(row.rowid)
            }
          }
        }
        db.prepare('INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)').run('last_reconcile_ts', String(Date.now()))
        db.exec('COMMIT')
      } catch (err) {
        try { db.exec('ROLLBACK') } catch { /* */ }
        throw err
      }
    }, WORKER_MAX_RETRIES, 150)

    if (dbPath !== ':memory:') {
      try { db.exec('PRAGMA wal_checkpoint(PASSIVE);') } catch { /* */ }
    }
    return {
      inserted: totalInserted,
      notesUpserted,
      beliefsUpserted,
      marked: totalMarked,
    }
  } finally {
    try { db.close() } catch { /* */ }
  }
}

function hasTable(db, tableName) {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?").get(tableName)
  return Boolean(row?.ok)
}

/**
 * 物理级当轮受众+墓碑流式数据投影（供内存库或直接调用使用；模型可见字段全量脱敏）。
 */
export function projectAudienceData(db, opts = {}) {
  const audience = opts?.audience ?? { mode: 'closed' }
  const liveTomb = opts?.tombstones ?? null
  const includeFtsGrams = opts?.includeFtsGrams === true
  if (!isObj(audience) || (audience.mode !== 'owner' && audience.mode !== 'single')) {
    return { facts: [], notes: [], beliefs: [] }
  }

  const hasFts = includeFtsGrams && hasTable(db, 'facts_fts') && ftsUsesRowid(db)
  const hasNormCol = hasColumn(db, 'facts', 'norm_hash')
  const hasStrippedCol = hasColumn(db, 'facts', 'stripped_hash')
  const normExpr = hasNormCol ? 'f.norm_hash' : "'' AS norm_hash"
  const strippedExpr = hasStrippedCol ? 'f.stripped_hash' : "'' AS stripped_hash"
  const factsSql = hasFts
    ? `
      SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic,
             f.body, ${normExpr}, ${strippedExpr}, f.readers_json, f.tombstoned, f.unfolded, f.meta_json, fts.grams AS _grams
      FROM facts f
      LEFT JOIN facts_fts fts ON fts.rowid = f.rowid
      WHERE f.tombstoned = 0
      ORDER BY f.ts ASC, f.seq ASC
    `
    : `
      SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic,
             f.body, ${normExpr}, ${strippedExpr}, f.readers_json, f.tombstoned, f.unfolded, f.meta_json
      FROM facts f
      WHERE f.tombstoned = 0
      ORDER BY f.ts ASC, f.seq ASC
    `

  const extraExcluded = buildLiveTombMirrorExcludedSet(db, liveTomb)
  const acceptMirror = createMirrorDeduper()
  const usedFactIds = new Set()
  const facts = []
  for (const r of db.prepare(factsSql).iterate()) {
    if (extraExcluded && extraExcluded.has(String(r.fact_id))) continue
    if (!isFactAllowedForAudience(r.readers_json, r.tombstoned, audience, liveTomb, String(r.fact_id), String(r.ref_id), String(r.body), String(r.meta_json || ''))) {
      continue
    }
    if (!acceptMirror(r) || coveredByVisibleDelivery(db, r, audience, liveTomb, extraExcluded)) continue
    const meta = parseMetaSafe(r.meta_json)
    const vis = sanitizeVisibleFactFields({
      factId: r.fact_id,
      refId: r.ref_id,
      channel: r.channel,
      speaker: r.speaker,
      role: r.role,
    })
    let fid = vis.factId || `ref_${safeHex12(`${r.fact_id}:${r.seq}`)}`
    if (usedFactIds.has(fid)) fid = `ref_${safeHex12(`${r.fact_id}:${r.seq}:${usedFactIds.size}`)}`
    usedFactIds.add(fid)

    const topic = String(r.topic || '')
    const body = String(r.body)
    const item = {
      fact_id: fid,
      seq: Number(r.seq),
      ref_id: vis.refId || fid,
      ts: Number(r.ts),
      day_key: String(r.day_key),
      channel: vis.channel,
      speaker: vis.speaker,
      role: String(r.role),
      kind: String(r.kind),
      topic,
      verdict: isStr(meta.verdict) ? meta.verdict : '',
      unfolded: Number(r.unfolded) === 1 ? 1 : 0,
      body,
    }
    if (includeFtsGrams) {
      item._grams = isStr(r._grams) && r._grams ? r._grams : encodeFtsGrams(`${topic ? topic + ' ' : ''}${body}`)
    }
    facts.push(item)
  }

  const notes = []
  if (hasTable(db, 'notes')) {
    const notesStmt = db.prepare(`
      SELECT note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant, readers_json
      FROM notes
      ORDER BY updated_ts DESC
    `)
    for (const n of notesStmt.iterate()) {
      if (!isFactAllowedForAudience(n.readers_json, 0, audience, liveTomb, String(n.note_id), '', `${n.title} ${n.summary}`)) {
        continue
      }
      notes.push({
        note_id: sanitizeVisibleId(n.note_id),
        status: String(n.status),
        title: String(n.title),
        summary: String(n.summary || ''),
        due_day: String(n.due_day || ''),
        superseded_by: sanitizeVisibleId(n.superseded_by || ''),
        updated_ts: Number(n.updated_ts || 0),
        dormant: Number(n.dormant) === 1 ? 1 : 0,
      })
    }
  }

  const beliefs = []
  if (hasTable(db, 'beliefs')) {
    const beliefsStmt = db.prepare(`
      SELECT belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body, readers_json, tombstoned
      FROM beliefs
      WHERE tombstoned = 0
      ORDER BY ts ASC
    `)
    for (const b of beliefsStmt.iterate()) {
      if (!isFactAllowedForAudience(b.readers_json, b.tombstoned, audience, liveTomb, String(b.belief_id), '', String(b.body))) {
        continue
      }
      beliefs.push({
        belief_id: sanitizeVisibleId(b.belief_id),
        kind: String(b.kind),
        subject: sanitizeVisibleSpeaker(b.subject || '', 'user'),
        topic: String(b.topic || ''),
        verdict: String(b.verdict || ''),
        confidence: String(b.confidence || ''),
        superseded_by: sanitizeVisibleId(b.superseded_by || ''),
        ts: Number(b.ts || 0),
        day_key: String(b.day_key || ''),
        body: String(b.body),
      })
    }
  }

  return { facts, notes, beliefs }
}

const SNAPSHOT_TABLES_SQL = `
CREATE TABLE facts (
  fact_id  TEXT PRIMARY KEY,
  seq      INTEGER NOT NULL,
  ref_id   TEXT NOT NULL,
  ts       INTEGER NOT NULL,
  day_key  TEXT NOT NULL,
  channel  TEXT NOT NULL,
  speaker  TEXT NOT NULL,
  role     TEXT NOT NULL,
  kind     TEXT NOT NULL,
  topic    TEXT NOT NULL,
  verdict  TEXT NOT NULL,
  unfolded INTEGER NOT NULL,
  body     TEXT NOT NULL
);

CREATE TABLE notes (
  note_id       TEXT PRIMARY KEY,
  status        TEXT NOT NULL,
  title         TEXT NOT NULL,
  summary       TEXT NOT NULL,
  due_day       TEXT NOT NULL,
  superseded_by TEXT NOT NULL,
  updated_ts    INTEGER NOT NULL,
  dormant       INTEGER NOT NULL
);

CREATE TABLE beliefs (
  belief_id     TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  subject       TEXT NOT NULL,
  topic         TEXT NOT NULL,
  verdict       TEXT NOT NULL,
  confidence    TEXT NOT NULL,
  superseded_by TEXT NOT NULL,
  ts            INTEGER NOT NULL,
  day_key       TEXT NOT NULL,
  body          TEXT NOT NULL
);
`

const SNAPSHOT_INDEXES_SQL = `
CREATE INDEX idx_snap_facts_day ON facts(day_key, ts, seq);
CREATE INDEX idx_snap_facts_ref ON facts(ref_id);
CREATE INDEX idx_snap_facts_speaker ON facts(speaker, ts);
CREATE INDEX idx_snap_facts_topic ON facts(topic, ts);
`

const SNAPSHOT_BASE_SCHEMA_SQL = `${SNAPSHOT_TABLES_SQL}\n${SNAPSHOT_INDEXES_SQL}`

const SNAPSHOT_FTS_SCHEMA_SQL = `
CREATE VIRTUAL TABLE facts_fts USING fts5(grams, topic, tokenize = 'unicode61');
`

function registerSnapshotFunctionsAndLock(snap) {
  snap.function('cjk_query', { deterministic: true }, (q) => {
    const p = parseFactQuery(String(q ?? ''))
    return p.empty ? 'w___nomatch___' : p.ftsQuery
  })
  snap.function('days_between', { deterministic: true }, (dayA, dayB) => {
    const a = Date.parse(`${String(dayA ?? '').slice(0, 10)}T00:00:00.000Z`)
    const b = Date.parse(`${String(dayB ?? '').slice(0, 10)}T00:00:00.000Z`)
    return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null
  })
  for (const bannedFn of ['printf', 'format', 'zeroblob', 'randomblob']) {
    snap.function(bannedFn, { deterministic: true, varargs: true }, () => {
      throw new Error(`只读快照禁止调用高内存原生函数 ${bannedFn.toUpperCase()}()`)
    })
  }
  snap.exec('PRAGMA trusted_schema = OFF;')
  snap.exec('PRAGMA query_only = ON;')
  return snap
}

function buildMemorySnapshotDb(projected, { includeFts = true } = {}) {
  const snap = new DatabaseSync(':memory:')
  snap.exec(SNAPSHOT_BASE_SCHEMA_SQL)
  if (includeFts) snap.exec(SNAPSHOT_FTS_SCHEMA_SQL)

  const insFact = snap.prepare(`
    INSERT OR REPLACE INTO facts (fact_id, seq, ref_id, ts, day_key, channel, speaker, role, kind, topic, verdict, unfolded, body)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insFts = includeFts ? snap.prepare('INSERT INTO facts_fts(rowid, grams, topic) VALUES (?, ?, ?)') : null
  const insNote = snap.prepare(`
    INSERT OR REPLACE INTO notes (note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insBelief = snap.prepare(`
    INSERT OR REPLACE INTO beliefs (belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  let totalRows = 0
  snap.exec('BEGIN')
  for (const f of projected.facts ?? []) {
    const vis = sanitizeVisibleFactFields({
      factId: f.fact_id,
      refId: f.ref_id,
      channel: f.channel,
      speaker: f.speaker,
      role: f.role,
    })
    const res = insFact.run(
      vis.factId || f.fact_id,
      f.seq,
      vis.refId || f.ref_id,
      f.ts,
      f.day_key,
      vis.channel,
      vis.speaker,
      f.role,
      f.kind,
      f.topic,
      f.verdict,
      f.unfolded,
      f.body,
    )
    totalRows++
    if (insFts) {
      const grams = isStr(f._grams) ? f._grams : encodeFtsGrams(`${f.topic ? f.topic + ' ' : ''}${f.body}`)
      if (grams || f.topic) insFts.run(res.lastInsertRowid, grams, String(f.topic || ''))
    }
  }
  for (const n of projected.notes ?? []) {
    insNote.run(
      sanitizeVisibleId(n.note_id),
      n.status,
      n.title,
      n.summary,
      n.due_day,
      sanitizeVisibleId(n.superseded_by),
      n.updated_ts,
      n.dormant,
    )
    totalRows++
  }
  for (const b of projected.beliefs ?? []) {
    insBelief.run(
      sanitizeVisibleId(b.belief_id),
      b.kind,
      sanitizeVisibleSpeaker(b.subject, 'user'),
      b.topic,
      b.verdict,
      b.confidence,
      sanitizeVisibleId(b.superseded_by),
      b.ts,
      b.day_key,
      b.body,
    )
    totalRows++
  }
  snap.exec('COMMIT')

  Object.defineProperty(snap, '__rowCount', { value: totalRows, enumerable: false, configurable: true })
  return registerSnapshotFunctionsAndLock(snap)
}

/**
 * 物理级受众裁剪只读快照（全链路 stmt.iterate() 逐行流式投影；>20k 行自动切换匿名临时文件盘库 + 批量后建索引，支持 250k+ 行低于 512MB RSS、零真号暴露）。
 */
export function projectAudienceSnapshot(db, opts = {}) {
  const includeFts = opts?.includeFts !== false
  const audience = opts?.audience ?? { mode: 'closed' }
  const liveTomb = opts?.tombstones ?? null

  const hasFactsTable = hasTable(db, 'facts')
  const rowsOf = (table) => (hasTable(db, table) ? Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0) : 0)
  const useDiskBacked = opts?.preferDiskBacked === true || rowsOf('facts') + rowsOf('notes') + rowsOf('beliefs') > MEMORY_SNAPSHOT_MAX_ROWS

  const snap = new DatabaseSync(useDiskBacked ? '' : ':memory:')
  if (useDiskBacked) {
    snap.exec('PRAGMA temp_store = FILE;')
    snap.exec('PRAGMA cache_size = -49152;')
    snap.exec('PRAGMA synchronous = OFF;')
    snap.exec('PRAGMA journal_mode = OFF;')
  }
  snap.exec(SNAPSHOT_TABLES_SQL)
  if (includeFts) snap.exec(SNAPSHOT_FTS_SCHEMA_SQL)

  if (!isObj(audience) || (audience.mode !== 'owner' && audience.mode !== 'single')) {
    snap.exec(SNAPSHOT_INDEXES_SQL)
    Object.defineProperty(snap, '__rowCount', { value: 0, enumerable: false, configurable: true })
    Object.defineProperty(snap, '__isDiskBacked', { value: useDiskBacked, enumerable: false, configurable: true })
    return registerSnapshotFunctionsAndLock(snap)
  }

  const insFact = snap.prepare(`
    INSERT INTO facts (fact_id, seq, ref_id, ts, day_key, channel, speaker, role, kind, topic, verdict, unfolded, body)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insFts = includeFts ? snap.prepare('INSERT INTO facts_fts(rowid, grams, topic) VALUES (?, ?, ?)') : null
  const insNote = snap.prepare(`
    INSERT OR REPLACE INTO notes (note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insBelief = snap.prepare(`
    INSERT OR REPLACE INTO beliefs (belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const hasSrcFts = includeFts && hasTable(db, 'facts_fts') && ftsUsesRowid(db)
  const hasNormCol = hasFactsTable && hasColumn(db, 'facts', 'norm_hash')
  const hasStrippedCol = hasFactsTable && hasColumn(db, 'facts', 'stripped_hash')
  const normExpr = hasNormCol ? 'f.norm_hash' : "'' AS norm_hash"
  const strippedExpr = hasStrippedCol ? 'f.stripped_hash' : "'' AS stripped_hash"
  const factsSql = hasSrcFts
    ? `
      SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic,
             f.body, ${normExpr}, ${strippedExpr}, f.readers_json, f.tombstoned, f.unfolded, f.meta_json, fts.grams AS _grams
      FROM facts f
      LEFT JOIN facts_fts fts ON fts.rowid = f.rowid
      WHERE f.tombstoned = 0
      ORDER BY f.ts ASC, f.seq ASC
    `
    : `
      SELECT f.fact_id, f.seq, f.ref_id, f.ts, f.day_key, f.channel, f.speaker, f.role, f.kind, f.topic,
             f.body, ${normExpr}, ${strippedExpr}, f.readers_json, f.tombstoned, f.unfolded, f.meta_json
      FROM facts f
      WHERE f.tombstoned = 0
      ORDER BY f.ts ASC, f.seq ASC
    `

  let totalRows = 0
  const slidingMirrors = new Map() // sig -> Array<{ ts, mids, kind, factId, paired }>
  const lt = normalizeLiveTombSet(liveTomb)
  const extraExcluded = buildLiveTombMirrorExcludedSet(db, liveTomb)
  const hasLiveIds = lt.ids !== null
  const hasLiveMarkers = lt.markers.length > 0
  const singleTargets = audience.mode === 'single' ? resolveSingleChatTargets(audience) : null
  const readersAllowCache = new Map() // readersJsonStr -> boolean
  const channelSanCache = new Map() // rawChannel -> visChannel
  const speakerSanCache = new Map() // `${rawSpeaker}\0${role}` -> visSpeaker

  const checkReadersJsonAllowed = (readersJsonRaw) => {
    const key = String(readersJsonRaw || '')
    const cached = readersAllowCache.get(key)
    if (cached !== undefined) return cached
    let list = []
    try { list = JSON.parse(key || '[]') } catch { list = [] }
    let ok = false
    if (Array.isArray(list) && list.length > 0) {
      const norm = normalizeReadersList(list)
      if (audience.mode === 'owner') {
        ok = norm.includes(OWNER_ROLE) || norm.includes('public') || norm.includes('*')
      } else if (singleTargets && singleTargets.size > 0) {
        ok = norm.some((rd) => singleTargets.has(rd)) || norm.includes('public') || norm.includes('*')
      }
    }
    if (readersAllowCache.size > 512) readersAllowCache.clear()
    readersAllowCache.set(key, ok)
    return ok
  }

  const checkLiveTombBlocked = (fid, rid, body, metaJson) => {
    if (extraExcluded && extraExcluded.has(fid)) return true
    if (hasLiveIds) {
      if (fid && (lt.ids.has(fid) || lt.ids.has(sanitizeVisibleId(fid)))) return true
      if (rid && (lt.ids.has(rid) || lt.ids.has(sanitizeVisibleId(rid)))) return true
      if (metaJson && (metaJson.includes('_mids') || metaJson.includes('_refs'))) {
        try {
          const mj = JSON.parse(metaJson)
          if (Array.isArray(mj?._mids) && mj._mids.some((id) => lt.ids.has(String(id)))) return true
          if (Array.isArray(mj?._refs) && mj._refs.some((id) => lt.ids.has(String(id)))) return true
        } catch { /* ignore */ }
      }
      if (!fid.startsWith('rt_tg_') && body && (body.includes('mid=') || body.includes('这条编号'))) {
        for (const mid of extractEmbeddedMsgIds(body)) {
          if (lt.ids.has(mid)) return true
        }
      }
    }
    if (hasLiveMarkers && body) {
      for (const m of lt.markers) {
        if (m && body.includes(m)) return true
      }
    }
    return false
  }

  const fastSanitizeChannel = (rawCh) => {
    const k = String(rawCh ?? '')
    let v = channelSanCache.get(k)
    if (v === undefined) {
      v = sanitizeVisibleChannel(k)
      if (channelSanCache.size > 256) channelSanCache.clear()
      channelSanCache.set(k, v)
    }
    return v
  }

  const fastSanitizeSpeaker = (rawSpk, roleStr) => {
    const k = `${rawSpk ?? ''}\u0000${roleStr}`
    let v = speakerSanCache.get(k)
    if (v === undefined) {
      v = sanitizeVisibleSpeaker(rawSpk, roleStr)
      if (speakerSanCache.size > 512) speakerSanCache.clear()
      speakerSanCache.set(k, v)
    }
    return v
  }

  snap.exec('BEGIN')
  try {
    if (hasFactsTable) {
      for (const r of db.prepare(factsSql).iterate()) {
        if (Number(r.tombstoned) !== 0) continue
        if (!checkReadersJsonAllowed(r.readers_json)) continue
        const rawFid = String(r.fact_id)
        const rawRid = String(r.ref_id)
        const body = String(r.body)
        const metaRaw = isStr(r.meta_json) ? r.meta_json : ''
        if ((hasLiveIds || hasLiveMarkers || extraExcluded) && checkLiveTombBlocked(rawFid, rawRid, body, metaRaw)) {
          continue
        }

        if (coveredByVisibleDelivery(db, r, audience, liveTomb, extraExcluded)) continue
        const roleStr = String(r.role)
        const visChannel = fastSanitizeChannel(r.channel)
        const visSpeaker = fastSanitizeSpeaker(r.speaker, roleStr)
        const sh = isStr(r.stripped_hash) && r.stripped_hash ? r.stripped_hash : computeUtteranceStrippedHash(r.speaker, body, roleStr)
        const nh = isStr(r.norm_hash) && r.norm_hash ? r.norm_hash : computeUtteranceNormHash(r.speaker, body, roleStr)
        const keyHash = sh || nh
        const ts = Number(r.ts) || 0
        const kindStr = String(r.kind)
        if (keyHash && !getDeliveryMids(r)) {
          const spk = visSpeaker === 'owner' || visSpeaker === 'fish' ? visSpeaker : normalizeSpeaker(r.speaker, roleStr)
          const sig = `${spk}\u0000${keyHash}`
          const mids = getRowMids({ body, meta_json: metaRaw })
          const prevList = slidingMirrors.get(sig)
          let suppressed = false
          if (prevList) {
            for (const p of prevList) {
              if (mids.length > 0 && p.mids.length > 0) {
                if (!hasDistinctExplicitMids(mids, p.mids)) {
                  suppressed = true
                  break
                }
                continue
              }
              if (!isCrossSourceMirrorPair(spk, r, p)) continue
              if (p.paired) continue
              let inWin = false
              if (kindStr === 'heard' && p.kind !== 'heard') {
                inWin = ts >= p.ts - HEARD_MIRROR_BEFORE_MS && ts <= p.ts + HEARD_MIRROR_AFTER_MS
              } else if (p.kind === 'heard' && kindStr !== 'heard') {
                inWin = p.ts >= ts - HEARD_MIRROR_BEFORE_MS && p.ts <= ts + HEARD_MIRROR_AFTER_MS
              } else {
                inWin = Math.abs(ts - p.ts) <= DEDUP_WINDOW_MS
              }
              if (inWin) {
                p.paired = true
                suppressed = true
                break
              }
            }
          }
          if (suppressed) continue
          if (prevList) {
            prevList.push({ ts, mids, kind: kindStr, fact_id: rawFid, channel: r.channel, paired: false })
          } else {
            if (slidingMirrors.size >= 2048) {
              const firstKey = slidingMirrors.keys().next().value
              slidingMirrors.delete(firstKey)
            }
            slidingMirrors.set(sig, [{ ts, mids, kind: kindStr, fact_id: rawFid, channel: r.channel, paired: false }])
          }
        }

        let verdict = ''
        if (metaRaw && metaRaw !== '{}' && metaRaw.includes('"verdict"')) {
          const meta = parseMetaSafe(metaRaw)
          if (isStr(meta.verdict)) verdict = meta.verdict
        }

        const visFid = sanitizeVisibleId(rawFid)
        const visRid = rawRid === rawFid ? visFid : sanitizeVisibleId(rawRid)
        let fid = visFid || `ref_${safeHex12(`${rawFid}:${r.seq}`)}`
        const topic = String(r.topic || '')
        let insRes
        try {
          insRes = insFact.run(
            fid,
            Number(r.seq),
            visRid || fid,
            ts,
            String(r.day_key),
            visChannel,
            visSpeaker,
            roleStr,
            kindStr,
            topic,
            verdict,
            Number(r.unfolded) === 1 ? 1 : 0,
            body,
          )
        } catch (insErr) {
          if (/UNIQUE|PRIMARYKEY|CONSTRAINT/i.test(String(insErr?.message ?? ''))) {
            fid = `ref_${safeHex12(`${rawFid}:${r.seq}:${totalRows}`)}`
            insRes = insFact.run(
              fid,
              Number(r.seq),
              visRid || fid,
              ts,
              String(r.day_key),
              visChannel,
              visSpeaker,
              roleStr,
              kindStr,
              topic,
              verdict,
              Number(r.unfolded) === 1 ? 1 : 0,
              body,
            )
          } else {
            throw insErr
          }
        }
        totalRows++
        if (insFts) {
          const grams = isStr(r._grams) && r._grams ? r._grams : encodeFtsGrams(`${topic ? topic + ' ' : ''}${body}`)
          if (grams || topic) insFts.run(insRes.lastInsertRowid, grams, topic)
        }
      }
    }
    slidingMirrors.clear()

    if (hasTable(db, 'notes')) {
      const notesStmt = db.prepare(`
        SELECT note_id, status, title, summary, due_day, superseded_by, updated_ts, dormant, readers_json
        FROM notes
        ORDER BY updated_ts DESC
      `)
      for (const n of notesStmt.iterate()) {
        if (!isFactAllowedForAudience(n.readers_json, 0, audience, liveTomb, String(n.note_id), '', `${n.title} ${n.summary}`)) {
          continue
        }
        insNote.run(
          sanitizeVisibleId(n.note_id),
          String(n.status),
          String(n.title),
          String(n.summary || ''),
          String(n.due_day || ''),
          sanitizeVisibleId(n.superseded_by || ''),
          Number(n.updated_ts || 0),
          Number(n.dormant) === 1 ? 1 : 0,
        )
        totalRows++
      }
    }

    if (hasTable(db, 'beliefs')) {
      const beliefsStmt = db.prepare(`
        SELECT belief_id, kind, subject, topic, verdict, confidence, superseded_by, ts, day_key, body, readers_json, tombstoned
        FROM beliefs
        WHERE tombstoned = 0
        ORDER BY ts ASC
      `)
      for (const b of beliefsStmt.iterate()) {
        if (!isFactAllowedForAudience(b.readers_json, b.tombstoned, audience, liveTomb, String(b.belief_id), '', String(b.body))) {
          continue
        }
        insBelief.run(
          sanitizeVisibleId(b.belief_id),
          String(b.kind),
          sanitizeVisibleSpeaker(b.subject || '', 'user'),
          String(b.topic || ''),
          String(b.verdict || ''),
          String(b.confidence || ''),
          sanitizeVisibleId(b.superseded_by || ''),
          Number(b.ts || 0),
          String(b.day_key || ''),
          String(b.body),
        )
        totalRows++
      }
    }
    snap.exec('COMMIT')
    snap.exec(SNAPSHOT_INDEXES_SQL)
  } catch (err) {
    try { snap.exec('ROLLBACK') } catch { /* */ }
    try { snap.close() } catch { /* */ }
    throw err
  }

  Object.defineProperty(snap, '__rowCount', { value: totalRows, enumerable: false, configurable: true })
  Object.defineProperty(snap, '__isDiskBacked', { value: useDiskBacked, enumerable: false, configurable: true })
  return registerSnapshotFunctionsAndLock(snap)
}

const FORBIDDEN_SQL_KW = /\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|LOAD_EXTENSION|FTS3_TOKENIZER|RANDOMBLOB|ZEROBLOB|PRINTF|LIKELIHOOD|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i
const FORBIDDEN_SQL_FN_CALL = /\b(LOAD_EXTENSION|RANDOMBLOB|ZEROBLOB|PRINTF|FORMAT)\s*\(/i

export function validateReadOnlySelectSql(rawSql) {
  if (!isStr(rawSql)) return { ok: false, reason: 'SQL 必须是字符串。' }
  const trimmed = rawSql.trim()
  if (!trimmed) return { ok: false, reason: 'SQL 不能为空。' }
  if (trimmed.length > 8000) return { ok: false, reason: 'SQL 长度超过 8000 字符上限。' }

  let stripped = ''
  let i = 0
  while (i < trimmed.length) {
    const ch = trimmed[i]
    const next = trimmed[i + 1]
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      stripped += ' __STR__ '
      i++
      while (i < trimmed.length) {
        if (trimmed[i] === quote) {
          if (trimmed[i + 1] === quote) { i += 2; continue }
          i++
          break
        }
        i++
      }
      continue
    }
    if (ch === '[') {
      stripped += ' __ID__ '
      i++
      while (i < trimmed.length && trimmed[i] !== ']') i++
      i++
      continue
    }
    if (ch === '-' && next === '-') {
      stripped += ' '
      i += 2
      while (i < trimmed.length && trimmed[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      stripped += ' '
      i += 2
      while (i + 1 < trimmed.length && !(trimmed[i] === '*' && trimmed[i + 1] === '/')) i++
      i += 2
      continue
    }
    stripped += ch
    i++
  }

  const noTrailingSemi = stripped.replace(/;\s*$/, '').trim()
  if (!noTrailingSemi) return { ok: false, reason: 'SQL 不能为空语句。' }
  if (noTrailingSemi.includes(';')) {
    return { ok: false, reason: '每次只允许执行单条只读 SELECT / WITH 语句（禁止多语句分号）。' }
  }
  if (!/^(SELECT|WITH)\b/i.test(noTrailingSemi)) {
    return { ok: false, reason: '只允许只读 SELECT 或 WITH (CTE) 查询语句。' }
  }
  const fnHit = FORBIDDEN_SQL_FN_CALL.exec(noTrailingSemi)
  if (fnHit) {
    return { ok: false, reason: `只读快照禁止使用高内存或扩展函数 ${fnHit[1].toUpperCase()}()。` }
  }
  const hit = FORBIDDEN_SQL_KW.exec(noTrailingSemi)
  if (hit) {
    return { ok: false, reason: `只读快照禁止使用关键字或大内存函数 ${hit[1].toUpperCase()}。` }
  }
  return { ok: true, sql: trimmed.replace(/;\s*$/, ''), needsFts: /\bfacts_fts\b/i.test(noTrailingSemi) }
}

function formatQueryRowsText(rows, columns, truncated, maxChars) {
  if (rows.length === 0) return '查询执行成功，当前可见范围内返回 0 行。'
  const lines = [`查询返回 ${rows.length} 行${truncated ? '（已按上限截断）' : ''}，列：${columns.join(', ')}`]
  let used = lines[0].length
  for (let i = 0; i < rows.length; i++) {
    const line = `${i + 1}. ${JSON.stringify(rows[i])}`
    if (used + line.length + 1 > maxChars) {
      lines.push(`…（输出超过 ${maxChars} 字上限，剩余 ${rows.length - i} 行省略）`)
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

const MAX_CELL_CHARS = 8192
const MAX_TOTAL_RESULT_BYTES = 128 * 1024

function sanitizeRowWithByteBudget(rawRow, budgetState) {
  const clean = {}
  for (const [k, v] of Object.entries(rawRow)) {
    if (v instanceof Uint8Array || Buffer.isBuffer(v)) {
      const hex = Buffer.from(v.subarray(0, 64)).toString('hex')
      clean[k] = `<blob:${v.byteLength}B ${hex}>`
      budgetState.bytes += clean[k].length + k.length + 8
    } else if (typeof v === 'string') {
      const s = v.length > MAX_CELL_CHARS ? `${v.slice(0, MAX_CELL_CHARS)}…` : v
      clean[k] = s
      budgetState.bytes += Buffer.byteLength(s, 'utf8') + k.length + 8
    } else {
      clean[k] = v
      budgetState.bytes += String(v).length + k.length + 8
    }
  }
  return clean
}

function executeSnapshotSqlIterated(snap, validatedSql, bindParams, { maxRows, maxChars }) {
  const stmt = snap.prepare(validatedSql)
  const iter = stmt.iterate(...bindParams)
  const rows = []
  let truncated = false
  const budgetState = { bytes: 0 }

  for (const rawRow of iter) {
    if (rows.length >= maxRows || budgetState.bytes >= MAX_TOTAL_RESULT_BYTES) {
      truncated = true
      break
    }
    rows.push(sanitizeRowWithByteBudget(rawRow, budgetState))
  }

  const columns = rows.length > 0 ? Object.keys(rows[0]) : []
  return {
    ok: true,
    mode: 'sql',
    columns,
    rowCount: rows.length,
    truncated,
    rows,
    text: formatQueryRowsText(rows, columns, truncated, maxChars),
  }
}

/**
 * 同步内存快照 SQL 执行（流式 stmt.iterate，读满 maxRows 立即停步，错误输出剥除全部本机路径）。
 */
export function queryFactsSql(db, opts = {}) {
  const check = validateReadOnlySelectSql(opts?.sql)
  if (!check.ok) {
    return {
      ok: false,
      mode: 'sql',
      error: 'SQL_REJECTED',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: scrubLocalPaths(`SQL 未通过只读安全校验：${check.reason}`),
    }
  }
  const maxRows = Math.max(1, Math.min(500, Math.trunc(Number(opts?.maxRows) || 100)))
  const maxChars = Math.max(256, Math.min(32000, Math.trunc(Number(opts?.maxChars) || 16000)))
  const rawParams = Array.isArray(opts?.params) ? opts.params : []
  const bindParams = rawParams.map((p) => (p === null || typeof p === 'number' || typeof p === 'string' ? p : typeof p === 'boolean' ? (p ? 1 : 0) : String(p)))

  const snap = projectAudienceSnapshot(db, { audience: opts?.audience, tombstones: opts?.tombstones, includeFts: check.needsFts })
  try {
    return executeSnapshotSqlIterated(snap, check.sql, bindParams, { maxRows, maxChars })
  } catch (err) {
    const msg = scrubLocalPaths(String(err?.message || 'SQL 执行出错')).slice(0, 240)
    return {
      ok: false,
      mode: 'sql',
      error: 'SQL_EXEC_ERROR',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: `SQL 执行失败：${msg}（可用表：facts, facts_fts, notes, beliefs；辅助函数：cjk_query(词), days_between(d1, d2)）`,
    }
  } finally {
    try { snap.close() } catch { /* */ }
  }
}

const probedNodeCache = new Map() // `${full}\0${mtimeMs}:${size}` -> boolean

function isVerifiedNode22Binary(candidatePath, baseEnv, currentExecPath) {
  let st
  try {
    st = nodeFs.statSync(candidatePath)
    if (!st.isFile()) return false
  } catch {
    return false
  }

  if (currentExecPath && ck(candidatePath) === ck(currentExecPath)) {
    const curMajor = Number(String(process.versions?.node ?? '0').split('.')[0])
    if (curMajor >= 22) return true
  }

  const cacheKey = `${ck(candidatePath)}\u0000${st.mtimeMs}:${st.size}`
  const cached = probedNodeCache.get(cacheKey)
  if (typeof cached === 'boolean') return cached

  let ok = false
  try {
    const probe = spawnSync(
      candidatePath,
      ['-e', 'process.stdout.write(Number(process.versions.node.split(".")[0])>=22?"OK22":"OLD")'],
      {
        env: baseEnv,
        windowsHide: true,
        timeout: 1500,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    ok = probe.status === 0 && String(probe.stdout ?? '').trim() === 'OK22'
  } catch {
    ok = false
  }
  if (probedNodeCache.size > 64) probedNodeCache.clear()
  probedNodeCache.set(cacheKey, ok)
  return ok
}

/**
 * 寻找经过实测可运行的 Node >= 22 无窗口运行时：
 * - 按 PATH 顺序探测候选 node（带 ELECTRON_RUN_AS_NODE=1、windowsHide: true、1500ms 超时并按文件指纹缓存一次）；
 * - 若候选不可执行或版本 < 22，自动跳过并最终回退到 process.execPath + ELECTRON_RUN_AS_NODE=1。
 */
export function resolveHeadlessNodeRuntime(opts = {}) {
  const srcEnv = isObj(opts?.env) ? opts.env : process.env
  const fallbackExec = isStr(opts?.execPath) && opts.execPath.trim() ? opts.execPath.trim() : process.execPath
  const baseEnv = {
    PATH: String(srcEnv?.PATH ?? srcEnv?.Path ?? ''),
    SYSTEMROOT: String(srcEnv?.SYSTEMROOT ?? srcEnv?.SystemRoot ?? process.env.SYSTEMROOT ?? ''),
    TEMP: String(srcEnv?.TEMP ?? srcEnv?.TMP ?? process.env.TEMP ?? ''),
    TMP: String(srcEnv?.TMP ?? srcEnv?.TEMP ?? process.env.TMP ?? ''),
    ELECTRON_RUN_AS_NODE: '1',
  }

  const pathSep = WIN ? ';' : ':'
  const candidates = WIN ? ['node.exe', 'node.cmd', 'node.bat', 'node'] : ['node']
  const realCurrentExec = !isStr(opts?.execPath) ? process.execPath : null

  for (const dir of baseEnv.PATH.split(pathSep)) {
    const clean = dir.trim()
    if (!clean) continue
    for (const exe of candidates) {
      const full = path.join(clean, exe)
      if (isVerifiedNode22Binary(full, baseEnv, realCurrentExec)) {
        return { command: full, env: baseEnv }
      }
    }
  }
  return { command: fallbackExec, env: baseEnv }
}

function serializeAudienceForWorker(audience) {
  if (!isObj(audience)) return { mode: 'closed' }
  if (audience.mode === 'owner') return { mode: 'owner' }
  if (audience.mode === 'single') {
    return {
      mode: 'single',
      chat: isStr(audience.chat) ? audience.chat : '',
      chatAliases: [...resolveSingleChatTargets(audience)],
    }
  }
  return { mode: 'closed' }
}

function serializeTombstonesForWorker(tombstones) {
  const lt = normalizeLiveTombSet(tombstones)
  return {
    ids: lt.ids ? [...lt.ids] : [],
    markers: lt.markers,
  }
}

// ---------------------------------------------------------------- SQL 子进程隔离池（单查询独占进程，上限 4 并发 + FIFO 等待队列）
const idleSqlWorkers = []
const activeSqlWorkers = new Set()
const pendingSqlWaiters = []
let sqlReqSeq = 0

function setWorkerRef(ws, active) {
  if (!ws?.proc) return
  try {
    if (active) {
      ws.proc.ref?.()
      ws.proc.stdout?.ref?.()
    } else {
      ws.proc.unref?.()
      ws.proc.stdin?.unref?.()
      ws.proc.stdout?.unref?.()
    }
  } catch { /* ignore */ }
}

function clearWorkerIdleTimer(ws) {
  if (ws?.idleTimer) {
    clearTimeout(ws.idleTimer)
    ws.idleTimer = null
  }
}

function pumpSqlWaiters() {
  while (pendingSqlWaiters.length > 0 && (idleSqlWorkers.length > 0 || activeSqlWorkers.size < MAX_ACTIVE_SQL_WORKERS)) {
    const waiter = pendingSqlWaiters.shift()
    if (!waiter || waiter.cancelled) continue
    clearTimeout(waiter.timer)
    waiter.cancelled = true
    const ws = checkoutSqlWorkerImmediate()
    if (!ws) {
      waiter.resolve(null)
      continue
    }
    waiter.resolve(ws)
  }
}

function destroySqlWorker(ws, pendingResult = null) {
  if (!ws || ws.destroyed) return
  ws.destroyed = true
  clearWorkerIdleTimer(ws)
  const idleIdx = idleSqlWorkers.indexOf(ws)
  if (idleIdx >= 0) idleSqlWorkers.splice(idleIdx, 1)
  activeSqlWorkers.delete(ws)

  try { ws.proc.stdin?.end?.() } catch { /* ignore */ }
  try { ws.proc.kill('SIGKILL') } catch { /* ignore */ }

  if (ws.currentReq) {
    const cur = ws.currentReq
    ws.currentReq = null
    clearTimeout(cur.timer)
    if (pendingResult) cur.resolve(pendingResult)
  }
  pumpSqlWaiters()
}

function scheduleSqlWorkerIdleExit(ws) {
  clearWorkerIdleTimer(ws)
  ws.idleTimer = setTimeout(() => {
    destroySqlWorker(ws)
  }, WORKER_IDLE_EXIT_MS)
  ws.idleTimer.unref?.()
}

function releaseSqlWorkerToPool(ws) {
  if (!ws || ws.destroyed || !ws.proc || ws.proc.killed || ws.proc.exitCode !== null) {
    destroySqlWorker(ws)
    return
  }
  while (pendingSqlWaiters.length > 0) {
    const waiter = pendingSqlWaiters.shift()
    if (!waiter || waiter.cancelled) continue
    clearTimeout(waiter.timer)
    waiter.cancelled = true
    waiter.resolve(ws)
    return
  }
  activeSqlWorkers.delete(ws)
  setWorkerRef(ws, false)
  if (idleSqlWorkers.length < MAX_IDLE_SQL_WORKERS) {
    idleSqlWorkers.push(ws)
    scheduleSqlWorkerIdleExit(ws)
  } else {
    destroySqlWorker(ws)
  }
}

function spawnFreshSqlWorker() {
  const rt = resolveHeadlessNodeRuntime()
  const proc = spawn(
    rt.command,
    ['--no-warnings', '--max-old-space-size=384', SELF_FILE, '--sql-worker'],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env: rt.env,
    },
  )
  const ws = { proc, currentReq: null, buf: '', idleTimer: null, destroyed: false }
  setWorkerRef(ws, false)

  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk) => {
    ws.buf += chunk
    let nl
    while ((nl = ws.buf.indexOf('\n')) >= 0) {
      const line = ws.buf.slice(0, nl).trim()
      ws.buf = ws.buf.slice(nl + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      const cur = ws.currentReq
      if (!cur || msg?.reqId !== cur.reqId) continue
      if (msg.phase === 'exec') {
        clearTimeout(cur.timer)
        cur.timer = setTimeout(cur.onTimeout, cur.timeoutMs)
        continue
      }
      ws.currentReq = null
      clearTimeout(cur.timer)
      releaseSqlWorkerToPool(ws)
      if (isObj(msg.result) && isStr(msg.result.text) && msg.result.ok === false) {
        msg.result.text = scrubLocalPaths(msg.result.text)
      }
      cur.resolve(msg.result)
    }
  })

  const onDead = (err) => {
    const cleanReason = scrubLocalPaths(String(err?.message ?? 'worker exited')).slice(0, 120)
    destroySqlWorker(ws, {
      ok: false,
      mode: 'sql',
      error: 'SQL_WORKER_EXITED',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: `SQL 子进程已中止：${cleanReason}`,
    })
  }
  proc.on('error', onDead)
  proc.on('close', () => onDead(new Error('closed')))
  return ws
}

function checkoutSqlWorkerImmediate() {
  while (idleSqlWorkers.length > 0) {
    const ws = idleSqlWorkers.pop()
    clearWorkerIdleTimer(ws)
    if (ws && !ws.destroyed && ws.proc && !ws.proc.killed && ws.proc.exitCode === null && !ws.currentReq) {
      activeSqlWorkers.add(ws)
      return ws
    }
    destroySqlWorker(ws)
  }
  if (activeSqlWorkers.size >= MAX_ACTIVE_SQL_WORKERS) return null
  const fresh = spawnFreshSqlWorker()
  activeSqlWorkers.add(fresh)
  return fresh
}

function acquireSqlWorker(waitTimeoutMs) {
  const imm = checkoutSqlWorkerImmediate()
  if (imm) return Promise.resolve({ ws: imm, timedOut: false, closed: false })
  return new Promise((resolvePromise) => {
    const waiter = {
      cancelled: false,
      timer: null,
      resolve: (ws) => resolvePromise(ws ? { ws, timedOut: false, closed: false } : { ws: null, timedOut: false, closed: true }),
    }
    waiter.timer = setTimeout(() => {
      if (waiter.cancelled) return
      waiter.cancelled = true
      const idx = pendingSqlWaiters.indexOf(waiter)
      if (idx >= 0) pendingSqlWaiters.splice(idx, 1)
      resolvePromise({ ws: null, timedOut: true, closed: false })
    }, waitTimeoutMs)
    pendingSqlWaiters.push(waiter)
  })
}

// ---------------------------------------------------------------- 异步后台写入子进程（宿主线程 0ms 阻塞）
let writeWorkerState = null
let writeReqSeq = 0
const perDbWriteQueues = new Map() // ck(dbPath) -> Promise

function clearWriteWorkerIdleTimer(ww) {
  if (ww?.idleTimer) {
    clearTimeout(ww.idleTimer)
    ww.idleTimer = null
  }
}

function destroyWriteWorker(ww, rejectErr = null) {
  if (!ww || ww.destroyed) return
  ww.destroyed = true
  clearWriteWorkerIdleTimer(ww)
  if (writeWorkerState === ww) writeWorkerState = null
  try { ww.proc.stdin?.end?.() } catch { /* ignore */ }
  try { ww.proc.kill('SIGKILL') } catch { /* ignore */ }
  const err = rejectErr ?? new Error('后台写入子进程已关闭')
  for (const [, entry] of ww.pending) {
    clearTimeout(entry.timer)
    entry.reject(err)
  }
  ww.pending.clear()
}

function scheduleWriteWorkerIdleExit(ww) {
  clearWriteWorkerIdleTimer(ww)
  if (!ww || ww.destroyed || ww.pending.size > 0) return
  setWorkerRef(ww, false)
  ww.idleTimer = setTimeout(() => {
    if (ww.pending.size === 0) destroyWriteWorker(ww)
  }, WORKER_IDLE_EXIT_MS)
  ww.idleTimer.unref?.()
}

function ensureWriteWorker() {
  if (writeWorkerState && !writeWorkerState.destroyed && writeWorkerState.proc && !writeWorkerState.proc.killed && writeWorkerState.proc.exitCode === null) {
    clearWriteWorkerIdleTimer(writeWorkerState)
    return writeWorkerState
  }
  const rt = resolveHeadlessNodeRuntime()
  const proc = spawn(
    rt.command,
    ['--no-warnings', '--max-old-space-size=256', SELF_FILE, '--write-worker'],
    {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      env: rt.env,
    },
  )
  const ww = { proc, pending: new Map(), buf: '', idleTimer: null, destroyed: false }
  writeWorkerState = ww
  setWorkerRef(ww, false)

  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk) => {
    ww.buf += chunk
    let nl
    while ((nl = ww.buf.indexOf('\n')) >= 0) {
      const line = ww.buf.slice(0, nl).trim()
      ww.buf = ww.buf.slice(nl + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      const entry = ww.pending.get(msg?.reqId)
      if (!entry) continue
      ww.pending.delete(msg.reqId)
      clearTimeout(entry.timer)
      if (ww.pending.size === 0) scheduleWriteWorkerIdleExit(ww)
      if (msg.ok) {
        entry.resolve(msg.result)
      } else {
        entry.reject(new Error(scrubLocalPaths(msg.error || '后台事实写入失败')))
      }
    }
  })

  const onDead = (err) => {
    destroyWriteWorker(ww, new Error(scrubLocalPaths(String(err?.message || 'write worker exited'))))
  }
  proc.on('error', onDead)
  proc.on('close', () => onDead(new Error('closed')))
  return ww
}

function dispatchWriteToWorker(dbPath, payload, opts) {
  const ww = ensureWriteWorker()
  const reqId = ++writeReqSeq
  const timeoutMs = Math.max(2000, Math.min(30_000, Math.trunc(Number(opts?.timeoutMs) || 15_000)))
  const serializedPayload = {
    facts: Array.isArray(payload?.facts) ? payload.facts : [],
    notes: Array.isArray(payload?.notes) ? payload.notes : [],
    beliefs: Array.isArray(payload?.beliefs) ? payload.beliefs : [],
    tombstones: serializeTombstonesForWorker(payload?.tombstones),
  }
  const serializedOpts = {
    // 没给就不带：子进程自己从库里读。要新建库时用这边的时区：子进程的环境变量是挑过的，没有 TZ，自己算的可能不一样
    ...(typeof opts?.tzOffsetMin === 'number' ? { tzOffsetMin: opts.tzOffsetMin } : {}),
    newDbTzOffsetMin: localTzOffsetMin(),
    rolloverHour: typeof opts?.rolloverHour === 'number' ? opts.rolloverHour : DEFAULT_DAY_ROLLOVER_HOUR,
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      ww.pending.delete(reqId)
      destroyWriteWorker(ww, new Error(`后台事实写入超时（>${timeoutMs}ms）`))
      rejectPromise(new Error(`后台事实写入超时（>${timeoutMs}ms）`))
    }, timeoutMs)

    ww.pending.set(reqId, { resolve: resolvePromise, reject: rejectPromise, timer })
    setWorkerRef(ww, true)
    try {
      ww.proc.stdin.write(JSON.stringify({
        reqId,
        dbPath: path.resolve(dbPath),
        payload: serializedPayload,
        opts: serializedOpts,
      }) + '\n')
    } catch (err) {
      ww.pending.delete(reqId)
      clearTimeout(timer)
      if (ww.pending.size === 0) scheduleWriteWorkerIdleExit(ww)
      rejectPromise(new Error(scrubLocalPaths(String(err?.message || err))))
    }
  })
}

/**
 * 零宿主阻塞后台增量入库：在独立无窗口 Node 子进程中按 dbPath 串行排队落盘，DSH 宿主事件循环阻塞 0ms。
 */
export function appendTurnFactsAsync(dbPath, payload = {}, opts = {}) {
  if (!isStr(dbPath) || !dbPath.trim()) {
    return Promise.resolve({ inserted: 0, notesUpserted: 0, beliefsUpserted: 0, marked: 0 })
  }
  if (dbPath === ':memory:') {
    return Promise.resolve().then(() => appendTurnFacts(dbPath, payload, opts))
  }
  guardNotRealHomeInTest(dbPath)
  const facts = Array.isArray(payload?.facts) ? payload.facts : []
  const notes = Array.isArray(payload?.notes) ? payload.notes : []
  const beliefs = Array.isArray(payload?.beliefs) ? payload.beliefs : []
  const tomb = payload?.tombstones ?? null
  const hasTomb = isObj(tomb) && ((Array.isArray(tomb.ids) && tomb.ids.length > 0) || (tomb.ids instanceof Set && tomb.ids.size > 0) || (Array.isArray(tomb.markers) && tomb.markers.length > 0))
  if (facts.length === 0 && notes.length === 0 && beliefs.length === 0 && !hasTomb) {
    return Promise.resolve({ inserted: 0, notesUpserted: 0, beliefsUpserted: 0, marked: 0 })
  }

  const key = ck(dbPath)
  const prev = perDbWriteQueues.get(key) ?? Promise.resolve()
  const next = prev
    .catch(() => {})
    .then(() => dispatchWriteToWorker(dbPath, payload, opts))
  const tracked = next.finally(() => {
    if (perDbWriteQueues.get(key) === tracked) {
      perDbWriteQueues.delete(key)
    }
  })
  perDbWriteQueues.set(key, tracked)
  return next
}

/**
 * 显式关闭全部空闲/在途 SQL 查询子进程与异步写入子进程（供插件 dispose 与测试清理调用）。
 */
export function closeFactSqlWorkers() {
  while (pendingSqlWaiters.length > 0) {
    const waiter = pendingSqlWaiters.shift()
    if (!waiter || waiter.cancelled) continue
    waiter.cancelled = true
    clearTimeout(waiter.timer)
    waiter.resolve(null)
  }
  let closedSql = 0
  for (const ws of [...idleSqlWorkers]) {
    destroySqlWorker(ws)
    closedSql++
  }
  for (const ws of [...activeSqlWorkers]) {
    destroySqlWorker(ws, {
      ok: false,
      mode: 'sql',
      error: 'SQL_WORKER_CLOSED',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: 'SQL 子进程已在插件卸载时关闭。',
    })
    closedSql++
  }
  let closedWrite = 0
  if (writeWorkerState) {
    destroyWriteWorker(writeWorkerState, new Error('后台写入子进程已关闭'))
    closedWrite = 1
  }
  perDbWriteQueues.clear()
  return { closedSql, closedWrite }
}

async function runSqlInWorker(db, check, opts = {}) {
  const maxRows = Math.max(1, Math.min(500, Math.trunc(Number(opts?.maxRows) || 100)))
  const maxChars = Math.max(256, Math.min(32000, Math.trunc(Number(opts?.maxChars) || 16000)))
  const timeoutMs = Math.max(100, Math.min(5000, Math.trunc(Number(opts?.timeoutMs) || 1500)))
  const rawParams = Array.isArray(opts?.params) ? opts.params : []
  const bindParams = rawParams.map((p) => (p === null || typeof p === 'number' || typeof p === 'string' ? p : typeof p === 'boolean' ? (p ? 1 : 0) : String(p)))

  const serAud = serializeAudienceForWorker(opts?.audience)
  if (serAud.mode === 'closed') {
    const emptySnap = buildMemorySnapshotDb({ facts: [], notes: [], beliefs: [] }, { includeFts: check.needsFts })
    try {
      return executeSnapshotSqlIterated(emptySnap, check.sql, bindParams, { maxRows, maxChars })
    } catch (err) {
      return {
        ok: false,
        mode: 'sql',
        error: 'SQL_EXEC_ERROR',
        columns: [],
        rowCount: 0,
        truncated: false,
        rows: [],
        text: `SQL 执行失败：${scrubLocalPaths(String(err?.message || err)).slice(0, 240)}`,
      }
    } finally {
      try { emptySnap.close() } catch { /* */ }
    }
  }

  const dbPath = isStr(db?.__factDbPath) && db.__factDbPath ? db.__factDbPath : null
  const inlineProjected = dbPath === null
    ? projectAudienceData(db, { audience: opts?.audience, tombstones: opts?.tombstones, includeFtsGrams: check.needsFts })
    : null

  const projectionGuardMs = Math.max(timeoutMs, 20_000)
  const acquired = await acquireSqlWorker(projectionGuardMs)
  if (!acquired.ws) {
    return {
      ok: false,
      mode: 'sql',
      error: acquired.timedOut ? 'SQL_TIMEOUT' : 'SQL_WORKER_CLOSED',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: acquired.timedOut
        ? `SQL 队列等待超时（>${projectionGuardMs}ms）已取消。`
        : 'SQL 子进程已在插件卸载时关闭。',
    }
  }
  const ws = acquired.ws
  const reqId = ++sqlReqSeq
  return new Promise((resolvePromise) => {
    const onTimeout = () => {
      destroySqlWorker(ws, {
        ok: false,
        mode: 'sql',
        error: 'SQL_TIMEOUT',
        columns: [],
        rowCount: 0,
        truncated: false,
        rows: [],
        text: `SQL 查询超时（>${timeoutMs}ms）已强制中止。`,
      })
    }
    const timer = setTimeout(onTimeout, projectionGuardMs)

    ws.currentReq = { reqId, resolve: resolvePromise, timer, timeoutMs, onTimeout }
    setWorkerRef(ws, true)
    try {
      ws.proc.stdin.write(JSON.stringify({
        reqId,
        dbPath,
        inlineProjected,
        sql: check.sql,
        needsFts: check.needsFts,
        params: bindParams,
        maxRows,
        maxChars,
        audience: serAud,
        tombstones: serializeTombstonesForWorker(opts?.tombstones),
      }) + '\n')
    } catch (err) {
      ws.currentReq = null
      clearTimeout(timer)
      destroySqlWorker(ws)
      resolvePromise({
        ok: false,
        mode: 'sql',
        error: 'SQL_WORKER_WRITE_ERROR',
        columns: [],
        rowCount: 0,
        truncated: false,
        rows: [],
        text: `SQL 子进程通信失败：${scrubLocalPaths(String(err?.message || err)).slice(0, 160)}`,
      })
    }
  })
}

/**
 * 已废弃的脚本沙盒接口（B1 安全修复：彻底移除 vm + 脚本模式，保留拒绝桩防止旧调用抛未定义异常）。
 */
export async function runFactCodeMode() {
  return {
    ok: false,
    mode: 'code',
    error: 'CODE_MODE_REMOVED',
    result: null,
    text: '脚本沙盒模式已移除，请改用只读 SQL（context_query 的 sql 参数）。',
  }
}

/**
 * 原语二统一入口：context_query —— 在独立无窗口子进程的当轮受众物理裁剪快照上执行只读 SELECT / WITH SQL。
 */
export async function queryContext(db, opts = {}) {
  if ((isStr(opts?.code) && opts.code.trim() !== '') || opts?.mode === 'code') {
    return runFactCodeMode()
  }
  const hasSql = isStr(opts?.sql) && opts.sql.trim() !== ''
  if (!hasSql) {
    return { ok: false, mode: 'invalid', error: 'SQL_REQUIRED', columns: [], rowCount: 0, truncated: false, rows: [], text: '请提供 sql（单条只读 SELECT 或 WITH 查询语句）。' }
  }
  const check = validateReadOnlySelectSql(opts.sql)
  if (!check.ok) {
    return {
      ok: false,
      mode: 'sql',
      error: 'SQL_REJECTED',
      columns: [],
      rowCount: 0,
      truncated: false,
      rows: [],
      text: scrubLocalPaths(`SQL 未通过只读安全校验：${check.reason}`),
    }
  }
  return runSqlInWorker(db, check, opts)
}

// ---------------------------------------------------------------- 独立无窗口 SQL 子进程与异步写子进程主循环
/**
 * 库变没变：主文件和 WAL 的时间、大小。每次写都要动其中一样，撤回也是写。
 * settled：看的那一刻，库已经静了两秒以上。文件时间有的盘只准到两秒，刚写完就认的话，
 * 紧跟着的那次等长的写（比如标上撤回）看不出来，撤掉的话会留在旧快照里。时间在将来的（钟往回拨过）也不算静。
 */
function fileStampOf(dbPath) {
  const readAt = Date.now()
  try {
    const main = nodeFs.statSync(dbPath)
    let newest = main.mtimeMs
    let wal = 'none'
    try {
      const w = nodeFs.statSync(`${dbPath}-wal`)
      // 只读打开也会顺手建一个空的 WAL，那不算写
      if (w.size > 0) {
        wal = `${w.mtimeMs}:${w.size}`
        newest = Math.max(newest, w.mtimeMs)
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err // 看不了，不等于没有
    }
    return { text: `${main.mtimeMs}:${main.size}:${wal}`, settled: readAt - newest > STAMP_SETTLED_MS }
  } catch {
    return { text: `err:${readAt}`, settled: false }
  }
}

function startSqlWorkerLoop() {
  // 独立原生内存看门狗线程：即便主线程阻塞在 C++ sqlite3_step 递归拼接中，一旦 RSS > 512MB 立即在 OS 层强杀自身进程（注意 worker_threads 中 process.exit 只退线程，必须用 process.kill(process.pid)）
  try {
    new Worker(
      'setInterval(() => { if (process.memoryUsage.rss() > 512 * 1024 * 1024) { try { process.kill(process.pid) } catch {} } }, 25)',
      { eval: true },
    ).unref()
  } catch { /* ignore if worker_threads unavailable */ }

  // 上一句用的那份快照，留给下一句。只留一份：换了库、库变了、换了读者、撤回名单变了，都先关掉旧的再投影新的，
  // 所以跑 SQL 时这个进程里开着的，只有这一句自己的读者该看的那份。
  let held = null // { key, hasFts, snap }
  let idleExitTimer = null

  const dropHeld = () => {
    try { held?.snap.close() } catch { /* */ }
    held = null
  }

  const armSelfIdleExit = () => {
    if (idleExitTimer) clearTimeout(idleExitTimer)
    idleExitTimer = setTimeout(() => {
      dropHeld()
      process.exit(0)
    }, WORKER_IDLE_EXIT_MS)
    idleExitTimer.unref?.()
  }
  armSelfIdleExit()

  const snapshotFor = (msg) => {
    const needsFts = Boolean(msg.needsFts)
    if (!msg.dbPath) {
      dropHeld()
      return buildMemorySnapshotDb(msg.inlineProjected || { facts: [], notes: [], beliefs: [] }, { includeFts: needsFts })
    }
    const stamp = fileStampOf(msg.dbPath) // 投影之前看：投影到一半有人写，下一句就认得出变了
    const key = createHash('sha256')
      .update(JSON.stringify([msg.dbPath, stamp.text, msg.audience, msg.tombstones]))
      .digest('hex')
    // 带全文索引的那份，不用索引的查询也能用；反过来要重做
    if (held !== null && held.key === key && (held.hasFts || !needsFts)) return held.snap
    dropHeld()
    const srcDb = openFactStore(msg.dbPath, { readOnly: true, busyTimeoutMs: 1500, maxRetries: 2 })
    let snap
    try {
      snap = projectAudienceSnapshot(srcDb, {
        audience: msg.audience,
        tombstones: { ids: new Set(msg.tombstones?.ids || []), markers: msg.tombstones?.markers || [] },
        includeFts: needsFts,
      })
    } finally {
      try { srcDb.close() } catch { /* 执行用户 SQL 前物理关闭源库句柄 */ }
    }
    // 大的那种在匿名临时文件里：建的时候名字就没了（Windows 上是句柄一关就删），进程怎么死都不留在盘上
    if (stamp.settled) held = { key, hasFts: needsFts, snap }
    return snap
  }

  let buf = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    armSelfIdleExit()
    buf += chunk
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      let result
      let snap = null
      try {
        snap = snapshotFor(msg)
        process.stdout.write(JSON.stringify({ reqId: msg.reqId, phase: 'exec' }) + '\n')
        result = executeSnapshotSqlIterated(
          snap,
          msg.sql,
          Array.isArray(msg.params) ? msg.params : [],
          { maxRows: msg.maxRows || 100, maxChars: msg.maxChars || 16000 },
        )
      } catch (err) {
        const em = scrubLocalPaths(String(err?.message || 'SQL 执行出错')).slice(0, 240)
        result = {
          ok: false,
          mode: 'sql',
          error: 'SQL_EXEC_ERROR',
          columns: [],
          rowCount: 0,
          truncated: false,
          rows: [],
          text: `SQL 执行失败：${em}（可用表：facts, facts_fts, notes, beliefs；辅助函数：cjk_query(词), days_between(d1, d2)）`,
        }
      } finally {
        if (snap !== null && snap !== held?.snap) {
          try { snap.close() } catch { /* */ }
        }
        armSelfIdleExit()
      }
      process.stdout.write(JSON.stringify({ reqId: msg.reqId, result }) + '\n')
    }
  })
  process.stdin.on('end', () => {
    dropHeld()
    process.exit(0)
  })
}

function startWriteWorkerLoop() {
  let idleExitTimer = null
  const armSelfIdleExit = () => {
    if (idleExitTimer) clearTimeout(idleExitTimer)
    idleExitTimer = setTimeout(() => {
      process.exit(0)
    }, WORKER_IDLE_EXIT_MS)
    idleExitTimer.unref?.()
  }
  armSelfIdleExit()

  let buf = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    armSelfIdleExit()
    buf += chunk
    let nl
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      let out
      try {
        const result = appendTurnFactsImpl(
          msg.dbPath,
          msg.payload || {},
          msg.opts || {},
          {
            busyTimeoutMs: WORKER_BUSY_TIMEOUT_MS,
            maxRetries: WORKER_MAX_RETRIES,
            maxSleepMs: 250,
          },
        )
        out = { reqId: msg.reqId, ok: true, result }
      } catch (err) {
        out = {
          reqId: msg.reqId,
          ok: false,
          error: scrubLocalPaths(String(err?.message || '后台事实写入失败')).slice(0, 240),
        }
      } finally {
        armSelfIdleExit()
      }
      process.stdout.write(JSON.stringify(out) + '\n')
    }
  })
  process.stdin.on('end', () => {
    process.exit(0)
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(SELF_FILE)) {
  if (process.argv[2] === '--sql-worker') {
    startSqlWorkerLoop()
  } else if (process.argv[2] === '--write-worker') {
    startWriteWorkerLoop()
  }
}
