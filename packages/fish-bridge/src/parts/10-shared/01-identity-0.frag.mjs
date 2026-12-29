// ---- 54. 身份（这一只是谁、主人是谁）、插件配置、状态目录 ----
// 插件配置（cordis.patch.yml 里这一项的 config）只认三个键：identityFile、stateDir、fishHome，都可省；每次挂上时读一次（改这一项的 config，宿主会自己重新挂一次）。
// 身份配置由 @mochi-fish/config 读（给桥的是 bridgeView 那一份）：插件配置的 identityFile → 环境变量 FISH_IDENTITY_FILE → 没有。只改身份配置那个文件不会重新挂，要重启 DSH。
// 失败即关：文件不在、读不懂、有一处不对 → 没有主人（OWNER_QQ 是二十个 0，route 里谁的话都按别人的算，主动找主人、卡片转给主人都不做），
// 可选功能全关，叫法用「主人」。桌面上直接打的字照旧算主人的（DSH 自己认过那是 owner）。
/** 测试副本：只有环境变量 FISH_BRIDGE_TEST=1 才算（状态写在桥旁边、证据账和门不认缺省根）；其余一律按正式装的算*/
const LB_TEST = process.env.FISH_BRIDGE_TEST === '1'
const LB_SELF_FILE = fileURLToPath(import.meta.url)
const LB_BRIDGE_DIR = dirname(LB_SELF_FILE)
/** 第 49、52 条认「是不是正式装的那一份」用：正式装的就是自己；测试副本给一个永远对不上的旁路*/
const LB_LIVE_FILE = LB_TEST ? join(LB_BRIDGE_DIR, '.fish-bridge-test-copy') : LB_SELF_FILE
const LB_CFG_KEYS = Object.freeze(['identityFile', 'stateDir', 'fishHome'])
const lbCfg = pluginConfig !== null && typeof pluginConfig === 'object' && !Array.isArray(pluginConfig) ? pluginConfig : {}
/** 插件配置里的路径：只认字符串；~ 开头按家目录展开；展开后不是绝对路径的不认（null）*/
const lbCfgPath = (k) => {
  const v = lbCfg[k]
  if (typeof v !== 'string' || v === '' || v.length > 1024 || v.includes('\0')) return null
  const p = v === '~' ? homedir() : /^~[\\/]/.test(v) ? join(homedir(), v.slice(2)) : v
  return isAbsolute(p) ? resolve(p) : null
}
/** 状态目录：插件配置的 stateDir → 测试副本是桥旁边 → <DSH_HOME>/fish-bridge。解出来在任何 node_modules 下面就不起（apply 什么都不挂）*/
const LB_STATE_DIR = lbCfgPath('stateDir') ?? (LB_TEST ? LB_BRIDGE_DIR : join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'fish-bridge'))
const LB_STATE_OK = !LB_STATE_DIR.split(/[\\/]+/).some((seg) => seg.toLowerCase() === 'node_modules')
if (LB_STATE_OK) { try { mkdirSync(LB_STATE_DIR, { recursive: true }) } catch { /* 建不出来：状态写不进去，写失败照旧只计数*/ } }
/** 状态文件、开关文件都在状态目录里，文件名保留 local-bridge. 前缀（数据能直接搬）*/
const stateFile = (file) => join(LB_STATE_DIR, file)
// 按「文件变没变」缓存的几处共用这一套判法（回复器配置、context-hide、home.json、bili-scroll 的 seen.md 和日报目录）。
// 只比修改时间不够：文件时间按时钟节拍走（Windows、Linux 上都是几毫秒一跳），同一拍里接连写两次，mtimeMs 一样，第二次就认不出；
// 写进去的长度也一样时，size 也帮不上。照 git 对付「racy git」的办法：读之前记下当时的钟（readAt），
// 判「没变」要 mtimeMs、size 都和上次一样，而且上次读时文件已经稳了（readAt - mtimeMs > LB_RACY_MS）。
// 没稳的那份每次都重读，重读以后照新的 readAt 再判：只有刚写完那两秒里多读几次，之后和原来一样只 stat 不读。
// 2 秒也盖得住 FAT 的 2 秒精度。钟比文件时间慢（readAt 偏小）只会多读，不会漏。
const LB_RACY_MS = 2000
/** 现在的戳：{ mtimeMs, size, readAt }；不在、stat 不了回 null。目录也照这样（日报目录有没有新文件看它的 mtime）。readAt 取在 stat 之前（偏早只会多读）*/
const lbStamp = (p) => {
  const readAt = Date.now()
  try {
    const st = statSync(p)
    return { mtimeMs: st.mtimeMs, size: st.size, readAt }
  } catch { return null }
}
/** 上次读时记的戳 prev、现在的戳 now：能不能照旧用上次读出来的。还没读过（prev 是 undefined）不能；两次都不在算没变*/
const lbStampSame = (prev, now) => {
  if (prev === undefined) return false
  if (prev === null || now === null) return prev === now
  return prev.mtimeMs === now.mtimeMs && prev.size === now.size && prev.readAt - prev.mtimeMs > LB_RACY_MS
}
const lbCfgStatus = Object.freeze({
  keys: Object.keys(lbCfg).filter((k) => LB_CFG_KEYS.includes(k)),
  unknown: Object.keys(lbCfg).filter((k) => !LB_CFG_KEYS.includes(k)).length,
  bad: LB_CFG_KEYS.filter((k) => lbCfg[k] !== undefined && lbCfgPath(k) === null),
  stateOk: LB_STATE_OK,
  test: LB_TEST,
})
const LB_IDENTITY_FILE = lbCfgPath('identityFile')
const LB_FEATURE_KEYS = Object.freeze([...FISH_CONFIG.BRIDGE_FEATURES])
const LB_LABEL_DEFAULT = typeof FISH_CONFIG.DEFAULT_OWNER_NAME === 'string' ? FISH_CONFIG.DEFAULT_OWNER_NAME : '主人' // 没配置、配置不对时的叫法
const LB_LABEL_MAX = 24 // 和 @mochi-fish/config 的 LIMITS.labelChars 一样
// 叫法里不许有的：空白、控制字符、看不见的字、各种括号和引号、标签里当分隔符用的「·」「:」、路径和正则里有意思的符号
const LB_LABEL_BAD = /[\s\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Mn}\p{Me}()（）[\]［］{}｛｝【】〔〕〖〗〘〙⦅⦆❨❩⟮⟯「」『』《》〈〉⟨⟩﹙﹚⁽⁾₍₎｟｠<>＜＞·・:：;；,，、。.．!！?？"'“”‘’`\\/|@#$%^&*=+~]/u
const LB_LABEL_NOT = new Set(['他', '她', 'TA', 'Ta', 'ta', '它', '你', '我', '您'])
const lbStr = (v, max) => typeof v === 'string' && v !== '' && v.length <= max
const lbLabelOk = (v) => {
  if (typeof v !== 'string') return null
  const s = v.normalize('NFC').trim()
  const n = [...s].length
  if (n < 1 || n > LB_LABEL_MAX || LB_LABEL_BAD.test(s) || LB_LABEL_NOT.has(s)) return null
  return s
}
/** 宿主自己说的 profile（ctx.get('profileContext')）：名字和目录。它现在跑的就是这一个，排在身份配置前面；老宿主没有就是 null*/
const LB_HOST_PROFILE = typeof host?.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(host.name) ? host.name : null
const LB_HOST_DIR = typeof host?.dir === 'string' && isAbsolute(host.dir) ? host.dir : null
/** 读身份配置、取给桥的视图。不抛错；ok 不是 true 时只有 profile、ledgerRoot、privateDirs 照配置给*/
let LB_IDENTITY_OBJ = null // loadIdentity 给的那一份（ledgerRootOf 只认它亲手造的）
const lbIdLoad = () => {
  try {
    const id = FISH_CONFIG.loadIdentity(LB_IDENTITY_FILE !== null ? { file: LB_IDENTITY_FILE } : {})
    LB_IDENTITY_OBJ = id
    const v = FISH_CONFIG.bridgeView(id, { profile: LB_HOST_PROFILE })
    if (v === null || typeof v !== 'object') return { ok: false, why: 'view' }
    if (v.ok === true && v.features !== null && typeof v.features === 'object' && /^(?:0|[1-9]\d{4,11})$/.test(String(v.ownerQq))) return v // '0' 是主人没写 QQ
    return {
      ok: false,
      why: typeof v.why === 'string' && v.why !== '' ? v.why : 'invalid',
      profile: typeof v.profile === 'string' ? v.profile : null,
      ledgerRoot: typeof v.ledgerRoot === 'string' && isAbsolute(v.ledgerRoot) ? v.ledgerRoot : null,
      privateDirs: Array.isArray(v.privateDirs) ? v.privateDirs.filter((d) => typeof d === 'string' && isAbsolute(d)) : [],
      memSyncedUntil: typeof v.memSyncedUntil === 'string' ? v.memSyncedUntil : null,
    }
  } catch {
    return { ok: false, why: 'error' }
  }
}
const LB_ID = lbIdLoad()
/** 认不认得主人的 QQ。身份配置能用、但主人没写 QQ 时是 false：'0' 不是谁的号，QQ 上谁的话都按别人的算*/
const LB_OWNER_KNOWN = LB_ID.ok === true && LB_ID.ownerQq !== '0'
const LB_FEAT = LB_ID.ok ? LB_ID.features : Object.freeze(Object.fromEntries(LB_FEATURE_KEYS.map((k) => [k, false])))
/** 她的 DSH profile 叫什么：宿主说的；老宿主没说照身份配置里写的、命令行（--profile X）、环境变量 DSH_PROFILE，都没有是 desktop*/
const LB_PROFILE = (() => {
  if (LB_HOST_PROFILE !== null) return LB_HOST_PROFILE
  if (typeof LB_ID.profile === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(LB_ID.profile)) return LB_ID.profile
  const at = process.argv.indexOf('--profile')
  const a = at >= 0 ? process.argv[at + 1] : undefined
  const e = process.env.DSH_PROFILE
  const ok = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)
  return ok(a) ? a : ok(e) ? e : 'desktop'
})()
const LB_SELF_QQ = LB_ID.ok ? LB_ID.selfQq : '0'
// 没有主人的 QQ 时写二十个 0：后面到处拿它比「是不是主人」，这样谁都比不上。不能写 '0'：有的 OneBot 把认不出的人报成 0 号，那就成了主人
const LB_OWNER_QQ = LB_OWNER_KNOWN ? LB_ID.ownerQq : '0'.repeat(20)
const LB_LABEL_FIXED = LB_ID.ok ? LB_ID.label : LB_LABEL_DEFAULT // 写死的叫法；null 是照 dsh-fish 认出的称呼走
const LB_LABEL_DERIVE = LB_LABEL_FIXED === null
const LB_LABEL_FALLBACK = LB_ID.ok ? LB_ID.fallback : LB_LABEL_DEFAULT
const LB_SELF_NAME = LB_ID.ok ? LB_ID.selfName : null
const LB_MARKS_SINGLE = LB_ID.ok && LB_ID.label !== null && Array.isArray(LB_ID.marks)
const LB_HELPER_MODEL = LB_ID.ok ? LB_ID.helperModel : null
const LB_BLOCK_BRIDGE_DIR = LB_ID.ok ? LB_ID.blockBridgeDir : true
/** 证据账的根：身份配置里写了 ledgerRoot 就当 FISH_LEDGER_DIR 交给第 49、52 条的判法（逐条同语义）；没写照缺省的判法*/
const LB_LEDGER_ENV = () => (typeof LB_ID.ledgerRoot === 'string' && LB_ID.ledgerRoot !== '' ? { ...process.env, FISH_LEDGER_DIR: LB_ID.ledgerRoot } : { ...process.env })
/** 正式装的证据账根：@mochi-fish/config 的 ledgerRootOf（身份配置的 ledgerRoot → FISH_LEDGER_DIR → 缺省根；DSH_HOME 不是家目录下的 .dsh、给了 DSH_FISH_HOME 都没有根），
 * 和 fish-ledger 0.2.5 的身份配置模式同一个算法、同一份身份配置，两边落在同一个根。不抛*/
