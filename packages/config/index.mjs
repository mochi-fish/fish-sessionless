// @mochi-fish/config：主人和陪伴体的身份配置。
//
// 读一份 JSON（路径由参数给，或者从环境变量 FISH_IDENTITY_FILE 取），核过、整份冻住。
// 读不到、不是 JSON、有一处不对，结果就是「没有主人」：所有来话都按别人的话算。
// 不猜写法：认不得的键、写成数字的号、相对路径，一律算不对。
// 没有依赖，只用 node 内置模块；任何输入都不抛错。格式见 SCHEMA.md。
//
// schema 2 = schema 1 + 一个 bridge 段（桥用的：叫法、群、帮手模型、回复器、隐私开关、功能开关）。schema 1 的文件照读，bridge 当没有。
// 给桥的视图用 bridgeView(loadIdentity(...))：形状固定、整份冻住；整份没核过、没写主人，桥这边就没有主人、功能全关。
//
// dsh-fish 的数据放在哪、主会话是哪条（fishHomeDir、fishSessionId、sameSession）也在这里：几个插件都要找它，认法只写一份。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const SCHEMA = 2 // 最新的写法；读的时候 1 和 2 都认（SCHEMAS）
export const SCHEMAS = Object.freeze([1, 2])
export const ENV_VAR = 'FISH_IDENTITY_FILE'
export const DEFAULT_OWNER_NAME = '主人'
export const DEFAULT_COMPANION_NAME = '大肥鱼'
export const MAX_BYTES = 64 * 1024
export const LIMITS = Object.freeze({
  channels: 16, idsPerChannel: 16, chats: 32, nameChars: 32, idChars: 128, sessionIdChars: 256,
  // bridge 段
  labelChars: 24, marks: 16, groups: 200, nameTrigger: 400, helperField: 120, replierName: 40, replierNicknames: 200, replierPersona: 1000,
  urlChars: 400, privateDirs: 32,
})
/** 桥的可选功能（bridge.features 的键）。全部缺省关。 */
export const BRIDGE_FEATURES = Object.freeze([
  'helper', 'sts', 'mc', 'doubao', 'watch', 'wincu', 'teach', 'replier', 'qzoneRead', 'qzoneWrite', 'bilingual', 'desk', 'modelPin', 'life', 'heMark',
  'vrc', 'wakeWords', 'memNarrow', 'biliHumanismOnly', 'memewikiTrim', 'changeLog', 'shadowCompare',
  'dnsLimit', 'memeProbe', 'knowFirstDrop', // 网址的 DNS 解析限流排队；梗图下载链路定时自查；「你认识的…」里不写「第一次说话」
])
/** bridgeView 的键，顺序固定（测试核） */
export const BRIDGE_VIEW_KEYS = Object.freeze([
  'ok', 'why', 'ownerQq', 'label', 'fallback', 'fullName', 'marks', 'shownLike', 'selfQq', 'selfName', 'nameTrigger', 'profile',
  'groups', 'exampleGroup', 'helperModel', 'replier', 'ledgerRoot', 'blockBridgeDir', 'privateDirs', 'features', 'memSyncedUntil', 'notes',
])
/** 视图的 notes 里会有的：配置认了，但这一处桥用不上（桥照着写日志）。
 * no-qq 主人没写 QQ 号；many-qq 写了几个，只认第一个；后两个是名字桥没法用，叫法退回缺省 */
export const BRIDGE_NOTES = Object.freeze(['no-qq', 'many-qq', 'owner.displayName', 'companion.name'])

const CHANNEL_RE = /^[a-z][a-z0-9-]{0,23}$/
const GENERIC_ID_RE = /^[\x21-\x7e]{1,128}$/
const ID_RULES = Object.freeze({
  qq: { re: /^[1-9][0-9]{4,11}$/, why: '要 5–12 位数字的字符串，不以 0 开头' },
  bili: { re: /^[1-9][0-9]{0,19}$/, why: '要 1–20 位数字的字符串，不以 0 开头' },
  vrc: { re: /^usr_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, why: '要 usr_ 加小写的 uuid' },
  mc: { re: /^[A-Za-z0-9_]{3,16}$/, why: '要 3–16 个字母、数字或下划线' },
})
const CHAT_RULES = Object.freeze({
  qq: { re: /^(?:private|group):[1-9][0-9]{4,11}$/, why: '要 private:<号> 或 group:<号>' },
})
// 名字里不许有的字：控制字符、代理项、私用区、没分配的码位、行 / 段分隔符、改变文字方向的控制符
const BAD_NAME_CHAR = /[\p{Cc}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u
const SESSION_ID_RE = /^[\x21-\x7e]{1,256}$/
// 桥认的叫法（给陪伴体看的字里怎么叫主人，以及她自己的名字）：1–24 个字；词和词之间可以隔一个空格；不许有别的空白、看不见的字、
// 各种括号和引号、标签里当分隔符用的「·」「:」、路径和正则里有意思的符号；也不许正好是代词
const BRIDGE_LABEL_BAD = /[\s\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Mn}\p{Me}()（）[\]［］{}｛｝【】〔〕〖〗〘〙⦅⦆❨❩⟮⟯「」『』《》〈〉⟨⟩﹙﹚⁽⁾₍₎｟｠<>＜＞·・:：;；,，、。.．!！?？"'“”‘’`\\/|@#$%^&*=+~]/u
const BRIDGE_LABEL_NOT = new Set(['他', '她', 'TA', 'Ta', 'ta', '它', '你', '我', '您'])
const PROFILE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const MADE = new WeakSet() // 只认本模块造出来的结果：别处拼的、拷贝过的对象一律按「没有主人」算
const META = new WeakMap() // 结果 → { ownerNameSet, companionNameSet }：名字是配置里写的，还是缺省填的（bridgeView 要分）

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const isStr = (v) => typeof v === 'string'

function deepFreeze (v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) deepFreeze(v[k])
  }
  return v
}

