  // ---- 52. 工具的门（P1）----
  // 群和来客那几轮（受众不只有主人和她）按工具表放行 / 按参数放行 / 挡。门本身在 fish-ledger 插件的 tools/pre-execute（最外层，每次调用都留判定）；
  // 这里是桥的兜底：guard 里看这次调用有没有插件的判定，没有（插件没加载、audience 没载上、被别的外层监听者绕过）就自己判，
  // 插件说放行时再判一次、按严的。判定的代码是 @mochi-fish/audience（下面的 AUD），
  // 开关是证据账根里的 gate.json（每次调用看 mtime 现读）。根的判法自带（gateRoot，和 P0 的 ledgerRoot 同语义），
  // 不靠第 49 条：单退 P0 以后门照样认得出线上根、照样读开关。
  // 不新增静态 import、不新增定时器（账里的行照第 49 条在 setImmediate 里写）、不改任何请求期现贴的字；常量都在 apply 里。
  // 自己出任何错只计数（internalErrors），按「不给」只对群和来客那几轮。给她看的字里用主人的叫法（OWNER）。
  // 轮次表的 session/event 监听挂在 apply 最后（gateListen），不挪别的 session/event 监听的先后（旧测试按下标取第一个监听）。
  const GATE_AUDIENCE_OK = /^1\.5\./.test(String(AUD.AUDIENCE_VERSION ?? '')) // 门认的 audience 版本（插件 fish-ledger import 同一个包）；不是 1.5.x 时自检记 version、heard 不写
  const GATE_DIR_GUARD_KIND = 'ledgerGuard' // 证据账目录挡板：第 49 条的 ledgerGuard
  const GATE_SYM = Object.freeze({
    verdicts: Symbol.for('fish-ledger/gate-verdicts'), // 插件写、桥只读：WeakMap<exec, 判定>
    bridge: Symbol.for('fish-ledger/bridge-gate'), // 桥写、插件只读
    test: Symbol.for('fish-ledger/test'),
  })
  const GATE_ALIVE_MS = 150_000 // 插件心跳多久没更新算缺（同第 49 条）
  const GATE_TOOL_RE = /^[A-Za-z0-9_.:-]{1,80}$/ // 计数、账里的工具名；别的写 '?'
  const GATE_INBOX = 'agent/inbox/spliced' // 消息进了某条会话的收件箱（还没轮到它看）
  const GATE_EVENTS = new Set(['turn/start', 'turn/end', 'user/message', 'tool/call', 'tool/result', 'assistant/message', GATE_INBOX])
  const GATE_BY_TOOL_MAX = 60
  const GATE_BY_RULE_MAX = 100
  const GATE_MISS_MAX = 100
  const GATE_UNCERTAIN_MAX = 50
  const GATE_TURN_KEYS_MAX = 256
  const GATE_PUB_MAX = 64
  // 图库根（audience 1.3.0 的 memeHit 只放 send_meme 给的、字面上在这两个目录里的 absPath）：dsh-meme 的两个缺省位置，
  // 和 fish-ledger 0.2.1 的 MEME_DIRS 逐个相同（apply 那一刻定）。设置里另配的 packsDir、memeRoot 不认（往严的方向错）
  const GATE_MEME_DIRS = Object.freeze([join(process.env.DSH_MEME_HOME || homedir(), '.dsh', 'meme-packs'), join(peerDir(['dsh-meme']), 'memes')])
  const GATE_HERS_MAX = 200
  const GATE_RETRY_MS = 60_000 // gate-state.json 写不进去时，heardWritten 隔这么久再试
  const GATE_OWNER_CHAT = `qq:private:${OWNER_QQ}` // 只在内存里（发布给插件），不落盘、不进 status
  const GATE_OWNER_SESSION = `onebot-private-${OWNER_QQ}`
  // status.gate：没有正文、路径、号码；backstop、textFixed、versionSkew 是插件那边的数，桥这边恒 0
  const gateStat = {
    v: 1, state: 'starting', mode: null, effective: null, source: null, root: null,
    audience: { version: AUD.AUDIENCE_VERSION, ok: GATE_AUDIENCE_OK }, selfTest: null,
    downgradedAt: null, downgradeLevel: null, downgradeVolatile: false, rearmAt: null, heardHard: false, dirGuard: GATE_DIR_GUARD_KIND,
    decided: 0, passed: 0, allowed: 0, denied: 0, wouldDeny: 0, offCalls: 0,
    byClass: { open: 0, watch: 0, gate: 0 }, byKind: Object.fromEntries(AUD.AUDIENCE_KINDS.map((k) => [k, 0])),
    byTool: {}, byRule: {}, tableMiss: {},
    ownerMisblock: 0, misblockOneSided: 0, ownerPresentBlocked: 0, uncertain: 0, uncertainBlocked: 0, retryNoSnapBlocked: 0, uncertainKinds: {},
    disagree: 0, skew: 0, versionSkew: 0, switchBad: 0, ownerMismatch: 0, ownerUnverified: 0,
    backstop: 0, textFixed: 0, noVerdict: 0, fallbackDenied: 0, fallback: null, internalErrors: 0, lastDenyAt: null,
    urlResolve: { asked: 0, public: 0, local: 0, timeout: 0, failed: 0 }, // audience 1.4.0：url-public 解析的计数（不记主机名）
    dirRefused: GATE_DIR_GUARD_KIND === 'gateDirGuard' ? { fileRefused: 0, searchRefused: 0, textRefused: 0, helperRefused: 0 } : null,
  }
  status.gate = gateStat
  const gateOops = () => { gateStat.internalErrors += 1; statusDirty = true }
  const gateIso = (ms) => { const d = new Date(ms); return Number.isFinite(d.getTime()) ? d.toISOString() : null }
  // 测试钩子：只在 FISH_LEDGER_TEST=1 时认（另有 heardWritten，见 gateHeardCheck）
  const gateHook = () => (process.env.FISH_LEDGER_TEST === '1' ? globalThis[GATE_SYM.test] ?? null : null)
  const gateThrowAt = (name) => {
    const t = gateHook()
    if (typeof t?.throwAt?.has === 'function' && t.throwAt.has(name)) throw new Error('fish-ledger test throw')
  }