const lbLedgerRootOf = () => {
  try {
    const r = FISH_CONFIG.ledgerRootOf(LB_IDENTITY_OBJ, { env: process.env, home: homedir() })
    return typeof r?.root === 'string' && r.root !== '' ? { root: r.root, why: 'live' } : { root: null, why: String(r?.why ?? 'error') }
  } catch {
    return { root: null, why: 'error' }
  }
}
/** 第 64 条：身份配置里多封的目录（bridge.privateDirs，绝对路径）；代码里只留通用的几样（DSH、证据账根、trillion-context / billion-context 的状态、状态目录）*/
const LB_PRIVATE_DIRS = Object.freeze(Array.isArray(LB_ID.privateDirs) ? LB_ID.privateDirs.filter((d) => typeof d === 'string' && isAbsolute(d)) : [])
// 关着的可选功能，她那边连工具名都藏起来（防着以后）
const LB_FEATURE_HIDDEN_TOOLS = Object.freeze([
  ...(LB_FEAT.doubao ? [] : ['doubao_paint', 'doubao_status']),
  ...(LB_FEAT.watch ? [] : ['screen_look', 'hear_now', 'hear_recent', 'hearing', 'mouth_say']),
  ...(LB_FEAT.qzoneRead ? [] : ['qzone_read']),
  ...(LB_FEAT.qzoneWrite ? [] : ['qzone_write']),
])
const LB_WINCU_NAME = /^mcp__(?:.+__windows_computer_use_|wincu__)/
const lbFeatureHidden = (n) => !LB_FEAT.wincu && LB_WINCU_NAME.test(String(n ?? ''))
/** im_send 的说明：bilingual 关着时说成只有 text 一个正文参数*/
const lbImText = (s) => (LB_FEAT.bilingual ? s : s.replace('text_ja_jp 和 text_zh_cn 都要填，是同一句话的日语和中文，先写日语那句；发出去的只有 text_zh_cn。', 'text 填要发的那句话，纯文本，发出去的就是它。').replaceAll('text_zh_cn', 'text'))