function result (fields, meta) {
  const r = deepFreeze({
    ok: false,
    why: 'invalid',
    source: null,
    problems: [],
    schema: null,
    owner: null,
    companion: { name: DEFAULT_COMPANION_NAME, ids: Object.create(null) },
    proactiveChats: [],
    mainSession: null,
    ledgerRoot: null,
    bridge: null,
    ...fields,
  })
  MADE.add(r)
  META.set(r, Object.freeze({ ownerNameSet: meta?.ownerNameSet === true, companionNameSet: meta?.companionNameSet === true }))
  return r
}

const fail = (why, source, problems = []) => result({ ok: false, why, source, problems })

// ---------------------------------------------------------------- 核对

class Problems {
  constructor () { this.list = [] }
  add (at, why) { if (this.list.length < 50) this.list.push(at === '' ? why : `${at}：${why}`) }
}

/** 只许出现 allowed 里的键；$comment（字符串）到处都可以写，读的时候跳过。 */
function checkKeys (obj, allowed, at, P) {
  for (const k of Object.keys(obj)) {
    if (k === '$comment' && isStr(obj[k])) continue
    if (!allowed.includes(k)) P.add(at, `认不得的键（只认 ${allowed.join('、')}）`)
  }
}

function checkName (v, at, P) {
  if (!isStr(v)) { P.add(at, '要字符串'); return null }
  const n = [...v].length
  if (n < 1 || n > LIMITS.nameChars) { P.add(at, `要 1–${LIMITS.nameChars} 个字`); return null }
  if (v.trim() !== v) { P.add(at, '前后不能有空白'); return null }
  if (BAD_NAME_CHAR.test(v)) { P.add(at, '有控制字符、分隔符或方向控制符'); return null }
  return v
}

function checkIds (v, at, P) {
  if (!isPlain(v)) { P.add(at, '要对象：{ 渠道: [号, …] }'); return null }
  const out = Object.create(null)
  const keys = Object.keys(v).filter((k) => !(k === '$comment' && isStr(v[k])))
  if (keys.length > LIMITS.channels) { P.add(at, `渠道最多 ${LIMITS.channels} 个`); return null }
  for (const ch of keys) {
    const chAt = `${at}.${ch}`
    if (!CHANNEL_RE.test(ch)) { P.add(at, '渠道名要小写字母开头，只用小写字母、数字和 -，最长 24'); continue }
    const list = v[ch]
    if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.idsPerChannel) { P.add(chAt, `要 1–${LIMITS.idsPerChannel} 个号的数组`); continue }
    const rule = hasOwn(ID_RULES, ch) ? ID_RULES[ch] : null // 只认自己的键：constructor 这类原型上的名字按「别的渠道」算
    const seen = new Set()
    list.forEach((id, i) => {
      if (!isStr(id)) { P.add(`${chAt}[${i}]`, '号要写成字符串'); return }
      if (rule ? !rule.re.test(id) : !GENERIC_ID_RE.test(id)) { P.add(`${chAt}[${i}]`, rule ? rule.why : `要 1–${LIMITS.idChars} 个可见的 ASCII 字符`); return }
      if (seen.has(id)) { P.add(`${chAt}[${i}]`, '重复了'); return }
      seen.add(id)
    })
    out[ch] = [...seen]
  }
  return out
}

function countIds (ids) {
  let n = 0
  for (const ch of Object.keys(ids)) n += ids[ch].length
  return n
}

function checkOwner (v, P) {
  if (v === null) return null
  if (!isPlain(v)) { P.add('owner', '要对象，或者明写 null（没有主人）'); return null }
  checkKeys(v, ['displayName', 'ids'], 'owner', P)
  const displayName = hasOwn(v, 'displayName') ? checkName(v.displayName, 'owner.displayName', P) : DEFAULT_OWNER_NAME
  if (!hasOwn(v, 'ids')) { P.add('owner', '缺 ids'); return null }
  const ids = checkIds(v.ids, 'owner.ids', P)
  if (ids && countIds(ids) === 0) P.add('owner.ids', '至少要一个号')
  return { displayName: displayName ?? DEFAULT_OWNER_NAME, ids: ids ?? Object.create(null) }
}

function checkCompanion (v, P) {
  if (v === undefined) return { name: DEFAULT_COMPANION_NAME, ids: Object.create(null) }
  if (!isPlain(v)) { P.add('companion', '要对象'); return null }
  checkKeys(v, ['name', 'ids'], 'companion', P)
  const name = hasOwn(v, 'name') ? checkName(v.name, 'companion.name', P) : DEFAULT_COMPANION_NAME
  const ids = hasOwn(v, 'ids') ? checkIds(v.ids, 'companion.ids', P) : Object.create(null)
  return { name: name ?? DEFAULT_COMPANION_NAME, ids: ids ?? Object.create(null) }
}

