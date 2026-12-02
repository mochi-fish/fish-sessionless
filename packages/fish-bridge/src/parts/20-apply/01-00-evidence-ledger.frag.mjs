  // ---- 49. 证据账（P0：只记不改）----
  // 核心 ledger-core.mjs 单独放在桥旁边的 fish-ledger-core/ 里（审查 S6：单退插件 fish-ledger 时不动它），这里动态 import：
  // 文件不在、import 抛错、版本不对，都只改 status.ledger，桥照常跑。核心还在载入时到的登记先排着（审查 N1）。
  // 这一段的函数自己 try 住（出错只计 internalErrors）；调用点外面还各包一层 try（审查 S3）：账出任何错都不影响她这一轮。
  // 不新增静态 import、不新增定时器（请求清单的摘要用 setImmediate 分片），不改任何请求期现贴的字。常量都在 apply 里（审查 N11）。
  // 后面才声明的 watchHelperBusy、helperRun、fishSessionIds 只在函数被调用时引用（那时 apply 早跑完了）。
  const LEDGER_VERSION = 'local-bridge-49.1'
  const LEDGER_SYM = Object.freeze({
    test: Symbol.for('fish-ledger/test'),
    ids: Symbol.for('fish-ledger/request-ids'),
    seq: Symbol.for('fish-ledger/rid-seq'),
    client: Symbol.for('fish-ledger/client-stats'),
  })
  const LEDGER_PRECORE_MAX = 256 // 核心还在载入时先排着的登记，多了丢最老的
  const LEDGER_JOBS_MAX = 8 // 排着没开始算摘要的请求清单，多了最老的那份只记数
  const LEDGER_SLICE_MS = 10 // 摘要一片最多占主线程这么久
  const LEDGER_BUDGET_MS = 500 // 一份清单累计的摘要时间
  const LEDGER_BUDGET_FIRST_MS = 3000 // 这条链开机后的第一份
  const LEDGER_ADD_MAX = 512 // 一行清单最多列多少条新消息
  const LEDGER_FIRST_KEEP = 64 // 每条链开机后第一份只列最后这么多条
  const LEDGER_TICK_MS = 1000 // 写者的维护（看 off、续租、重试、冲缓冲）最多每秒顺手做一次：桥没有定时器
  const LEDGER_PEEK_MS = 60_000 // 插件心跳、dsh-native 的计数最多每分钟看一次
  const LEDGER_ALIVE_MS = 150_000
  // 拒绝的话（默认，改了只改这两句和测试）。给她看的字里用主人的叫法（OWNER）
  const LEDGER_REASON = `这个目录不对你开放（证据账，只有收发的编号和校验值）。${FISH_CHANGES_HINT('谁定的、为什么，')}`
  const LEDGER_HELPER_REASON = ('这是' + SELF_NAME() + '托的事：~/.dsh-fish-ledger（证据账）不替她读写，换什么办法都不办。')
  // teachQueue 回她的那句里的编号（编号的造法见 teachNewId）
  const LEDGER_TEACH_ID_RE = /（教学模式开着，这条是 (t-\d{4}-\d{4}(?:[a-z]|-[0-9a-z]{1,8})?)）/
  const LEDGER_WORD = /\.dsh-fish-ledger/i
  // 和第 36 条的 WATCH_PATH_KEY 是同一个正则（补丁脚本核过两边的源码一字不差）
  const LEDGER_PATH_KEY = /path|file|dir|folder|root|cwd|url|uri|src|source|target|image|pattern|include|glob|exclude|argument|command/i
  // 参数是她要说的话：里面提到账本不算碰
  const LEDGER_SAY_TOOLS = new Set([IM_SEND, 'im_review', 'qzone_write', 'mouth_say', 'mc', 'sts', 'her_note'])
  // 拿一整段话去办事的：参数里哪儿写着都算（说明字段 HELPER_PROSE_KEY 除外）
  const ledgerCmdTool = (name) => name === 'helper' || name === 'pwsh' || name === 'bash' || name === 'powershell' || name.startsWith('job_') || name.startsWith('mcp__wincu__')
  const LEDGER_ID_RE = /^[0-9A-Za-z_.:-]{1,128}$/ // callId、teachId、消息 id、rpcId 这类编号
  const LEDGER_PID_RE = /^[0-9A-Za-z_-]{1,32}$/ // 平台 message_id（审查 N3）
  const LEDGER_OUTCOMES = new Set(['sent', 'notsent', 'refused', 'unknown'])
  const LEDGER_EARLY_STATES = new Set(['rejected', 'poke', 'queued'])
  const LEDGER_WRITER_KEYS = ['epoch', 'lseq', 'written', 'buffered', 'bufferedBytes', 'dropped', 'droppedByKind', 'errors', 'lastError', 'tornFixed', 'lockTakeovers', 'lockLost', 'seqFrom', 'file']
  const LEDGER_CLIENT_KEYS = ['v', 'seen', 'tagged', 'noCapability', 'bad', 'notOk', 'stripped']
  // status.ledger：没有键、没有绝对路径（root 写成 ~/…）、没有号码和正文
  const ledger = {
    v: 1, state: 'starting', reason: null, core: null, root: null,
    epoch: null, lseq: 0, written: 0, buffered: 0, bufferedBytes: 0, dropped: 0, droppedByKind: {}, errors: {}, lastError: null,
    tornFixed: 0, lockTakeovers: 0, lockLost: 0, seqFrom: null, file: null,
    routeIn: 0, routeOut: 0, routeFailed: 0, preCoreQueued: 0, preCoreReplayed: 0, preCoreDropped: 0,
    requests: 0, requestsNoRid: 0, manifests: 0, manifestCountOnly: 0, manifestOverBudget: 0, manifestFailed: 0, manifestSkipped: 0,
    digestMs: { last: 0, max: 0 },
    delivered: 0, deliverEnds: 0, imSendEarly: 0, platformIdsDropped: 0,
    internalErrors: 0, plugin: null, client: null,
    guard: { fileRefused: 0, searchRefused: 0, textRefused: 0, helperRefused: 0 },
  }
  status.ledger = ledger
  let ledgerCore = null // 核心模块（载入成功、版本对了才有）
  let ledgerW = null // 写者（openWriter 的结果；state 不一定是 on）
  let ledgerRootDir = null // 算出来的根；路径挡板也挡它
  let ledgerOwner = null // 主人的私聊的假名（和 meta.json 的 owner.qqPrivate 核过）
  let ledgerCacheKey = null
  let ledgerCache = new WeakMap() // 消息对象 → 摘要（宿主在请求之间复用冻结过的消息对象）
  let ledgerToolCache = new WeakMap() // tools / toolHistory 对象 → { tools, toolhist }
  let ledgerGone = false
  let ledgerTickAt = 0
  let ledgerPeekAt = 0
  let ledgerPumping = false
  const ledgerEarly = [] // 预备队列：{ fn, at }
  const ledgerJobs = [] // 请求清单的摘要队列
  const ledgerTries = new WeakMap() // 请求对象 → 第几次过桥
  const ledgerPrev = new Map() // `${会话}\0${链}` → 上一份 { digests, hash }（审查 S7：按链分开）

  // 测试钩子：只在 FISH_LEDGER_TEST=1 时认
  const ledgerHook = () => (process.env.FISH_LEDGER_TEST === '1' ? globalThis[LEDGER_SYM.test] ?? null : null)
  const ledgerThrowAt = (name) => {
    const t = ledgerHook()
    if (typeof t?.throwAt?.has === 'function' && t.throwAt.has(name)) throw new Error('fish-ledger test throw')
  }
  const ledgerMs = (name, dflt) => { const v = ledgerHook()?.limits?.[name]; return typeof v === 'number' && v >= 0 ? v : dflt }
  const ledgerOops = () => { ledger.internalErrors += 1; statusDirty = true }
  const ledgerIso = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? d.toISOString() : null }
  const ledgerIdOf = (v) => (typeof v === 'string' && LEDGER_ID_RE.test(v) ? v : null)
  const ledgerStr = (v) => (typeof v === 'string' && v.length <= 200 ? v : null)
  const ledgerChan = (v) => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,15}$/.test(v) ? v : null)
  const ledgerWhy = (v) => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(v) ? v : null)
  const ledgerInt = (v) => (Number.isSafeInteger(v) ? v : null)
  const ledgerSet = (state, reason) => { ledger.state = state; ledger.reason = reason; statusDirty = true }
  const ledgerStarting = () => ledgerCore === null && ledger.state === 'starting'
  const ledgerSync = () => {
    if (ledgerW === null) return
    const s = ledgerW.state()
    for (const k of LEDGER_WRITER_KEYS) ledger[k] = s[k] ?? null
    ledger.state = s.state
    ledger.reason = s.reason ?? null
    statusDirty = true
  }
  /** 插件心跳（只读）和 dsh-native 的计数*/
  const ledgerPeek = () => {
    if (ledgerRootDir === null || ledgerCore === null) return
    const hb = ledgerCore.readJson(join(ledgerRootDir, 'plugin', 'heartbeat.json'))
    const at = Date.parse(String(hb?.at ?? ''))
    ledger.plugin = Number.isFinite(at) ? (Date.now() - at <= LEDGER_ALIVE_MS ? 'alive' : 'stale') : 'missing'
    const c = globalThis[LEDGER_SYM.client]
    ledger.client = c !== null && typeof c === 'object' ? Object.fromEntries(LEDGER_CLIENT_KEYS.map((k) => [k, Number.isFinite(c[k]) ? c[k] : 0])) : null
    statusDirty = true
  }
  const ledgerMaint = () => {
    if (ledgerW === null) return
    const now = Date.now()
    if (now - ledgerTickAt >= ledgerMs('bridgeTickMs', LEDGER_TICK_MS)) { ledgerTickAt = now; ledgerW.tick() }
    if (now - ledgerPeekAt >= ledgerMs('bridgePeekMs', LEDGER_PEEK_MS)) { ledgerPeekAt = now; ledgerPeek() }
    ledgerSync()
  }
  /** 写者的键（salt）；换了就清缓存、重算主人的假名，和 meta 里的对不上就停（不写错标签）*/
  const ledgerKeyNow = () => {
    if (ledgerW === null) return null
    const key = ledgerW.key ?? null
    if (key === ledgerCacheKey) return key
    ledgerCacheKey = key
    ledgerCache = new WeakMap()
    ledgerToolCache = new WeakMap()
    ledgerPrev.clear()
    ledgerOwner = null
    if (key === null) return null
    const mine = ledgerCore.pseudoId(key, 'qq:private', REACH_CHAT.replace(/^private:/, ''))
    if (mine === null || mine !== ledgerW.meta?.owner?.qqPrivate) {
      const w = ledgerW
      ledgerW = null
      try { w.close('owner-mismatch') } catch { /* 不抛*/ }
      ledgerSet('off', 'owner-mismatch')
      return null
    }
    ledgerOwner = mine
    return key
  }
  const ledgerOn = () => {
    if (ledgerW === null) return false
    ledgerMaint()
    return ledger.state === 'on' && ledgerKeyNow() !== null
  }
  const ledgerAppend = (kind, fields) => {
    if (ledgerW === null) return null
    const r = ledgerW.append(kind, fields)
    ledgerSync()
    return r
  }
  const ledgerSid = (sid) => {
    const s = typeof sid === 'string' ? sid : sid === undefined || sid === null ? '' : String(sid)
    if (s === '') return null
    const r = ledgerCore.sessionRef(ledgerCacheKey, s)
    return typeof r === 'string' && r.length <= 200 ? r : null
  }
  /** 核心还在载入：先排着（最多 LEDGER_PRECORE_MAX 个，满了丢最老的）；就绪了、写者 on 就按顺序回放*/
  const ledgerDo = (fn) => {
    if (ledgerStarting()) {
      ledgerEarly.push({ fn, at: Date.now() })
      ledger.preCoreQueued += 1
      while (ledgerEarly.length > LEDGER_PRECORE_MAX) { ledgerEarly.shift(); ledger.preCoreDropped += 1 }
      statusDirty = true
      return
    }
    if (ledgerW !== null) fn(null)
  }
  const ledgerLive = () => ledgerW !== null || ledgerStarting()

