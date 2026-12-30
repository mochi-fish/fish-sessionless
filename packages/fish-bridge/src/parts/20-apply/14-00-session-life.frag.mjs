  // ---- 8. 一个会话的一生 ----
  // 启动时定下开不开：中途建 router-off 文件要重启才生效，免得一半消息走新路一半走旧路
  const routerOn = !existsSync(ROUTER_OFF_FLAG)
  status.router.on = routerOn
  const loadRouter = () => {
    try {
      const st = JSON.parse(readFileSync(ROUTER_STATE, 'utf8'))
      // 第 51 条：lastTurnAt 是主会话上一轮结束的时刻（「你刚醒。」那一行用），以前的 router.json 里没有
      return { mergedAt: st.mergedAt ?? null, turnsSinceMerge: Number(st.turnsSinceMerge) || 0, lastInbound: st.lastInbound ?? {}, lastTurnAt: Number(st.lastTurnAt) || null }
    } catch { return { mergedAt: null, turnsSinceMerge: 0, lastInbound: {}, lastTurnAt: null } }
  }
  const routerState = loadRouter()
  const saveRouter = () => {
    try { writeFileSync(ROUTER_STATE, JSON.stringify(routerState, null, 2)) } catch { /* 下次少算一点，不影响收发*/ }
  }
  if (routerOn && routerState.mergedAt === null) {
    routerState.mergedAt = new Date().toISOString()
    saveRouter()
  }
  // home.json 很小，但每轮拼提示都要问一次，文件没变就不重读（lbStamp 那一套判法）
  let mainCache = { stamp: undefined, id: null }
  const mainSessionId = () => {
    const stamp = lbStamp(FISH_HOME_JSON) // 没有就是 null
    if (!lbStampSame(mainCache.stamp, stamp)) mainCache = { stamp, id: mainSessionIdFrom(FISH_HOME_JSON) }
    status.router.main = mainCache.id
    return mainCache.id
  }
  const isMainAgent = (agent) => {
    const id = String(agent?.session?.id ?? '')
    return id !== '' && id === mainSessionId()
  }
  // ---- 装的人看得见的检查：过一会儿看一次，缺什么说一次 ----
  const lateTimers = new Set()
  const later = (ms, fn) => {
    const t = setTimeout(() => {
      lateTimers.delete(t)
      try { fn() } catch (err) { warn(`自查没做成：${err?.message ?? err}`) }
    }, ms)
    t?.unref?.()
    lateTimers.add(t)
  }
  const lateStop = () => { for (const t of lateTimers) clearTimeout(t); lateTimers.clear() }
  if (typeof ctx.effect === 'function') ctx.effect(() => lateStop, 'local-bridge.late')
  else ctx.on('dispose', lateStop)
  const PEER_LATE_MS = 20_000
  status.fishHome = 'ok'
  later(PEER_LATE_MS, () => {
    if (!routerOn || existsSync(FISH_HOME_JSON)) return
    status.fishHome = 'missing'
    writeStatus()
    tell(`没找到她的会话记录 ${FISH_HOME_JSON}：没装 dsh-fish、装了还没打开过，或数据目录搬过家。现在认不出她是哪条会话，QQ、Telegram 的话送不到她那里，门也认不出她。搬过家的，在 cordis.patch.yml 里 fish-bridge 那一项的 config 写 fishHome: 新的数据目录下的 home（绝对路径）`)
  })
  // dsh-fish 收窄她的工具时来问桥给她用哪几样。只答她那条主会话。qq 不报：它能踢人、撤回，要给她用由装的人自己写进名单
  const peerNames = () => [
    IM_SEND, QQ_HISTORY_TOOL, GROUP_SWITCH_TOOL, 'qqbot_send_file',
    ...(channels.has('telegram') ? ['telegram'] : []),
    ...[['helper', HELPER_TOOL], ['mc', 'mc'], ['vrc', 'vrc'], ['sts', 'sts'], ['qzoneRead', QZONE_TOOL], ['qzoneWrite', QZONE_WRITE_TOOL], ['teach', 'im_review']].filter(([k]) => LB_FEAT[k] === true).map(([, n]) => n),
  ]
  ctx.on('dsh-fish/tools', (ask) => {
    try {
      if (peer.asking) return // 桥自己在问
      peer.asked = true
      if (routerOn && typeof ask?.add === 'function' && FISH_CONFIG.sameSession(ask.sessionId, mainSessionId())) ask.add(name, peerNames())
    } catch { /* 答不上就当没答，别连累问的那边 */ }
  })
  // 1.4.6 和更早的 dsh-fish 不会来问；新的「自动放行」缺省是关的，要人打开，或者把名字写进它的名单。都没做的话她收得到话、回不了，看不出为什么
  const peerCheck = () => {
    if (status.fishTools !== undefined || !existsSync(dirname(FISH_LIB))) return // 说过了；没装 dsh-fish 就没人收窄
    let version = ''
    try { version = String(JSON.parse(readFileSync(join(dirname(FISH_LIB), 'package.json'), 'utf8')).version ?? '') } catch { /* 认不出版本，照没人问过算 */ }
    const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1).map(Number)
    const asks = v !== undefined && (v[0] - 1 || v[1] - 4 || v[2] - 6) > 0
    let cfg = {} // 没有这个文件就是全按缺省：收窄开着，名单是空的
    try { cfg = JSON.parse(readFileSync(join(FISH_STATE_ROOT, 'config.json'), 'utf8')) } catch (err) { if (err?.code !== 'ENOENT') return }
    // 明确打开了才算会放行。新的开着设置页时不管开关都来问一遍（列给人看），所以问过不能当成放行了
    if (asks ? cfg?.tools?.fromPlugins === true : peer.asked) return
    if (cfg?.tools?.restrict === false) return
    const allow = Array.isArray(cfg?.tools?.allow) ? cfg.tools.allow : []
    const missing = peerNames().filter((n) => !allow.includes(n))
    if (!missing.includes(IM_SEND)) return
    status.fishTools = { missing }
    writeStatus()
    const why = asks ? 'dsh-fish 设置里「插件报上来的工具自动放行」关着' : `dsh-fish${version === '' ? '' : ` ${version}`} 太老，不会自己来问桥有哪些工具`
    tell(`她回不了 QQ、Telegram 的话：${why}，它的名单里又没有 ${IM_SEND}。${asks ? '打开它' : '更新 dsh-fish，再打开它的「插件报上来的工具自动放行」（缺省是关的）'}；或者到${asks ? '侧栏「大肥鱼 → 插件」' : '「设置 → 大肥鱼 → 插件」'}的「她能用的工具」加上：${missing.join('、')}`)
  }