function checkChats (v, P) {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > LIMITS.chats) { P.add('proactiveChats', `要数组，最多 ${LIMITS.chats} 项`); return [] }
  const out = []
  const seen = new Set()
  v.forEach((c, i) => {
    const at = `proactiveChats[${i}]`
    if (!isPlain(c)) { P.add(at, '要 { channel, chat }'); return }
    checkKeys(c, ['channel', 'chat'], at, P)
    if (!isStr(c.channel) || !CHANNEL_RE.test(c.channel)) { P.add(`${at}.channel`, '渠道名不对'); return }
    const rule = hasOwn(CHAT_RULES, c.channel) ? CHAT_RULES[c.channel] : null
    if (!isStr(c.chat) || (rule ? !rule.re.test(c.chat) : !GENERIC_ID_RE.test(c.chat))) { P.add(`${at}.chat`, rule ? rule.why : `要 1–${LIMITS.idChars} 个可见的 ASCII 字符`); return }
    const key = `${c.channel}\u0000${c.chat}`
    if (seen.has(key)) { P.add(at, '重复了'); return }
    seen.add(key)
    out.push({ channel: c.channel, chat: c.chat })
  })
  return out
}

/** 绝对路径或 ~/ 开头 → 规整后的绝对路径；别的 → null。\\ 开头的（网络路径、设备路径）不认。 */
function absPath (v, home) {
  if (!isStr(v) || v === '' || v.length > 4096 || v.includes('\u0000')) return null
  if (v.startsWith('\\\\') || v.startsWith('//')) return null
  let p = v
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) {
    if (!isStr(home) || !path.isAbsolute(home)) return null
    p = path.join(home, p.slice(1))
  }
  const absolute = process.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(p) : p.startsWith('/')
  return absolute ? path.resolve(p) : null
}

function checkMainSession (v, home, P) {
  if (v === undefined || v === null) return null
  if (!isPlain(v)) { P.add('mainSession', '要对象，或者 null'); return null }
  if (v.by === 'fish-home') {
    checkKeys(v, ['by', 'file'], 'mainSession', P)
    if (v.file === undefined) return { by: 'fish-home', file: null } // 没写：跟着 dsh-fish 走（搬过家也找得到）
    const file = absPath(v.file, home)
    if (file === null) { P.add('mainSession.file', '要绝对路径或 ~/ 开头'); return null }
    return { by: 'fish-home', file }
  }
  if (v.by === 'session-id') {
    checkKeys(v, ['by', 'id'], 'mainSession', P)
    if (!isStr(v.id) || !SESSION_ID_RE.test(v.id)) { P.add('mainSession.id', `要 1–${LIMITS.sessionIdChars} 个可见的 ASCII 字符`); return null }
    return { by: 'session-id', id: v.id }
  }
  P.add('mainSession.by', '只认 fish-home 或 session-id')
  return null
}

function checkLedgerRoot (v, home, P) {
  if (v === undefined || v === null) return null
  const p = absPath(v, home)
  if (p === null) P.add('ledgerRoot', '要绝对路径或 ~/ 开头')
  return p
}

// ---------------------------------------------------------------- bridge 段（schema 2）

/** 桥认的叫法：NFC 以后 1–24 个字、按空格隔开的每个词里没有 BRIDGE_LABEL_BAD 里的字、不是代词；不对回 null */
function labelOf (v) {
  if (!isStr(v)) return null
  const s = v.normalize('NFC')
  const n = [...s].length
  if (n < 1 || n > LIMITS.labelChars || BRIDGE_LABEL_NOT.has(s)) return null
  if (s.split(' ').some((w) => w === '' || BRIDGE_LABEL_BAD.test(w))) return null
  return s
}

/** 是不是一个桥认得的叫法（给调用方核自己的缺省值用） */
export const isBridgeLabel = (v) => labelOf(v) !== null

const LABEL_WHY = `要 1–${LIMITS.labelChars} 个字，词之间最多隔一个空格，不许有别的空白、括号、引号、标点和路径符号，也不能只是代词`

function checkLabel (v, at, P) {
  const s = labelOf(v)
  if (s === null) P.add(at, LABEL_WHY)
  return s
}

/** 冒充记号：1–16 个单字，每个字照叫法的规矩 */
function checkMarks (v, at, P) {
  const ok = Array.isArray(v) && v.length >= 1 && v.length <= LIMITS.marks &&
    v.every((c) => isStr(c) && [...c].length === 1 && !BRIDGE_LABEL_BAD.test(c))
  if (!ok) { P.add(at, `要 1–${LIMITS.marks} 个单字的数组，每个字照叫法的规矩`); return null }
  return v.slice()
}

function checkText (v, max, at, P, { empty = false } = {}) {
  if (!isStr(v) || (!empty && v === '') || v.length > max) { P.add(at, empty ? `要最多 ${max} 个字的字符串` : `要 1–${max} 个字的字符串`); return null }
  return v
}

function checkOwnerLabel (v, P) {
  if (v === undefined) return { fallback: DEFAULT_OWNER_NAME, fullName: null, marks: null, shownLike: null }
  if (!isPlain(v)) { P.add('bridge.ownerLabel', '要对象'); return null }
  checkKeys(v, ['fallback', 'fullName', 'marks', 'shownLike'], 'bridge.ownerLabel', P)
  const fallback = hasOwn(v, 'fallback') ? checkLabel(v.fallback, 'bridge.ownerLabel.fallback', P) : DEFAULT_OWNER_NAME
  const fullName = hasOwn(v, 'fullName') ? checkLabel(v.fullName, 'bridge.ownerLabel.fullName', P) : null
  const marks = hasOwn(v, 'marks') ? checkMarks(v.marks, 'bridge.ownerLabel.marks', P) : null
  const shownLike = hasOwn(v, 'shownLike') ? checkMarks(v.shownLike, 'bridge.ownerLabel.shownLike', P) : null
  if (hasOwn(v, 'shownLike') && !hasOwn(v, 'marks')) P.add('bridge.ownerLabel.shownLike', '要先写 marks')
  return { fallback, fullName, marks, shownLike }
}