// 叫法：写死的就一直是它；没写死就照 dsh-fish 从她自己的事件里认出的称呼（deriveSelf.name），还没认出是「管理员」。
// 认出过的叫法都记着（local-bridge.owner-label.json）：以前写进消息里的标签还认得出来。route 时写进消息的标签不再改；
// 桌面打字的抬头是请求时现贴的，按消息记住第一次贴的那一份（改了会让 trillion-context 给旧消息换 id）。系统提示、工具说明每次现读。
const LB_LABEL_FILE = stateFile('local-bridge.owner-label.json')
const LB_LABEL_SEEN_MAX = 16
const LB_DESK_KEEP = 20000
const LB_REFRESH_MS = 20_000
const lbLabel = { current: null, seen: [], desk: new Map() }
const lbIdStatus = {
  file: LB_ID.ok ? 'ok' : LB_ID.why, config: lbCfgStatus, profile: LB_PROFILE, owner: LB_OWNER_KNOWN, notes: LB_ID.ok ? LB_ID.notes : [], labelMode: LB_LABEL_DERIVE ? 'derive' : 'fixed',
  label: LB_LABEL_DERIVE ? 'fallback' : 'fixed', relabeled: 0, refreshed: 0, deskFrozen: 0, lastError: '',
  features: Object.keys(LB_FEAT).filter((k) => LB_FEAT[k]),
}
const lbLabelLoad = () => {
  if (!LB_LABEL_DERIVE) return
  try {
    const j = JSON.parse(readFileSync(LB_LABEL_FILE, 'utf8'))
    const cur = j?.current === null ? null : lbLabelOk(j?.current)
    lbLabel.current = cur === LB_LABEL_FALLBACK ? null : cur
    lbLabel.seen = (Array.isArray(j?.seen) ? j.seen : []).map(lbLabelOk).filter((x) => x !== null).slice(-LB_LABEL_SEEN_MAX)
    for (const p of Array.isArray(j?.desk) ? j.desk : []) {
      if (Array.isArray(p) && p.length === 2 && lbStr(p[0], 300) && lbStr(p[1], 200)) lbLabel.desk.set(p[0], p[1])
    }
  } catch { /* 没有就从「管理员」开始*/ }
  if (lbLabel.current !== null && !lbLabel.seen.includes(lbLabel.current)) lbLabel.seen.push(lbLabel.current)
  lbIdStatus.label = lbLabel.current === null ? 'fallback' : 'derived'
}
const lbLabelSave = () => {
  if (!LB_LABEL_DERIVE) return
  try {
    while (lbLabel.desk.size > LB_DESK_KEEP) lbLabel.desk.delete(lbLabel.desk.keys().next().value)
    const tmp = `${LB_LABEL_FILE}.tmp`
    writeFileSync(tmp, JSON.stringify({ v: 1, current: lbLabel.current, seen: lbLabel.seen, desk: [...lbLabel.desk] }))
    renameSync(tmp, LB_LABEL_FILE)
  } catch (err) { lbIdStatus.lastError = `${new Date().toISOString()} 存叫法失败：${String(err?.message ?? err).slice(0, 120)}` }
}
/** 身份这一块要跟装的人说的话 [{ level, text }]，挂上时各说一次。只说哪一格、为什么，不带配置里写的值*/
const LB_ID_WHY = Object.freeze({
  'bad-path': '路径要写绝对的（或 ~/ 开头）', unreadable: '文件不在，或者没有权限读', 'too-large': '文件超过 64 KB', 'not-utf8': '文件不是 UTF-8 编码',
  'not-json': '文件不是合格的 JSON', invalid: '有写错的地方', 'no-owner': '没写 owner（主人）',
})
const lbIdNotices = () => {
  const out = []
  const badPath = lbCfgStatus.bad.includes('identityFile')
  if (LB_ID.ok) {
    for (const n of Array.isArray(LB_ID.notes) ? LB_ID.notes : []) {
      if (n === 'no-qq') out.push({ level: 'info', text: `身份配置里主人没写 QQ 号：QQ 上谁的话都按别人的算，主动找${OWNER()}、把问话卡片转到 QQ 这些不做。桌面和 Telegram 照常` })
      else if (n === 'many-qq') out.push({ level: 'warn', text: '身份配置里主人写了几个 QQ 号：桥只认第一个，别的号发来的按别人的话算' })
      else if (n === 'owner.displayName') out.push({ level: 'warn', text: `身份配置里主人的称呼桥用不上（太长，或者有空格、标点）：桥写的字里先叫「${LB_LABEL_FALLBACK}」，别的照用` })
      else if (n === 'companion.name') out.push({ level: 'warn', text: '身份配置里她的名字桥用不上（太长，或者有空格、标点）：给帮手看的字里先叫「她」，别的照用' })
    }
    return out
  }
  if (LB_ID.why === 'no-file' && !badPath) {
    return [{ level: 'info', text: '没写身份配置：QQ 上谁的话都按别人的算，要认主人的功能不开，别的照常。要写就新建一个 JSON 文件 {"schema":2,"owner":{"displayName":"你的称呼","ids":{"qq":["你的 QQ 号"]}}}，再到 cordis.patch.yml 给 fish-bridge 写 config: { identityFile: 这个文件的绝对路径 }' }]
  }
  const problems = (Array.isArray(LB_IDENTITY_OBJ?.problems) ? LB_IDENTITY_OBJ.problems : []).slice(0, 5)
  const at = badPath ? '插件配置的 identityFile' : LB_IDENTITY_FILE ?? `环境变量 ${FISH_CONFIG.ENV_VAR} 指的文件`
  return [{ level: 'warn', text: `身份配置没用上：${LB_ID_WHY[badPath ? 'bad-path' : LB_ID.why] ?? `读的时候出错（${LB_ID.why}）`}（${at}）。${problems.length > 0 ? `${problems.join('；')}。` : ''}QQ 上谁的话都按别人的算，可选功能都不开。改好以后重启 DSH` }]
}
lbLabelLoad()
/** 给她看的字里主人叫什么（同步，读的是缓存）*/
const OWNER = () => (LB_LABEL_DERIVE ? lbLabel.current ?? LB_LABEL_FALLBACK : LB_LABEL_FIXED)
/** 全名；没有就是叫法*/
const OWNER_FULL = () => (!LB_LABEL_DERIVE && LB_ID.ok && LB_ID.fullName !== null ? LB_ID.fullName : OWNER())
/** 认过的所有叫法（长的在前）：认旧标签、认冒充记号用*/
const OWNER_LABELS = () => {
  if (!LB_LABEL_DERIVE) return [LB_LABEL_FIXED]
  const all = new Set([...(lbLabel.current === null ? [] : [lbLabel.current]), ...lbLabel.seen, LB_LABEL_FALLBACK])
  return [...all].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
}
const lbReEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * 第 64 条：身份配置里多封的目录（bridge.privateDirs）在命令行、grep 文字里怎么认：按目录名（最后一段）认，
 * 前面是开头、路径分隔、空白、引号、~ 或冒号，后面不再接名字里的字。和原来写死的几样（.dsh-fish-ledger 等）一样只认名字，不认整条路径
 */
