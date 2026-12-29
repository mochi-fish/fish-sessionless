function apply(ctx) {
  if (!LB_STATE_OK) {
    fishTell(ctx, `状态目录在 node_modules 下面（${LB_STATE_DIR}）：不起。插件配置的 stateDir 换个地方`)
    return
  }
  const status = {
    startedAt: new Date().toISOString(),
    guard: false,
    agentsSeen: 0,
    agentsComplete: 0,
    memeAdapters: 0,
    memeSent: 0,
    fishPromptPatched: 0,
    wakeDigest: { fixed: 0, dropped: 0, missed: 0 }, // 第 44 条：叫醒里「又翻到了」那一行最后那句
    wakeWords: wakeWordsStat, // 第 57 条：叫醒最后那段用了她写的 / 缺省的
    fishFold: { dropped: 0, kept: 0 }, // 第 51 条：fish:tools 末尾 dsh-fish 那段「旧话被压成摘要了去哪儿翻」去掉 / 留着的次数（按组装次数数）
    wakeFresh: { kept: 0, dropped: 0 }, // 第 51 条：fish:wake 里「你刚醒。」留着 / 去掉的次数（按组装次数数，fishWakeFresh）
    toolOwner: { requests: 0, fixed: 0, missed: 0, lastMissed: [], personCalls: 0, personFixed: 0 }, // 第 67 条：工具说明里指主人的代称（按请求数）、her_person 回执
    wakeCtx: { ctx: 0, section: 0, hint: 0, dropped: 0 }, // 第 66 条：处境换成 local-bridge:wake-now / 照旧改 fish:wake 段 / fish:wake 段原样留着 / 接不了手（按组装次数数）
    fishCatalog: { fixed: 0, kept: 0 }, // 第 51 条：fish:catalog 那一句换成先指 qq_history / 她看不见 qq_history 留着的次数（按组装次数数）
    fishBeliefs: { fixed: 0 }, // 第 51 条：钩子先后反过来时，fish:beliefs 里 her_leave 那几处换过的次数（真宿主里一直是 0）
    knowFix: { seen: 0, fixed: 0, ...(LB_FEAT.knowFirstDrop ? { firstDropped: 0 } : {}), growthFixed: 0, missed: 0 }, // 第 61 条：「你认识的…」、growth_commit 那句（按组装次数数）
    sectionOrder: { fixed: 0, lastNames: [] },
    mainTurnEnd: null, // 第 58 条：她主会话上一轮怎么结束的（{ at, kind }，turn/end 时当场落盘），部署脚本认 completed
    // 第 46 条：dsh-fish 递来的便条：几条、几条按别人的话算、其中几条带 B 站段首、几轮因此按别人的算、眼下有没有还没被带着答过的、启动时读回过几条记号
    fishNotes: { notes: 0, others: 0, bili: 0, turns: 0, pending: false, restored: 0 },
    harnessPersonaDropped: 0,
    router: { on: false, main: null, qq: 'pending', routed: 0, fellBack: 0, sent: 0, lastError: '' },
    lastFishTools: [],
    lastFishMemTools: [],
    lastScrollSeen: 0,
    lastGroupDigest: 0,
    reach: { day: '', fired: 0, nextAt: null, lastAt: null, lastOutcome: '', lastChars: 0, lastSkip: '' },
    night: { day: '', firedAt: null, lastOutcome: '', lastTools: [], lastSkip: '' },
    after: { day: '', fired: 0, lastAt: null, lastOutcome: '', lastTools: [], lastSkip: '', talks: 0 },
    helper: { asked: 0, replied: 0, refused: 0, created: 0, lastError: '' },
    plugins: { helperRefused: 0, fishRefused: 0 }, // 第 12 条补：装卸升插件被挡下的次数（帮手办她托的事时、她自己调 plugin_manager 时）
    replier: { state: 'off', used: 0, verbatim: 0, drifted: 0, failed: 0, lastMs: 0, lastError: '', lastDrift: '' },
    groups: { state: 'off', recorded: 0, backfilled: 0, called: 0, withContext: 0, follow: 0, name: 0, peek: 0, skippedBusy: 0, lastError: '' },
    qqHistory: { list: 0, read: 0, empty: 0, failed: 0, lastAt: null, lastError: '' },
    qzone: { mine: 0, feeds: 0, detail: 0, cached: 0, limited: 0, failed: 0, lastAt: null, lastError: '', post: 0, like: 0, comment: 0, delete: 0, refused: 0, unknown: 0 },
    doubao: { paint: 0, ok: 0, failed: 0, noPort: 0, refused: 0, filled: 0, sent: 0, lastError: '' },
    recent: [],
  }
  status.identity = lbIdStatus // 第 54 条
  void lbOwnerRefresh(true)
  let statusDirty = false
  const writeStatus = () => {
    statusDirty = false
    try { writeFileSync(STATUS_FILE, JSON.stringify(status, null, 2)) } catch { /* 状态文件只是辅助*/ }
  }
  const warn = (msg) => ctx.logger?.warn?.(`[${name}] ${msg}`)
  const note = (entry) => {
    status.recent.unshift({ at: new Date().toISOString(), ...entry })
    status.recent.length = Math.min(status.recent.length, MAX_RECENT)
  }
  const info = (msg) => ctx.logger?.info?.(`[${name}] ${msg}`)
  const tell = (msg) => fishTell(ctx, msg)
  for (const n of lbIdNotices()) (n.level === 'warn' ? tell : info)(n.text)