function checkGroups (v, P) {
  if (v === undefined) return { allow: null, example: null, nameTrigger: null }
  if (!isPlain(v)) { P.add('bridge.groups', '要对象'); return null }
  checkKeys(v, ['allow', 'example', 'nameTrigger'], 'bridge.groups', P)
  let allow = null
  if (hasOwn(v, 'allow')) {
    const a = v.allow
    if (!Array.isArray(a) || a.length > LIMITS.groups) P.add('bridge.groups.allow', `要群号的数组，最多 ${LIMITS.groups} 个`)
    else {
      const seen = new Set()
      a.forEach((g, i) => {
        if (!isStr(g) || !ID_RULES.qq.re.test(g)) { P.add(`bridge.groups.allow[${i}]`, '群号要写成字符串：' + ID_RULES.qq.why); return }
        if (seen.has(g)) { P.add(`bridge.groups.allow[${i}]`, '重复了'); return }
        seen.add(g)
      })
      allow = [...seen]
    }
  }
  let example = null
  if (hasOwn(v, 'example')) {
    if (!isStr(v.example) || !ID_RULES.qq.re.test(v.example)) P.add('bridge.groups.example', '群号要写成字符串：' + ID_RULES.qq.why)
    else if (hasOwn(v, 'allow') && !(allow ?? []).includes(v.example)) P.add('bridge.groups.example', '要是 allow 里的一个')
    else example = v.example
  }
  let nameTrigger = null
  if (hasOwn(v, 'nameTrigger')) {
    const s = checkText(v.nameTrigger, LIMITS.nameTrigger, 'bridge.groups.nameTrigger', P)
    if (s !== null) {
      try { RegExp(s, 'i'); nameTrigger = s } catch { P.add('bridge.groups.nameTrigger', '不是合法的正则') }
    }
  }
  return { allow, example, nameTrigger }
}

function checkHelper (v, P) {
  if (v === undefined) return { model: null }
  if (!isPlain(v)) { P.add('bridge.helper', '要对象'); return null }
  checkKeys(v, ['model'], 'bridge.helper', P)
  if (!hasOwn(v, 'model')) return { model: null }
  const m = v.model
  if (!isPlain(m)) { P.add('bridge.helper.model', '要 { provider, model }'); return null }
  checkKeys(m, ['provider', 'model'], 'bridge.helper.model', P)
  const provider = checkText(m.provider, LIMITS.helperField, 'bridge.helper.model.provider', P)
  const model = checkText(m.model, LIMITS.helperField, 'bridge.helper.model.model', P)
  return { model: provider !== null && model !== null ? { provider, model } : null }
}

/** http(s) 网址，不带用户名口令；原样留着 */
function checkUrl (v, at, P) {
  if (!isStr(v) || v === '' || v.length > LIMITS.urlChars) { P.add(at, `要 1–${LIMITS.urlChars} 个字的网址`); return null }
  try {
    const u = new URL(v)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') { P.add(at, '只认 http 或 https'); return null }
    if (u.username !== '' || u.password !== '') { P.add(at, '网址里不要写用户名口令'); return null }
    return v
  } catch {
    P.add(at, '不是合法的网址')
    return null
  }
}

function checkReplier (v, P) {
  if (v === undefined || v === null) return null
  if (!isPlain(v)) { P.add('bridge.replier', '要对象，或者 null（不开回复器）'); return null }
  checkKeys(v, ['name', 'nicknames', 'persona', 'baseUrl'], 'bridge.replier', P)
  const name = checkText(v.name, LIMITS.replierName, 'bridge.replier.name', P)
  const nicknames = hasOwn(v, 'nicknames') ? checkText(v.nicknames, LIMITS.replierNicknames, 'bridge.replier.nicknames', P, { empty: true }) : ''
  const persona = hasOwn(v, 'persona') ? checkText(v.persona, LIMITS.replierPersona, 'bridge.replier.persona', P, { empty: true }) : ''
  const baseUrl = hasOwn(v, 'baseUrl') ? checkUrl(v.baseUrl, 'bridge.replier.baseUrl', P) : null
  return { name, nicknames, persona, baseUrl }
}

function checkPrivacy (v, P) {
  if (v === undefined) return { blockBridgeDir: true }
  if (!isPlain(v)) { P.add('bridge.privacy', '要对象'); return null }
  checkKeys(v, ['blockBridgeDir'], 'bridge.privacy', P)
  if (hasOwn(v, 'blockBridgeDir') && typeof v.blockBridgeDir !== 'boolean') { P.add('bridge.privacy.blockBridgeDir', '要 true 或 false'); return null }
  return { blockBridgeDir: v.blockBridgeDir !== false }
}

function checkPrivateDirs (v, home, P) {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > LIMITS.privateDirs) { P.add('bridge.privateDirs', `要路径的数组，最多 ${LIMITS.privateDirs} 个`); return [] }
  const out = []
  v.forEach((d, i) => {
    const p = absPath(d, home)
    if (p === null) { P.add(`bridge.privateDirs[${i}]`, '要绝对路径或 ~/ 开头'); return }
    if (!out.includes(p)) out.push(p)
  })
  return out
}

function checkFeatures (v, P) {
  const out = Object.create(null)
  for (const k of BRIDGE_FEATURES) out[k] = false
  if (v === undefined) return out
  if (!isPlain(v)) { P.add('bridge.features', '要对象：{ 功能名: true | false }'); return out }
  checkKeys(v, BRIDGE_FEATURES, 'bridge.features', P)
  for (const k of BRIDGE_FEATURES) {
    if (!hasOwn(v, k)) continue
    if (typeof v[k] !== 'boolean') { P.add(`bridge.features.${k}`, '要 true 或 false'); continue }
    out[k] = v[k]
  }
  return out
}