const LB_PRIVATE_DIR_RES = Object.freeze(LB_PRIVATE_DIRS
  .map((d) => d.split(/[\\/]+/).filter((x) => x !== '').pop())
  .filter((n) => typeof n === 'string' && n.length >= 3 && !/^[A-Za-z]:$/.test(n))
  .map((n) => new RegExp(`(?:^|[\\\\/\\s"'\`~:])${lbReEsc(n)}(?![\\w.-])`, 'i')))
let lbAltCache = null
/** 正则里的「主人」换成这个（已转义的几种叫法，用 | 连起来）*/
const OWNER_ALT = () => {
  if (lbAltCache === null) lbAltCache = OWNER_LABELS().map(lbReEsc).join('|')
  return lbAltCache
}
/** 这一只自己的名字：写了才用；没写就说「她」（只出现在给帮手看的字里）*/
const SELF_NAME = () => LB_SELF_NAME ?? '她'
/** 工具说明里举例用的群号*/
const EXAMPLE_GROUP = () => (LB_ID.ok && LB_ID.exampleGroup !== null ? LB_ID.exampleGroup : '10000')
const lbRelabelFns = []
/** 叫法变了要重算的模块级的字（const 改成 let 的那些）*/
const lbOnRelabel = (fn) => { lbRelabelFns.push(fn) }
/**
 * 带叫法的正则：写死叫法时就是一个普通的 RegExp（和原来的字面量同源同义）；照 dsh-fish 走时是一个代理，每次用都按眼下认过的叫法现拼
 * （按拼出来的源缓存，同一份叫法只编一次）。test / exec / replace / match / split / source / lastIndex 都转给眼下那一个
*/
const lbDynRe = (fn, flags) => {
  if (!LB_LABEL_DERIVE) return new RegExp(fn(), flags)
  let src = null
  let re = null
  const cur = () => {
    const s = fn()
    if (s !== src) { src = s; re = new RegExp(s, flags) }
    return re
  }
  return new Proxy(cur(), {
    get (_t, k) { const r = cur(); const v = Reflect.get(r, k, r); return typeof v === 'function' ? v.bind(r) : v },
    set (_t, k, v) { return Reflect.set(cur(), k, v) },
  })
}
const lbLabelSet = (name) => {
  const was = OWNER()
  const cur = name === LB_LABEL_FALLBACK ? null : name
  let added = false
  if (cur !== null && !lbLabel.seen.includes(cur)) {
    lbLabel.seen.push(cur)
    if (lbLabel.seen.length > LB_LABEL_SEEN_MAX) lbLabel.seen.shift()
    added = true
  }
  lbLabel.current = cur
  lbIdStatus.label = cur === null ? 'fallback' : 'derived'
  if (OWNER() === was && !added) return false
  lbAltCache = null
  lbIdStatus.relabeled += 1
  for (const fn of lbRelabelFns) { try { fn() } catch { /* 一条算不出不连累别的*/ } }
  lbLabelSave()
  return true
}
let lbFishMods = null
let lbRefreshAt = 0
let lbRefreshing = null
let lbEventsSig = ''
/** dsh-fish 的 lib：和第 20 条同一份（peerDir 按 PEER_FISH 的次序找）*/
const lbFishLib = () => {
  return join(peerDir(PEER_FISH), 'lib')
}
/** 照 dsh-fish 从她的事件里认出的称呼更新叫法。事件流没变（大小、修改时间）不重算；LB_REFRESH_MS 里最多一次（force 不管这个）*/
const lbOwnerRefresh = (force = false) => {
  if (!LB_LABEL_DERIVE) return Promise.resolve(false)
  if (lbRefreshing !== null) return lbRefreshing
  if (!force && Date.now() - lbRefreshAt < LB_REFRESH_MS) return Promise.resolve(false)
  lbRefreshAt = Date.now()
  lbRefreshing = (async () => {
    if (lbFishMods === null) {
      const load = (f) => import(pathToFileURL(join(lbFishLib(), f)).href)
      const [store, derive, settings] = await Promise.all(['store.js', 'derive.js', 'settings.js'].map(load))
      if (typeof store.readEvents !== 'function' || typeof store.paths !== 'function' || typeof derive.deriveSelf !== 'function' || typeof settings.loadConfig !== 'function') {
        throw new Error('dsh-fish 的 store / derive / settings 接口对不上')
      }
      lbFishMods = { store, derive, settings }
    }
    const { store, derive, settings } = lbFishMods
    let sig = 'none'
    try { const st = statSync(store.paths().events); sig = `${st.size}:${st.mtimeMs}` } catch { /* 还没有事件流*/ }
    if (sig === lbEventsSig) return false
    const { events } = await store.readEvents()
    const { config } = await settings.loadConfig()
    const name = derive.deriveSelf(Array.isArray(events) ? events : [], { growthDays: config?.growthDays })?.name
    lbEventsSig = sig
    lbIdStatus.refreshed += 1
    return lbLabelSet(lbLabelOk(name) ?? LB_LABEL_FALLBACK)
  })().catch((err) => {
    lbIdStatus.lastError = `${new Date().toISOString()} 认称呼失败：${String(err?.message ?? err).slice(0, 120)}`
    return false
  }).finally(() => { lbRefreshing = null })
  return lbRefreshing
}
/** 最多等 ms 毫秒（等不到先用眼下的叫法，后台接着认）*/
const lbOwnerRefreshCapped = (ms) => {
  if (!LB_LABEL_DERIVE) return Promise.resolve(false)
  let t
  return Promise.race([lbOwnerRefresh(false), new Promise((r) => { t = setTimeout(() => r(false), ms); t.unref?.() })]).finally(() => clearTimeout(t))
}
/** 桌面打字的抬头：照 dsh-fish 走时，同一条消息一直用第一次贴上的那一份*/
const lbDeskLabelFor = (m, label) => {
  if (!LB_LABEL_DERIVE) return label
  let key = null
  if (typeof m?.id === 'string' && m.id !== '' && m.id.length <= 200) key = `i:${m.id}`
  else {
    const first = (Array.isArray(m?.content) ? m.content : []).find((b) => b?.type === 'text' && typeof b.text === 'string')
    if (first !== undefined) key = `h:${createHash('sha256').update(first.text, 'utf8').digest('hex').slice(0, 32)}`
  }
  if (key === null) return label
  const had = lbLabel.desk.get(key)
  if (typeof had === 'string') return had
  lbLabel.desk.set(key, label)
  lbIdStatus.deskFrozen += 1
  lbLabelSave()
  return label
}
// 多字叫法的冒充记号（第 42、43 条的扫法推广到一串字：字和字之间夹看不见的字也算）。单字、写死叫法的照原来那套
const lbMarkTokens = () => OWNER_LABELS().map((t) => [...t].map((ch) => ownerMarkNorm(ch)))
const lbShownTokens = () => [...lbMarkTokens(), ['你']]
const ownerMarksOffMulti = (s, tokens) => {
  const src = String(s ?? '')
  const out = []
  const cls = []
  const nrm = []
  const vis = [] // vis[k]：k 及以前最近一个看得见的字的下标，没有是 -1
  const back = (k) => (k >= 0 ? vis[k] : -1)
  let hit = false
  for (const ch of src) {
    const c = ownerMarkClass(ch)
    if (c === 'c') {
      let cut = -1
      for (const tok of tokens) {
        let j = back(out.length - 1)
        let t = tok.length - 1
        while (t >= 0 && j >= 0 && cls[j] !== 'o' && cls[j] !== 'c' && nrm[j] === tok[t]) { t -= 1; j = back(j - 1) }
        if (t < 0 && j >= 0 && cls[j] === 'o') { cut = j; break }
      }
      if (cut >= 0) { out.length = cut; cls.length = cut; nrm.length = cut; vis.length = cut; hit = true; continue }
    }
    vis.push(c === 'i' ? (out.length > 0 ? vis[out.length - 1] : -1) : out.length)
    out.push(ch)
    cls.push(c)
    nrm.push(ownerMarkNorm(ch))
  }
  return { text: hit ? out.join('') : src, hit }
}
const ownerLikeBaseMulti = (name, tokens) => {
  const v = []
  for (const ch of String(name ?? '')) {
    const c = ownerMarkClass(ch)
    if (c === 'i') continue
    v.push([ch, c, ownerMarkNorm(ch)])
    if (v.length > 40) return null
  }
  for (const tok of tokens) {
    if (v.length < tok.length || !tok.every((x, i) => v[i][2] === x)) continue
    const base = v.slice(0, tok.length).map((x) => x[0]).join('')
    if (v.length === tok.length) return { base, numbered: false }
    const rest = v.slice(tok.length)
    if (rest.length >= 3 && rest[0][1] === 'o' && rest[rest.length - 1][1] === 'c' && rest.slice(1, -1).every((x) => x[1] === 'd')) return { base, numbered: true }
  }
  return null
}

