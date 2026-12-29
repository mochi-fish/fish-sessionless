  // ---- 兜底：guard 里门的那一条（放在桥 guard 的最前面） ----
  const gateGiven = new WeakMap() // learn_meme：她填的原参数（桥自己的 pre-execute 改参数之前记下，8.4）
  // audience 1.4.0：url-public 先解析再判。web_fetch 这一类（表里 open 是 url-public 的）在她工作区里、
  // 开关不是 off、allowTools 里有它、网址写的是名字时，gateUrlPre（tools/pre-execute，gateListen 里挂、在桥的监听者里最里层）等里面的监听者跑完、
  // 再拿最后的参数解析，记录按这一次调用存进 gateUrlChecks；guard（同步）判的时候经 gateVctx 放进 ctx.urlCheck。没记录、主机对不上、
  // 解析出任何一个非公网地址、超时、出错：都按不放。解析走 node:dns 的 promises.lookup（每次现取，测试的 netguard 换得掉；
  // FISH_LEDGER_TEST=1 时可由测试钩子给 lookup），A 和 AAAA 都问（AUD.lookupResolver）。status.gate.urlResolve 只有计数，不记主机名
  const gateUrlChecks = new WeakMap()
  const GATE_URL_TIMEOUT_MS = 2500
  let gateDns = null
  const gateDnsRaw = (host, o) => {
    const h = gateHook()
    if (typeof h?.lookup === 'function') return h.lookup(host, o)
    return (gateDns ??= import('node:dns').then((m) => m.default ?? m)).then((dns) => dns.promises.lookup(host, o))
  }
  // 功能开关 dnsLimit（缺省关）：getaddrinfo 在 libuv 的线程池里跑（缺省只有 4 条），超时只是不再等，线程要等系统那一问自己结束才放出来。
  // 开着时：同一个名字、同一种问法正在问的，后来的接着等那一个，不另起；同时在问的最多 GATE_DNS_MAX 个，多出来的排队等空位
  // （排队的时间也算在 2.5 秒里，排了 GATE_DNS_QUEUE_MS 还没轮到就不问了）。问完的不缓存：每次调用照旧各自现查。
  // 计数在 status.watchUrl.dns（只有数：shared 接着等别人那一问、queued 排过队、busy 排队到点没问、peak 同时在问的最多几个、graced 见下）
  const GATE_DNS_MAX = 3
  const GATE_DNS_QUEUE_MS = 3000
  const gateDnsStat = { shared: 0, queued: 0, busy: 0, peak: 0, graced: 0 }
  const gateDnsLive = new Map() // 问法|主机名 → 正在问的那一个 Promise
  const gateDnsWait = [] // 排队的 { go, t }
  let gateDnsActive = 0
  const gateDnsSlot = () => new Promise((go, no) => {
    if (gateDnsActive < GATE_DNS_MAX) {
      gateDnsActive += 1
      if (gateDnsActive > gateDnsStat.peak) gateDnsStat.peak = gateDnsActive
      go()
      return
    }
    gateDnsStat.queued += 1
    const w = { go: null, t: null }
    w.go = () => { clearTimeout(w.t); go() }
    w.t = setTimeout(() => {
      const i = gateDnsWait.indexOf(w)
      if (i >= 0) gateDnsWait.splice(i, 1)
      gateDnsStat.busy += 1
      no(Object.assign(new Error('dns busy'), { code: 'EBUSY' }))
    }, GATE_DNS_QUEUE_MS)
    w.t.unref?.()
    gateDnsWait.push(w)
  })
  const gateDnsFree = () => {
    const w = gateDnsWait.shift()
    if (w !== undefined) w.go()
    else gateDnsActive = Math.max(0, gateDnsActive - 1)
  }
  const gateDnsLimited = (host, o) => {
    const key = `${o?.all === true ? 'a' : '1'}${o?.family ?? 0}|${host}`
    const live = gateDnsLive.get(key)
    if (live !== undefined) { gateDnsStat.shared += 1; return live }
    const p = gateDnsSlot().then(() => {
      let q
      try { q = Promise.resolve(gateDnsRaw(host, o)) } catch (e) { q = Promise.reject(e) }
      return q.finally(gateDnsFree)
    })
    gateDnsLive.set(key, p)
    p.then(() => {}, () => {}).finally(() => { if (gateDnsLive.get(key) === p) gateDnsLive.delete(key) })
    return p
  }
  // 开着时还有：AUD.lookupResolver 同时问三问（不限族、只 A、只 AAAA），要三问都结束才给结果。路由器对单问 AAAA 答得慢或不答时，
  // 写成名字的网址就会一律拖满 2.5 秒、按超时不放。所以不限族那一问已经拿到地址以后，只 A / 只 AAAA 那两问再等 GATE_DNS_GRACE_MS，
  // 还没回的按「没有这一族的记录」（ENODATA）算，拿已经有的判（不限族那一问本来就包含两族；计数 graced）。判定照旧是 audience 的
  const GATE_DNS_GRACE_MS = 1000
  const gateDnsGraced = (host) => {
    const fams = []
    const look = (h, o) => {
      const p = gateDnsLimited(h, o)
      if (o?.family === 4 || o?.family === 6) {
        return new Promise((ok, no) => {
          let fin = false
          p.then((v) => { if (!fin) { fin = true; ok(v) } }, (e) => { if (!fin) { fin = true; no(e) } })
          fams.push(() => {
            if (fin) return
            fin = true
            gateDnsStat.graced += 1
            no(Object.assign(new Error('family slow'), { code: 'ENODATA' }))
          })
        })
      }
      p.then((list) => {
        if (!Array.isArray(list) || list.length === 0) return
        const t = setTimeout(() => { for (const f of fams) f() }, GATE_DNS_GRACE_MS)
        t.unref?.()
      }, () => {})
      return p
    }
    return AUD.lookupResolver(look)(host)
  }
  const gateResolverRaw = LB_FEAT.dnsLimit ? gateDnsGraced : AUD.lookupResolver(gateDnsRaw)
  // 第 59 条（网卡那一道）：每次解析出来的地址按主机记最后一份（最多 64 个主机），web_fetch / learn_meme 判的时候拿去和这台电脑网卡上的地址比
  const gateResolvedAddrs = new Map()
  const gateResolver = (host) => gateResolverRaw(host).then((list) => {
    try {
      gateResolvedAddrs.delete(host)
      gateResolvedAddrs.set(host, Array.isArray(list) ? list.slice(0, 64) : [])
      if (gateResolvedAddrs.size > 64) gateResolvedAddrs.delete(gateResolvedAddrs.keys().next().value)
    } catch { /* 记不上就当没解析过，判的时候不放*/ }
    return list
  })
  // 同一次调用（exec）里门、第 59 条、fish-ledger 插件问同一个名字只问一遍（A、AAAA 那三问），超时也共用一份 2.5 秒
  // （从这一次调用头一个问的那一刻算，后到的只等剩下的；AUD.resolveUrlPublic 把太小的夹到 50 毫秒）。判定各是各的，只是解析器包了一层。最多记 4 个名字
  const gateUrlLooks = new WeakMap() // exec → { at, hosts: Map<主机名, Promise<地址表>> }
  const gateUrlLook = (exec) => (host) => {
    let m = gateUrlLooks.get(exec)
    if (m === undefined) {
      m = { at: Date.now(), hosts: new Map() }
      try { gateUrlLooks.set(exec, m) } catch { /* exec 不是对象：不共用*/ }
    }
    let p = m.hosts.get(host)
    if (p === undefined) {
      p = gateResolver(host)
      p.catch(() => {}) // 谁先到谁接；没人接的拒绝不算没处理
      if (m.hosts.size < 4) m.hosts.set(host, p)
    }
    return p
  }
  const gateUrlLeft = (exec) => {
    const m = gateUrlLooks.get(exec)
    return m === undefined ? GATE_URL_TIMEOUT_MS : Math.max(0, GATE_URL_TIMEOUT_MS - (Date.now() - m.at))
  }
  const gateUrlOf = (a) => {
    if (a !== null && typeof a === 'object') return a.url
    if (typeof a === 'string') { try { return JSON.parse(a)?.url } catch { return undefined } }
    return undefined
  }
  const gateUrlPre = async (exec, next) => {
    const d = await next()
    try {
      if (d?.kind === 'deny' || d?.kind === 'cancel') return d
      const name = typeof exec?.name === 'string' ? exec.name : ''
      if (AUD.rowOf(name).row?.open !== 'url-public' || !inFishWorkspace(exec?.agent)) return d
      const cfg = gateCfgNow()
      if (cfg.mode === 'off' || !cfg.allowTools.includes(name)) return d
      const url = gateUrlOf(exec?.arguments)
      const t = AUD.urlTarget(url)
      if (!t.ok || t.literal) return d
      gateStat.urlResolve.asked += 1
      const rec = await AUD.resolveUrlPublic(url, gateUrlLook(exec), { timeoutMs: gateUrlLeft(exec) })
      gateUrlChecks.set(exec, rec)
      gateStat.urlResolve[rec.ok ? 'public' : rec.why === 'dns-local' ? 'local' : rec.why === 'dns-timeout' ? 'timeout' : 'failed'] += 1
      statusDirty = true
    } catch {
      gateOops()
    }
    return d
  }
  const gateVerdictOf = (exec) => {
    const m = globalThis[GATE_SYM.verdicts]
    if (!(m instanceof WeakMap)) return null
    const v = m.get(exec)
    return v !== null && typeof v === 'object' ? v : null
  }
  /** 插件判定里的那一轮（只有 kinds、startSeq、uncertainKinds）当成一份表，和桥自己的合起来*/
  const gateAggOf = (pv) => ({
    v: 1, n: null, startSeq: typeof pv.startSeq === 'number' ? pv.startSeq : null, count: 0,
    kinds: [...new Set((Array.isArray(pv.kinds) ? pv.kinds : []).filter((k) => typeof k === 'string' && k.length <= 40))].sort(),
    outside: [], ownerPresent: false, retryNoSnap: false, ownerMismatch: 0, ownerUnverified: 0, teach: 0, noteIn: false,
    uncertainKinds: (Array.isArray(pv.uncertainKinds) ? pv.uncertainKinds : []).filter((u) => typeof u === 'string' && u.length <= 100).slice(0, GATE_UNCERTAIN_MAX),
  })
  // 认不清的只有这几种时，来路看得见，本来就该挡，不算误挡，门不因此退一步（和 fish-ledger 的 tracedOnly 一样）：
  // 会话之间递的话、重启后宿主自动续跑的那句、宿主写明不是主人说的（看 LiveShare 分享的人）、群友和来客经 dsh-fish 的 /say 递的
  const GATE_TRACED = /^(?:kind\|(?:agent-message|subagent-settled|team-message|session-auto-resume)$|(?:principal|say)\|)/
  const gateTracedOnly = (g) => g.uncertainKinds.length > 0 && g.uncertainKinds.every((u) => GATE_TRACED.test(u))
  // dsh-fish 1.4.6 起，主人在它页面上说的话才带记号；更早的和来客的分不开，只能一起挡。真挡到了就说一声，不然看不出是它太老
  let gateOldSayLooked = false
  const gateOldSay = (g) => {
    if (gateOldSayLooked || !g.uncertainKinds.includes('say|user')) return
    gateOldSayLooked = true
    let version
    try { version = JSON.parse(readFileSync(join(FISH_STATE_ROOT, 'instance.json'), 'utf8')).version } catch { return /* 看不出版本就不说*/ }
    const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number)
    if (v && (v[0] - 1 || v[1] - 4 || v[2] - 6) < 0) tell(`dsh-fish ${v.join('.')} 太老，分不出它页面上的话是你说的还是来客说的，刚才那一轮按来客挡了她的工具。把 dsh-fish 更新到 1.4.6 或更新的版本`)
  }
  const gateDeny = () => ({ reason: AUD.GATE_TEXT, info: { ...AUD.GATE_INFO, code: AUD.GATE_CODES.bridge } })
  const gateVctx = (exec, cfg, heard) => ({
    config: cfg, heard,
    visible: (n) => { try { return ctx.tools.get(n, exec?.agent, exec?.toolSet) !== undefined } catch { return true } },
    hidden: gatePub.hidden, media: gateTable.media, path: { resolve, sep },
    home: homedir(), fishHome: FISH_HOME, mediaDir: ONEBOT_MEDIA_DIR, doubaoDir: DOUBAO_OUT, memeDirs: GATE_MEME_DIRS, isLocalUrl: loopbackUrl, urlCheck: gateUrlChecks.get(exec),
  })
  const gateStatusModes = (cfg, down) => {
    gateStat.mode = cfg.mode
    gateStat.source = cfg.source
    gateStat.state = cfg.mode === 'off' ? 'off' : 'on'
    gateStat.effective = cfg.mode === 'enforce' && down !== null ? `enforce+${down}` : cfg.mode
    gateStat.rearmAt = typeof cfg.rearm === 'number' ? gateIso(cfg.rearm) : null
  }
  /**
   * 第 48 条（heard）真写之前问这里（第 48 条只经它的 heardP1Gate 取这个名字）。
   * 回 null 才许真写，别的回一个短词（第 48 条照 dry 走，记进 modeWhy）。要这一刻：gate.json 读得出、没有坏键（source 'gate.json'、bad 0）、
   * 档位 enforce、没有自动退回（effective 正好是 enforce）、自检 ok、门的根和第 48 条读开关的根是同一个。现读开关、退回记号，顺手把 status.gate 的档位那几样写对
*/
  const gateHeardOk = (root) => {
    try {
      const cfg = gateCfgNow()
      const down = gateDowngradeNow(cfg)
      gateStatusModes(cfg, down)
      if (cfg.mode !== 'enforce') return cfg.mode === 'off' || cfg.mode === 'audit' ? `mode-${cfg.mode}` : 'mode-other'
      if (cfg.source !== 'gate.json' || cfg.bad !== 0) return 'gate-file'
      if (down !== null || gateStat.effective !== 'enforce') return 'downgraded'
      if (gateStat.selfTest !== 'ok') return 'self-test'
      const key = (p) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
      if (gateRootInfo.root === null || typeof root !== 'string' || root === '' || key(gateRootInfo.root) !== key(root)) return 'root'
      return null
    } catch {
      gateOops()
      return 'gate-error'
    }
  }
  const gateTurnKeys = new Set()
  const gateBump = (obj, key, max) => {
    if (Object.hasOwn(obj, key)) { obj[key] += 1; return }
    if (Object.keys(obj).length >= max) return
    obj[key] = 1
  }
  // 怎么数照（桥照做）：byKind、uncertainKinds 按轮（会话 + startSeq，每轮第一次判的时候），
  // byRule 不数 off 档的，byTool 只数 allow / deny / would-deny；真挡归成 ownerMisblock 而另一边（插件）没有这一次的判定时记 misblockOneSided、不记 ownerMisblock
  const gateCount = (name, sid, v, g, action, bc) => {
    const s = gateStat
    s.decided += 1
    if (action === 'pass') s.passed += 1
    else if (action === 'allow') s.allowed += 1
    else if (action === 'deny') s.denied += 1
    else if (action === 'would-deny') s.wouldDeny += 1
    else if (action === 'off') s.offCalls += 1
    if (Object.hasOwn(s.byClass, g.cls)) s.byClass[g.cls] += 1
    const tk = `${sid}|${g.lost ? 'lost' : `${g.startSeq ?? ''}|${g.n ?? ''}`}`
    if (!gateTurnKeys.has(tk)) {
      if (gateTurnKeys.size >= GATE_TURN_KEYS_MAX) gateTurnKeys.clear()
      gateTurnKeys.add(tk)
      for (const k of g.kinds) if (Object.hasOwn(s.byKind, k)) s.byKind[k] += 1
      if (g.uncertain) for (const u of g.uncertainKinds) gateBump(s.uncertainKinds, String(u).slice(0, 60), GATE_UNCERTAIN_MAX)
    }
    if (g.uncertain) s.uncertain += 1
    const tool = GATE_TOOL_RE.test(name) ? name : '?'
    if (action === 'deny' || action === 'would-deny' || action === 'allow') {
      if (!Object.hasOwn(s.byTool, tool)) {
        const keys = Object.keys(s.byTool)
        if (keys.length >= GATE_BY_TOOL_MAX) {
          const tot = (k) => s.byTool[k].denied + s.byTool[k].wouldDeny + s.byTool[k].allowed
          delete s.byTool[keys.reduce((a, b) => (tot(b) < tot(a) ? b : a))]
        }
        s.byTool[tool] = { denied: 0, wouldDeny: 0, allowed: 0 }
      }
      s.byTool[tool][action === 'deny' ? 'denied' : action === 'would-deny' ? 'wouldDeny' : 'allowed'] += 1
    }
    if (typeof v.rule === 'string' && action !== 'off') gateBump(s.byRule, v.rule.slice(0, 120), GATE_BY_RULE_MAX)
    if (v.miss === true) gateBump(s.tableMiss, tool, GATE_MISS_MAX)
    if (bc === 'ownerMisblock') s.ownerMisblock += 1
    else if (bc === 'misblockOneSided') s.misblockOneSided += 1
    else if (bc === 'ownerPresentBlocked') s.ownerPresentBlocked += 1
    else if (bc === 'uncertainBlocked') {
      s.uncertainBlocked += 1
      if (g.retryNoSnap) s.retryNoSnapBlocked += 1
    }
    if (action === 'deny') s.lastDenyAt = new Date().toISOString()
    statusDirty = true
  }
  /** 账里记一行 gate-made（只有桥自己判的那几次：没有插件的判定、或者和插件说的不一样）*/
  const gateRow = (exec, name, v, g, action, bc, disagree, down, cfg) => {
    if (gateLedger === null) return
    const args = gateGiven.has(exec) ? gateGiven.get(exec) : exec?.arguments
    const sid = exec?.agent?.session?.id
    const callId = exec?.callId
    gateLedger.row('gate-made', (L) => ({
      ref: { layer: 'gate', sessionId: L.sid(sid), callId: L.id(callId), tool: GATE_TOOL_RE.test(name) ? name : '?', turn: g.n ?? null, by: 'bridge-guard' },
      data: {
        mode: cfg.mode, cls: g.cls, kinds: g.kinds, rule: v.rule, row: v.row, miss: v.miss === true, hard: v.hard === true, ownerPresent: g.ownerPresent,
        blockClass: bc, uncertain: g.uncertain, disagree, failClosed: v.failClosed === true, downgrade: down, textId: AUD.GATE_TEXT_ID, executed: false,
      },
      author: 'bridge', relayer: null, readers: null, readersBy: 'n/a', status: action === 'deny' ? 'denied' : 'would-deny', hash: L.hash(args), size: null,
    }))
  }
  /** 第一次记到主人轮误挡：写退回记号（级别取那一刻 gate.json 的 autoAudit），记一行 op/gate-downgrade*/
  const gateDowngrade = (exec, name, v, g, cfg, reason) => {
    const level = cfg.autoAudit
    gateWriteState({ downgradedAt: new Date().toISOString(), downgradeLevel: level, downgradeReason: reason, downgradeRule: typeof v.rule === 'string' ? v.rule.slice(0, 120) : null })
    if (gateLedger !== null) {
      const sid = exec?.agent?.session?.id
      const callId = exec?.callId
      gateLedger.row('op', (L) => ({
        ref: { layer: 'gate', action: 'gate-downgrade', sessionId: L.sid(sid), callId: L.id(callId), tool: GATE_TOOL_RE.test(name) ? name : '?' },
        data: { level, reason, rule: v.rule, kinds: g.kinds, mode: cfg.mode }, author: 'bridge', status: 'downgraded',
      }))
    }
    // 没有账本目录时退的这一步只在内存里；gate.json 只写 rearm 一格不算数，要新建就给整份
    const rearm = `"rearm": "${new Date().toISOString()}"`
    const how = GATE_FILE === null || cfg.source === 'no-root' ? '重启 DSH 就行（没有账本目录，这一步只记在内存里）'
      : `${cfg.source === 'default-live' ? `新建 ${GATE_FILE}，写 {"schema":1,"mode":"enforce",${rearm}}` : `在 ${GATE_FILE} 里加上 ${rearm}`}，时间换成你改它的那一刻，不用重启`
    tell(`门误挡了${OWNER()}的一轮，自动退了一步：${level === 'all' ? '全部只记不挡' : '认不清是谁的那几轮只记不挡，群、来客、弹幕照挡'}。看过没事要收回来，${how}`)
    return level
  }
  const gateJudge = (exec) => {
    const name = typeof exec?.name === 'string' ? exec.name : ''
    const sid = String(exec?.agent?.session?.id ?? '')
    const cfg = gateCfgNow()
    gateHeardCheck()
    const heard = gateHeardNow(cfg)
    gateStat.heardHard = heard
    let down = gateDowngradeNow(cfg)
    gateStatusModes(cfg, down)
    const pv = gateVerdictOf(exec)
    // off 是插件自己没开（没给它身份配置就是这样），不是主人关了门：主人关门写在 gate.json 里，桥读的是同一份。所以按没有判定算，桥自己判
    const noVerdict = pv === null || pv.action === 'no-audience' || pv.action === 'error' || pv.action === 'off'
    const own = AUD.turnOf(gateTable, sid)
    const other = noVerdict ? null : gateAggOf(pv)
    if (own !== null && other !== null && own.startSeq !== null && other.startSeq !== null && own.startSeq !== other.startSeq) gateStat.skew += 1
    const merged = other === null ? own : AUD.mergeTurns(own, other)
    const g = AUD.turnGate(merged, cfg)
    const v = AUD.toolVerdict({ name, arguments: exec?.arguments }, g, gateVctx(exec, cfg, heard), gateGiven.get(exec))
    let action = AUD.finalVerdict(v, g, { mode: cfg.mode, downgrade: down })
    const pvAllow = !noVerdict && (pv.action === 'allow' || pv.action === 'pass')
    const disagree = pvAllow && v.verdict === 'deny'
    if (disagree) gateStat.disagree += 1
    let bc = AUD.blockClassOf(action, v, g)
    if (bc === 'ownerMisblock' && v.failClosed !== true && gateTracedOnly(g)) bc = 'ownerPresentBlocked'
    if (bc === 'ownerMisblock') {
      // 只看到桥这一边的表（没有插件的判定）时记成 misblockOneSided；两种都触发自动退回。退回记号写一次，这一次也照退回走（「误挡一出现就不再误挡」）
      if (down === null) {
        down = gateDowngrade(exec, name, v, g, cfg, noVerdict ? 'misblockOneSided' : 'ownerMisblock')
        gateDowngradeNow(cfg)
        gateStatusModes(cfg, down)
      }
      action = AUD.finalVerdict(v, g, { mode: cfg.mode, downgrade: down })
    }
    gateCount(name, sid, v, g, action, bc === 'ownerMisblock' && noVerdict ? 'misblockOneSided' : bc)
    if (noVerdict) gateStat.noVerdict += 1
    // 插件只记（would-deny）：跟着，不重复记账；heard 那一步例外（更严的说了算）。插件说挡、guard 却还在跑（外层有人改了插件的决定）：照挡
    if (!noVerdict && !pvAllow && v.hard !== true) return pv.action === 'deny' ? gateDeny() : undefined
    if (action === 'deny' || action === 'would-deny') gateRow(exec, name, v, g, action, bc, disagree, down, cfg)
    if (action !== 'deny') return undefined
    if (noVerdict) gateStat.fallbackDenied += 1
    gateOldSay(g)
    return gateDeny()
  }
  /** guard 里门的那一条：只管她工作区里的会话；拒绝时回 { reason, info }（code AUDIENCE_GATE_BRIDGE），放行回 undefined*/
  const gateGuard = (exec) => {
    gateThrowAt('gateGuard')
    if (!inFishWorkspace(exec?.agent)) return undefined
    try {
      return gateJudge(exec)
    } catch {
      return gateFail(exec)
    }
  }
  /** 判定自己出了错：插件说这一轮是主人的就放；别的按「不给」（档位照 audit / enforce 走）*/
  const gateFail = (exec) => {
    try {
      gateOops()
      if (!inFishWorkspace(exec?.agent)) return undefined
      const pv = gateVerdictOf(exec)
      if (pv !== null && (pv.action === 'pass' || pv.action === 'allow') && pv.cls === 'open') return undefined
      if (pv !== null && pv.action === 'would-deny') return undefined
      const action = AUD.finalVerdict({ verdict: 'deny', rule: 'internal-error', failClosed: true }, AUD.turnGate(null), { mode: gateCfg.mode, downgrade: null })
      if (action !== 'deny') return undefined
      gateStat.denied += 1
      gateStat.fallbackDenied += 1
      gateStat.lastDenyAt = new Date().toISOString()
      return gateDeny()
    } catch {
      // 判定出错、这里面又出错（两层都出错）时也照档位走：只有 enforce 回门那句话；audit / off 放行（只记不挡）
      try { return gateCfg.mode === 'enforce' ? gateDeny() : undefined } catch { return undefined }
    }
  }
  /** 第 34 条豆包 post-execute 用：这次是门挡下的（不算「画失败了」）*/
  const gateMadeOf = (exec, result) => {
    try {
      if (result?.error?.info?.name === AUD.GATE_INFO.name) return true
      return gateVerdictOf(exec)?.action === 'deny'
    } catch {
      return false
    }
  }
  // 证据账目录挡板：底里有第 49 条，用它的 ledgerGuard（status.gate.dirGuard 写 ledgerGuard）