/** "YYYY-MM-DD" 而且是日历上真有的那一天 → 原样；别的（不是字符串、格式不对、没有这一天）→ null。不记错。 */
function dayOrNull (v) {
  if (!isStr(v)) return null
  const m = DAY_RE.exec(v)
  if (m === null) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (y < 1000 || mo < 1 || mo > 12 || d < 1) return null
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? v : null
}

/**
 * bridge 段 → 规整后的对象；不写回 null。
 * ctx：{ ownerNameSet, companionNameSet, owner, companion }（和主人、陪伴体那两段对着核）
 */
function checkBridge (v, home, ctx, P) {
  if (v === undefined || v === null) return null
  if (!isPlain(v)) { P.add('bridge', '要对象，或者 null'); return null }
  checkKeys(v, ['profile', 'ownerLabel', 'groups', 'helper', 'replier', 'privacy', 'privateDirs', 'features', 'memSyncedUntil'], 'bridge', P)
  let profile = null
  if (hasOwn(v, 'profile')) {
    if (!isStr(v.profile) || !PROFILE_RE.test(v.profile)) P.add('bridge.profile', '要字母或数字开头，只用字母、数字、_ 和 -，最长 64')
    else profile = v.profile
  }
  const ownerLabel = checkOwnerLabel(v.ownerLabel, P)
  const groups = checkGroups(v.groups, P)
  const helper = checkHelper(v.helper, P)
  const replier = checkReplier(v.replier, P)
  const privacy = checkPrivacy(v.privacy, P)
  const privateDirs = checkPrivateDirs(v.privateDirs, home, P)
  const features = checkFeatures(v.features, P)
  // Mem 自动存到哪一天：只是给她看的一句话里的日期，写错了当没写（null），不记错，不连累整份
  const memSyncedUntil = dayOrNull(v.memSyncedUntil)
  // 和主人、陪伴体那两段对着核：写了 bridge 段，名字就要是桥认得的叫法；全名、单字记号只给写死叫法（写了 displayName）的用
  if (ctx.ownerNameSet && ctx.owner) checkLabel(ctx.owner.displayName, 'owner.displayName', P)
  if (ctx.companionNameSet && ctx.companion) checkLabel(ctx.companion.name, 'companion.name', P)
  const fixed = ctx.ownerNameSet && ctx.owner !== null
  if (ownerLabel && ownerLabel.fullName !== null && !fixed) P.add('bridge.ownerLabel.fullName', '要先在 owner 里写 displayName')
  if (ownerLabel && ownerLabel.marks !== null && !fixed) P.add('bridge.ownerLabel.marks', '要先在 owner 里写 displayName')
  return { profile, ownerLabel, groups, helper, replier, privacy, privateDirs, features, memSyncedUntil }
}

/**
 * 从已经解析好的对象核出身份。不抛错。
 * opts：{ home }（展开 ~ 用，缺省是 os.homedir()）、{ source }（只是记在结果里）。
 */
export function validateIdentity (obj, opts = {}) {
  const source = isStr(opts?.source) ? opts.source : null
  try {
    const home = isStr(opts?.home) ? opts.home : os.homedir()
    const P = new Problems()
    if (!isPlain(obj)) return fail('invalid', source, ['整份要是一个 JSON 对象'])
    const schema = SCHEMAS.includes(obj.schema) ? obj.schema : null
    const top = ['schema', 'owner', 'companion', 'proactiveChats', 'mainSession', 'ledgerRoot']
    if (schema === 2) top.push('bridge') // schema 1 不认 bridge 段：要写它就得升到 2
    checkKeys(obj, top, '', P)
    if (schema === null) P.add('schema', `要写 ${SCHEMAS.join(' 或 ')}`)
    if (!hasOwn(obj, 'owner')) P.add('owner', '要明写：对象，或者 null（没有主人）')
    const owner = hasOwn(obj, 'owner') ? checkOwner(obj.owner, P) : null
    const companion = checkCompanion(obj.companion, P)
    const proactiveChats = checkChats(obj.proactiveChats, P)
    const mainSession = checkMainSession(obj.mainSession, home, P)
    const ledgerRoot = checkLedgerRoot(obj.ledgerRoot, home, P)
    if (owner && companion) {
      for (const ch of Object.keys(owner.ids)) {
        const theirs = companion.ids[ch] ?? []
        if (owner.ids[ch].some((id) => theirs.includes(id))) P.add(`companion.ids.${ch}`, '和 owner 的号重了')
      }
    }
    const meta = {
      ownerNameSet: isPlain(obj.owner) && hasOwn(obj.owner, 'displayName'),
      companionNameSet: isPlain(obj.companion) && hasOwn(obj.companion, 'name'),
    }
    const bridge = schema === 2 && hasOwn(obj, 'bridge') ? checkBridge(obj.bridge, home, { ...meta, owner, companion }, P) : null
    if (P.list.length > 0) return fail('invalid', source, P.list)
    return result({ ok: true, why: 'ok', source, problems: [], schema, owner, companion, proactiveChats, mainSession, ledgerRoot, bridge }, meta)
  } catch {
    return fail('invalid', source, ['核对时出错'])
  }
}

/** 从 JSON 文字核出身份（开头的 BOM 去掉）。不抛错。 */
export function parseIdentity (text, opts = {}) {
  const source = isStr(opts?.source) ? opts.source : null
  if (!isStr(text)) return fail('not-json', source)
  let obj
  try {
    obj = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return fail('not-json', source)
  }
  return validateIdentity(obj, opts)
}