const HIDDEN = Object.freeze(LB_FEAT.biliHumanismOnly ? ['bili_look', 'bili_watch', 'bili_speak', 'bili_sub'] : []) // 功能开关 biliHumanismOnly；第 51 条：bili_sub 是 dsh-fish 1.0 的新工具
const HIDDEN_REASON = '该工具已停用：B 站相关功能请改用 bili_humanism_* 或 bili-scroll 的 bili_* 工具。'

// Nowledge Mem（dsh-mcp-client，serverName nowledge_mem）的工具名前缀
const MEM_PREFIX = 'mcp__nowledge_mem__'
const MEM_FISH_HIDDEN = Object.freeze(!LB_FEAT.memNarrow ? [] : [
  'read_context_bundle', // nowledge-mem 组件每个会话开头已经注入
  // 第 47 条：原来写的理由「nowledge-mem 组件每轮结束已经自动同步」不成立了：桌面 profile 里 syncOnTurnEnd 是 false，
  // Mem 里的对话原文停在 。整段存对话要不要还给她，主人还没定，先藏着；身份段 Mem 那段也不再拿「会自动同步」当理由
  'sync_thread',
  // 记忆审核与维护：要主人本人拍板，或交给 Mem 自己做
  'list_timeline_reviews', 'resolve_timeline_review', 'memory_evolves_revise', 'trigger_memory_catchup',
  'check_claims', 'visibility_reason',
].map((n) => MEM_PREFIX + n))
let MEM_HIDDEN_REASON = ('这个 Nowledge Mem 工具在鱼的会话里停用了：记忆的审核和维护由 Mem 自己或' + OWNER() + '本人处理；整段对话存不存进 Mem，现在由' + OWNER() + '定。'); lbOnRelabel(() => { MEM_HIDDEN_REASON = ('这个 Nowledge Mem 工具在鱼的会话里停用了：记忆的审核和维护由 Mem 自己或' + OWNER() + '本人处理；整段对话存不存进 Mem，现在由' + OWNER() + '定。') })
// 第 40 条：Mem 的自动回忆只在引起它的那一轮带着。第 41 条：按会话分开记，每个会话最多记几块（满了新来的丢，不挤旧的）；
// 过期从最后一次用到算起（防着那条会话的 turn/end 一直没来；一轮里每一步都会用到，同一轮里不会中途掉）
const MEM_RECALL_KEEP = 8
const MEM_RECALL_TTL_MS = 2 * 3600_000
// 第 41 条：Mem 的自动回忆是不是收到的话自己的字引起的，照 nowledge 自己的判法（src/recall.js 的 shouldRecallForPrompt）：
// 只有「继续」「接着」这类的不算（CONTINUATION_ONLY_PATTERN 照抄，nowledge 没导出它），再拿它的词表 DEFAULT_PROMPT_RECALL_PATTERN 看。
// 用来看收到的话自己的字能不能触发它（nowledge 拿这一步 source.kind 为 user 的消息的字当触发词和搜索词，桥的抬头、信封、附来的几句也在里面）。
// 词表不照抄：apply 时从装着的 nowledge 包（profile 的 node_modules 里，名字见 MEM_RECALL_PEER）现读 src/recall.js，照它的编法 new RegExp(…, 'iu')；
// 读不到就当这一样没开（触发不了，回忆一律不带），桥里不留备份。读的结果在 status.memRecallWords（state on / missing / bad / loading，via require / import，词表的 sha 前 16 位）。
// 先同步 require（Node 22.12 起能 require 不带顶层 await 的 ES 模块），不支持时退到异步 import（读完之前算触发不了）。
// profile 里给 nowledge 写了 promptRecallPattern 的话这里不跟（status.memSwitches.pattern 是 true）
const MEM_RECALL_PEER = Object.freeze(['nowledge-mem-deepseek-harness'])
let MEM_RECALL_WORDS = null
const memRecallWordsStat = { state: 'unread', via: null, flags: 'iu', sha: null, source: null, error: '' }
const memRecallWordsTake = (m, via) => {
  const p = m?.DEFAULT_PROMPT_RECALL_PATTERN
  if (typeof p !== 'string' || p === '') throw new Error('recall.js 没有导出字符串 DEFAULT_PROMPT_RECALL_PATTERN')
  MEM_RECALL_WORDS = new RegExp(p, 'iu')
  memRecallWordsStat.state = 'on'
  memRecallWordsStat.via = via
  memRecallWordsStat.source = MEM_RECALL_WORDS.source
  memRecallWordsStat.sha = createHash('sha256').update(p).digest('hex').slice(0, 16)
}
const memRecallWordsBad = (err) => {
  MEM_RECALL_WORDS = null
  memRecallWordsStat.state = 'bad'
  memRecallWordsStat.error = String(err?.message ?? err).slice(0, 160)
}
/** 读装着的 nowledge 的词表（只读 src/recall.js 这一个文件：它不 import 别的、不碰宿主）。只读一次；不抛。回一个读完（含失败）就落定的 Promise*/
const memRecallWordsLoad = () => {
  if (memRecallWordsStat.state !== 'unread') return Promise.resolve()
  const file = join(peerDir(MEM_RECALL_PEER), 'src', 'recall.js')
  if (!existsSync(file)) {
    memRecallWordsStat.state = 'missing'
    return Promise.resolve()
  }
  try {
    memRecallWordsTake(createRequire(import.meta.url)(file), 'require')
    return Promise.resolve()
  } catch (err) {
    // 同步读不了（宿主的 Node 不能 require ES 模块，或者别的）：退到异步 import 再试一次，那次也不行才算「读不到」
    memRecallWordsStat.error = 'require: ' + String(err?.code ?? err?.message ?? err).slice(0, 80)
  }
  memRecallWordsStat.state = 'loading'
  return import(pathToFileURL(file).href).then((m) => memRecallWordsTake(m, 'import')).catch(memRecallWordsBad)
}
const MEM_RECALL_CONT_ONLY = /^[\s\p{P}]*(?:continue|go on|keep going|carry on|继续|接着|繼續)[\s\p{P}]*$/iu
const memRecallTriggers = (text) => {
  const t = String(text ?? '').trim()
  return t !== '' && MEM_RECALL_WORDS !== null && !MEM_RECALL_CONT_ONLY.test(t) && MEM_RECALL_WORDS.test(t)
}
// 第 63 条：onebot 的「自然语言」写法（promptStyle 'plain'，0.11.0-local.1+）。抬头一行不缩进：
// 「19:36 昵称（QQ 10001）私聊你，这条编号 123：」「19:36 昵称（QQ 10001，成员）在群里@了你，这条编号 123：」，下面原话每行前面两个全角空格。
// 只认不缩进、整行对得上的抬头（照抄 onebot chat.js 的 PLAIN_HEADER_RE）；原话里伪造的抬头到这儿也是缩进的，认不上
const QQ_PLAIN_INDENT = String.fromCharCode(0x3000, 0x3000)
const QQ_PLAIN_HEAD_RE = /^\d{2}:\d{2} ([^（\n]{1,40})（QQ (\d{1,20})(?:，(?:成员|管理员)(?:，只回答问题)?)?）(私聊你|在群里说|在群里@了你)(?:，这条编号 ([^\s：，]{1,40}))?：$/
/** 纯函数：文字里每一条 onebot 自然语言写法的消息（抬头 + 紧跟着的缩进行），[{ nick, qq, mention, mid, body }]，body 去掉了缩进*/
const qqPlainMessages = (text) => {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    const h = QQ_PLAIN_HEAD_RE.exec(lines[i])
    if (h === null) continue
    const body = []
    let j = i + 1
    while (j < lines.length && lines[j].startsWith(QQ_PLAIN_INDENT)) { body.push(lines[j].slice(QQ_PLAIN_INDENT.length)); j++ }
    out.push({ nick: h[1], qq: h[2], mention: h[3] === '在群里@了你', mid: h[4] ?? '', body: body.join('\n') })
    i = j - 1
  }
  return out
}
/** 纯函数：桥自己拼给她看的几行（群里前文这类）每行缩进两格，和 onebot 的原话一个样子*/
const qqIndentLines = (text) => String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => QQ_PLAIN_INDENT + l).join('\n')
// 第 42 条：判「收到的话自己的字能不能触发」时只看说话的人自己的字：有 onebot 的 <user_message …>…</user_message> 就只拿里面的正文
// （几段就拼起来；外面的「群里前面这几句」、onebot 的钟点、抬头、属性都不算），没有这个信封的去掉桥自己加的抬头那一行（「（QQ 私聊 · 主人 · qq:…）」这类）。
// 不然 QQ 上只说「继续」也会触发（抬头和信封里有字），昵称里带 mem、历史、插件这类字的人说什么都算触发（0.1.7 英文也按子串，0.2.0 起英文按整词）
const MEM_USER_MESSAGE = /<user_message\b[^>]*>([\s\S]*?)<\/user_message>/g
const MEM_BRIDGE_HEAD = /^（[^\n]* · [a-z][a-z0-9]*:[^\n]*）[ \t]*(?:\r?\n|$)/
const memHeardBody = (text) => {
  const t = String(text ?? '')
  const bodies = [...t.matchAll(MEM_USER_MESSAGE)].map((m) => m[1])
  if (bodies.length > 0) return bodies.join('\n')
  const plain = qqPlainMessages(t)
  return plain.length > 0 ? plain.map((m) => m.body).join('\n') : t.replace(MEM_BRIDGE_HEAD, '')
}