/**
 * 读身份配置。不抛错。
 * opts：{ file }（优先）、{ env }（缺省 process.env，取 FISH_IDENTITY_FILE）、{ home }、{ fs }（换读文件的实现，测试用）。
 * 两样都没给 → why 'no-file'；路径不是绝对的 → 'bad-path'；读不了 → 'unreadable'；太大 → 'too-large'；
 * 不是 UTF-8 → 'not-utf8'；不是 JSON → 'not-json'；内容不对 → 'invalid'。这些结果都没有主人。
 */
export function loadIdentity (opts = {}) {
  try {
    const env = opts?.env ?? process.env ?? {}
    const home = isStr(opts?.home) ? opts.home : os.homedir()
    const F = opts?.fs ?? fs
    let raw = null
    let source = null
    if (opts?.file !== undefined && opts?.file !== null) { raw = opts.file; source = 'argument' } else if (isStr(env[ENV_VAR]) && env[ENV_VAR] !== '') { raw = env[ENV_VAR]; source = 'env' }
    if (source === null) return fail('no-file', null)
    const file = absPath(raw, home)
    if (file === null) return fail('bad-path', source)
    let buf
    try {
      const st = F.statSync(file)
      if (!st.isFile()) return fail('unreadable', source)
      if (st.size > MAX_BYTES) return fail('too-large', source)
      buf = F.readFileSync(file)
    } catch {
      return fail('unreadable', source)
    }
    if (buf.length > MAX_BYTES) return fail('too-large', source)
    let text
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf)
    } catch {
      return fail('not-utf8', source)
    }
    return parseIdentity(text, { home, source })
  } catch {
    return fail('unreadable', null)
  }
}

// ---------------------------------------------------------------- 用

const idText = (id) => (isStr(id) ? id : (Number.isSafeInteger(id) && id > 0 ? String(id) : null))

/** → 'owner' | 'companion' | 'other'。没有主人、或者结果不是本模块造的，就不会是 'owner'。 */
export function speakerOf (identity, channel, id) {
  try {
    if (!MADE.has(identity) || !isStr(channel) || !CHANNEL_RE.test(channel)) return 'other'
    const s = idText(id)
    if (s === null) return 'other'
    const mine = identity.owner?.ids?.[channel]
    if (identity.ok && Array.isArray(mine) && mine.includes(s)) return 'owner'
    const hers = identity.companion?.ids?.[channel]
    if (identity.ok && Array.isArray(hers) && hers.includes(s)) return 'companion'
    return 'other'
  } catch {
    return 'other'
  }
}

export const isOwner = (identity, channel, id) => speakerOf(identity, channel, id) === 'owner'

export function ownerName (identity) {
  return MADE.has(identity) && identity.owner ? identity.owner.displayName : DEFAULT_OWNER_NAME
}

export function companionName (identity) {
  return MADE.has(identity) ? identity.companion.name : DEFAULT_COMPANION_NAME
}

/** 把文字里的 {owner}、{companion} 换成配置里的称呼（只换一遍，换进去的字不再展开）。 */
export function fillNames (template, identity) {
  if (!isStr(template)) return ''
  const o = ownerName(identity)
  const c = companionName(identity)
  return template.replace(/\{(owner|companion)\}/g, (_, k) => (k === 'owner' ? o : c))
}

/**
 * 主会话的 id；认不出就是 null（这时没有哪条会话算主会话）。不抛错。
 * by 'session-id'：配置里写的 id。by 'fish-home'：读那个 JSON 文件的 sessionId（每次现读，dsh-fish 换会话时跟着换）；没写 file 就是 dsh-fish 数据目录里的 home.json。
 */
export function mainSessionId (identity, opts = {}) {
  try {
    if (!MADE.has(identity) || !identity.ok || identity.mainSession === null) return null
    const m = identity.mainSession
    if (m.by === 'session-id') return m.id
    if (m.file === null) return fishSessionId(opts) || null
    const id = readSmallJson(m.file, opts?.fs)?.sessionId
    return isStr(id) && SESSION_ID_RE.test(id) ? id : null
  } catch {
    return null
  }
}

/** 是不是本模块造出来的结果。 */
export const isIdentity = (v) => MADE.has(v)

// ---------------------------------------------------------------- 给桥的视图（schema 2 的 bridge 段）

const featuresOff = () => Object.freeze(Object.fromEntries(BRIDGE_FEATURES.map((k) => [k, false])))

/** 宿主的 profile：宿主自己说的 → 配置里写的 → 命令行 --profile X、--profile=X → 环境变量 DSH_PROFILE → desktop。
 * 宿主说的排最前：它现在跑的就是那一个，配置里写的可能是照抄示例的 */
function profileOf (host, written, argv, env) {
  if (isStr(host) && PROFILE_RE.test(host)) return host
  if (isStr(written) && PROFILE_RE.test(written)) return written
  const a = Array.isArray(argv) ? argv : []
  const at = a.indexOf('--profile')
  const fromArgv = at >= 0 ? a[at + 1] : a.find((x) => isStr(x) && x.startsWith('--profile='))?.slice('--profile='.length)
  if (isStr(fromArgv) && PROFILE_RE.test(fromArgv)) return fromArgv
  const fromEnv = env !== null && typeof env === 'object' ? env.DSH_PROFILE : undefined
  if (isStr(fromEnv) && PROFILE_RE.test(fromEnv)) return fromEnv
  return 'desktop'
}

/**
 * 给桥的视图：键和顺序见 BRIDGE_VIEW_KEYS，整份冻住，任何输入都不抛错。
 *
 * ok 只在这几样都成立时是 true：结果是本模块造的、整份核过（identity.ok）、有主人。ok 是 false 时（why 说是哪一样）：
 * 没有主人（ownerQq '0'）、功能全关、叫法用缺省「主人」、blockBridgeDir 是 true；
 * 只有 profile、ledgerRoot、privateDirs、memSyncedUntil 照配置给（和有没有主人无关：桥和 fish-ledger 要用同一个根，多封的目录只会更严，
 * Mem 存到哪一天只是一句实话里的日期）。
 *
 * memSyncedUntil 是 "YYYY-MM-DD" 或 null：没写、写 null、写得不合格都是 null（写错不算错，不影响有没有主人）。
 *
 * ownerQq 是 '0' = 主人没写 QQ 号（只用 Telegram、只在桌面上聊的人），QQ 上谁的话都按别人的算，别的照用；写了几个只认第一个。
 * 名字桥没法用时（带标点、太长、只是代词）只退回缺省的叫法，不连累主人的号和功能。这几处都记在 notes 里（见 BRIDGE_NOTES），桥照着写日志。
 *
 * label 是 null = 没写死叫法（照 dsh-fish 认出的称呼走，还没认出用 fallback）。
 * nameTrigger 每次现编一个 RegExp（不分大小写）；groups 是 null = 没写 allow。
 * opts：{ profile, argv, env }：profile 是宿主说的名字（有就用它）；argv、env 缺省 process.argv、process.env。都只用来定 profile。
 */
export function bridgeView (identity, opts = {}) {
  let argv
  let env
  let host
  try { host = opts?.profile } catch { host = undefined }
  try { argv = Array.isArray(opts?.argv) ? opts.argv : process.argv } catch { argv = [] }
  try { env = opts?.env ?? process.env ?? {} } catch { env = {} }
  const made = (() => { try { return MADE.has(identity) } catch { return false } })()
  const parsed = made && identity.ok === true
  const B = parsed ? identity.bridge : null
  const base = {
    ok: false,
    why: null,
    ownerQq: '0',
    label: DEFAULT_OWNER_NAME,
    fallback: DEFAULT_OWNER_NAME,
    fullName: null,
    marks: null,
    shownLike: null,
    selfQq: '0',
    selfName: null,
    nameTrigger: null,
    profile: 'desktop',
    groups: null,
    exampleGroup: null,
    helperModel: null,
    replier: null,
    ledgerRoot: null,
    blockBridgeDir: true,
    privateDirs: Object.freeze([]),
    features: featuresOff(),
    memSyncedUntil: null,
    notes: Object.freeze([]),
  }
  const done = (fields) => {
    const v = { ...base, ...fields }
    const out = {}
    for (const k of BRIDGE_VIEW_KEYS) out[k] = v[k]
    return Object.freeze(out)
  }
  try {
    base.profile = profileOf(host, B?.profile ?? null, argv, env)
    if (parsed) {
      base.ledgerRoot = identity.ledgerRoot ?? null
      base.privateDirs = Object.freeze((B?.privateDirs ?? []).slice())
      base.memSyncedUntil = B?.memSyncedUntil ?? null
    }
    if (!made) return done({ why: 'not-identity' })
    if (!identity.ok) return done({ why: isStr(identity.why) && identity.why !== 'ok' ? identity.why : 'invalid' })
    if (identity.owner === null) return done({ why: 'no-owner' })
    const notes = []
    const qq = identity.owner.ids.qq ?? []
    if (qq.length !== 1) notes.push(qq.length === 0 ? 'no-qq' : 'many-qq')
    const meta = META.get(identity) ?? { ownerNameSet: false, companionNameSet: false }
    const label = meta.ownerNameSet ? labelOf(identity.owner.displayName) : null
    if (meta.ownerNameSet && label === null) notes.push('owner.displayName')
    const selfName = meta.companionNameSet ? labelOf(identity.companion.name) : null
    if (meta.companionNameSet && selfName === null) notes.push('companion.name')
    const herQq = identity.companion.ids.qq ?? []
    const ol = B?.ownerLabel ?? null
    const g = B?.groups ?? null
    const marks = label !== null && ol?.marks ? Object.freeze(ol.marks.slice()) : null
    let nameTrigger = null
    if (isStr(g?.nameTrigger)) nameTrigger = new RegExp(g.nameTrigger, 'i')
    const rp = B?.replier ?? null
    const hm = B?.helper?.model ?? null
    return done({
      ok: true,
      why: null,
      ownerQq: qq[0] ?? '0',
      label,
      fallback: ol?.fallback ?? DEFAULT_OWNER_NAME,
      fullName: label !== null ? (ol?.fullName ?? null) : null,
      marks,
      shownLike: marks !== null && ol?.shownLike ? Object.freeze(ol.shownLike.slice()) : null,
      selfQq: herQq.length === 1 ? herQq[0] : '0',
      selfName,
      nameTrigger,
      groups: Array.isArray(g?.allow) ? Object.freeze(g.allow.slice()) : null,
      exampleGroup: g?.example ?? null,
      helperModel: hm !== null ? Object.freeze({ provider: hm.provider, model: hm.model }) : null,
      replier: rp !== null ? Object.freeze({ name: rp.name, nicknames: rp.nicknames, persona: rp.persona, baseUrl: rp.baseUrl }) : null,
      blockBridgeDir: B?.privacy ? B.privacy.blockBridgeDir !== false : true,
      features: B?.features ? Object.freeze(Object.fromEntries(BRIDGE_FEATURES.map((k) => [k, B.features[k] === true]))) : featuresOff(),
      notes: Object.freeze(notes),
    })
  } catch {
    try { return done({ ok: false, why: 'error', ownerQq: '0', features: featuresOff() }) } catch { return Object.freeze({ ok: false, why: 'error' }) }
  }
}

// ---------------------------------------------------------------- dsh-fish 的家：数据放在哪、她平时那条会话是哪条

/**
 * dsh-fish 的数据目录（里面有 home.json、config.json、home/）。次序照 dsh-fish 自己的：
 * 环境变量 DSH_FISH_HOME → 搬过家的位置文件（DSH_FISH_LOCATION，缺省 ~/.dsh-fish-location.json）里的 root → ~/.dsh-fish。
 * 在 dsh-fish 插件配置里写了 root 的，从外面看不到，要自己告诉用的那个插件：opts.dir 写了就用它。
 * 只给位置，不看在不在。不抛错；家目录都问不出来时回空串。
 * opts：{ dir, env, home, fs }。
 */
export function fishHomeDir (opts = {}) {
  try {
    const env = opts?.env ?? process.env ?? {}
    const home = isStr(opts?.home) ? opts.home : os.homedir()
    const given = isStr(opts?.dir) && opts.dir !== '' ? absPath(opts.dir, home) : null
    if (given !== null) return given
    if (isStr(env.DSH_FISH_HOME) && env.DSH_FISH_HOME !== '') return env.DSH_FISH_HOME
    const at = isStr(env.DSH_FISH_LOCATION) && env.DSH_FISH_LOCATION !== '' ? env.DSH_FISH_LOCATION : path.join(home, '.dsh-fish-location.json')
    const moved = readSmallJson(at, opts?.fs)?.root
    if (isStr(moved) && path.isAbsolute(moved.trim())) return moved.trim()
    return path.join(home, '.dsh-fish')
  } catch {
    return ''
  }
}

/** 她平时那条会话的编号，每次现读（dsh-fish 聊满轮数会换新会话）。没装 dsh-fish、还没有会话时是空串。opts 同上 */
export function fishSessionId (opts = {}) {
  const dir = fishHomeDir(opts)
  const id = dir === '' ? null : readSmallJson(path.join(dir, 'home.json'), opts?.fs)?.sessionId
  return isStr(id) && SESSION_ID_RE.test(id) ? id : ''
}

/** 两个会话编号说的是不是同一条：DSH 的编号带 session- 开头，手抄时常常漏掉。空的谁都不等 */
export function sameSession (a, b) {
  const bare = (v) => (isStr(v) ? v.trim().replace(/^session-/, '') : '')
  return bare(a) !== '' && bare(a) === bare(b)
}

/** 读一个小 JSON 对象；不在、太大、读不懂都是 null */
function readSmallJson (file, F = fs) {
  try {
    const st = F.statSync(file)
    if (!st.isFile() || st.size > MAX_BYTES) return null
    const obj = JSON.parse(String(F.readFileSync(file, 'utf8')).replace(/^\ufeff/, ''))
    return isPlain(obj) ? obj : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 证据账的根（桥和 fish-ledger 用同一个认法）

export const DEFAULT_LEDGER_DIR = '.dsh-fish-ledger'

const sameDir = (a, b) => {
  const x = path.resolve(a)
  const y = path.resolve(b)
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

/**
 * 证据账的根 → 冻住的 { root, why }；root 是 null = 没有根（不写账，门照判）。不抛错。
 * 次序：
 *   1. 配置写了 ledgerRoot（identity.ok）：环境变量 FISH_LEDGER_DIR 也给了而且指的不是同一个目录 → null（why 'conflict'）；否则用配置的（'identity'）。
 *   2. 只有 FISH_LEDGER_DIR：绝对路径就用（'env'），不是 → null（'env-relative'）。
 *   3. 缺省 <家目录>/.dsh-fish-ledger（'default'）；但 DSH_HOME 指到别处（'dsh-home'）、设了 DSH_FISH_HOME（'fish-home'）时没有缺省根
 *      （这两样多半是测试或另一份副本，不往家目录里的那本账写）。
 * opts：{ env, home }（缺省 process.env、os.homedir()）。
 */
export function ledgerRootOf (identity, opts = {}) {
  const out = (root, why) => Object.freeze({ root, why })
  try {
    const env = opts?.env ?? process.env ?? {}
    const home = isStr(opts?.home) ? opts.home : os.homedir()
    const configured = MADE.has(identity) && identity.ok === true && isStr(identity.ledgerRoot) ? identity.ledgerRoot : null
    const d = isStr(env.FISH_LEDGER_DIR) && env.FISH_LEDGER_DIR !== '' ? env.FISH_LEDGER_DIR : null
    if (configured !== null) {
      if (d !== null && !(path.isAbsolute(d) && sameDir(d, configured))) return out(null, 'conflict')
      return out(configured, 'identity')
    }
    if (d !== null) return path.isAbsolute(d) ? out(path.resolve(d), 'env') : out(null, 'env-relative')
    if (!isStr(home) || !path.isAbsolute(home)) return out(null, 'no-home')
    if (isStr(env.DSH_HOME) && env.DSH_HOME !== '') {
      const dh = absPath(env.DSH_HOME, home)
      if (dh === null || !sameDir(dh, path.join(home, '.dsh'))) return out(null, 'dsh-home')
    }
    if (isStr(env.DSH_FISH_HOME) && env.DSH_FISH_HOME !== '') return out(null, 'fish-home')
    return out(path.join(home, DEFAULT_LEDGER_DIR), 'default')
  } catch {
    return out(null, 'error')
  }
}
