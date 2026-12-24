  // ---- 6. 主动找主人 ----
  // 会话正在跑的回合；主动找主人的那一轮：sessionId → { section, state: queued|running, chars }
  const busySessions = new Set()
  // 第 55 条：传入消息防抖的钩子（正文在第 55 条那段，载入时填上）：问她忙不忙的那几处、route 外面那层、onebot 交消息的两处都经它
  const debounceHooks = { holding: () => false, pendingFor: () => false, flushFirst: () => Promise.resolve(), hold: () => false, holdTelegram: () => Promise.resolve(false) }
  const reaching = new Map()
  // 私聊日志里主人最后一条 QQ 消息的时间，按日志修改时间与大小缓存
  let lastSeenCache = { key: '', at: null }
  const lastInboundAt = (sessionId) => {
    const file = findSessionLog(sessionId)
    if (file === null) return null
    const stat = statSync(file)
    const key = `${file}:${stat.mtimeMs}:${stat.size}`
    if (key !== lastSeenCache.key) {
      let at = null
      for (const e of readZstdJsonl(file)) {
        if (e.type === 'user/message' && e.data?.source?.kind === 'plugin:dsh-onebot' && Number.isFinite(Number(e.time))) at = Number(e.time)
      }
      lastSeenCache = { key, at }
    }
    return lastSeenCache.at
  }
  const chatSession = (chatId) => {
    try {
      const entry = JSON.parse(readFileSync(ONEBOT_CHAT_MAP, 'utf8'))[chatId]
      const id = typeof entry === 'string' ? entry : entry?.session
      return typeof id === 'string' && id !== '' ? id : null
    } catch { return null }
  }
  const loadReach = () => {
    try { return JSON.parse(readFileSync(REACH_STATE, 'utf8')) } catch { return {} }
  }
  const saveReach = (st) => {
    try { writeFileSync(REACH_STATE, JSON.stringify(st, null, 2)) } catch { /* 下次多算一次，不会更坏*/ }
    Object.assign(status.reach, {
      day: st.day, fired: st.fired,
      nextAt: st.nextAt ? new Date(st.nextAt).toISOString() : null,
      lastAt: st.lastAt ? new Date(st.lastAt).toISOString() : null,
      lastSkip: st.lastSkip ?? '',
    })
    writeStatus()
  }

  let ticking = false
  const reachTick = async () => {
    if (!LB_OWNER_KNOWN) return // 第 54 条：没有主人就不主动找
    if (ticking) return
    ticking = true
    try {
      const now = Date.now()
      const manual = existsSync(REACH_NOW_FLAG)
      const st = loadReach()
      const day = localDay(new Date(now))
      if (st.day !== day) {
        // 新的一天：第一次在开窗后（或现在）的两小时内随机挑个时刻
        st.day = day
        st.fired = 0
        st.nextAt = Math.max(now, atToday(now, REACH_WINDOW[0])) + randBetween([0, 2 * 3600_000])
        saveReach(st)
      }
      const inWindow = now >= atToday(now, REACH_WINDOW[0]) && now < atToday(now, REACH_WINDOW[1])
      if (!manual && (!inWindow || st.fired >= REACH_PER_DAY || now < st.nextAt)) return

      const skip = (why) => {
        st.lastSkip = `${new Date(now).toISOString()} ${why}`
        if (!manual) st.nextAt = now + randBetween(REACH_RETRY_MS)
        saveReach(st)
      }
      // 路由接上时叫醒她自己的会话，否则叫醒主人的 QQ 私聊会话
      const routed = routerOn && channels.has('qq')
      const qqSession = chatSession(REACH_CHAT)
      const sessionId = routed ? mainSessionId() : qqSession
      if (sessionId === null) return skip(routed ? 'home.json 里没有她的会话' : `映射表里没有${OWNER()}的 QQ 私聊`)
      // 排进队列却一直没开始的那次（会话被换掉、宿主丢了）15 分钟后作废，免得永远卡在「忙」
      const stale = reaching.get(sessionId)
      if (stale !== undefined && now - stale.at > 15 * 60_000) reaching.delete(sessionId)
      if (busySessions.has(sessionId) || reaching.has(sessionId) || inboxBusy(sessionId)) return skip('她正在这个会话里忙')
      if (stsBusy()) return skip(`她在和${OWNER()}打杀戮尖塔`)
      if (vrcBusy()) return skip('她在 VRChat 里')
      if (debounceHooks.holding()) return skip('有攒着还没给她的消息') // 第 55 条
      if (!manual && fishWakeRecent(now)) return skip('dsh-fish 刚叫过她')
      // 合并之后主人的消息不再进 QQ 私聊会话，以路由记下的时间为准；旧会话里的作为合并前的底
      const fromLog = qqSession === null ? null : lastInboundAt(qqSession)
      const fromRouter = routerState.lastInbound[OWNER_ADDRESS] ?? null
      const lastAt = fromLog === null ? fromRouter : fromRouter === null ? fromLog : Math.max(fromLog, fromRouter)
      if (!manual && lastAt !== null && now - lastAt < REACH_IDLE_MS) return skip(`${OWNER()}刚在 QQ 上找过她`)
      const sc = ctx.get?.('sessionController')
      if (typeof sc?.prompt !== 'function') return skip('宿主没有 sessionController')

      const reachNudge = directoryWakeCompressLine()
      reaching.set(sessionId, { section: reachSection(now, lastAt, routed, manual) + (reachNudge !== '' ? '\n' + reachNudge : ''), state: 'queued', chars: 0, sent: 0, routed, at: now })
      try {
        // 第二个参数必填：宿主先 signal.throwIfAborted
        await sc.prompt(
          { requestId: `sys-reach-${now}`, sessionId, mode: 'queue', content: [{ type: 'text', text: REACH_TRIGGER }] },
          AbortSignal.timeout(60_000),
        )
      } catch (err) {
        reaching.delete(sessionId)
        warn(`主动找主人：叫醒失败：${err?.message ?? err}`)
        return skip(`叫醒失败：${String(err?.message ?? err).slice(0, 160)}`)
      }
      if (manual) {
        try { rmSync(REACH_NOW_FLAG) } catch { /* 删不掉下一分钟会再叫一次*/ }
      } else {
        st.fired += 1
        st.nextAt = now + randBetween(REACH_GAP_MS)
      }
      st.lastAt = now
      st.lastSkip = ''
      note({ session: sessionId, reach: manual ? 'manual' : `${st.fired}/${REACH_PER_DAY}` })
      saveReach(st)
    } catch (err) {
      warn(`主动找主人出错：${err?.message ?? err}`)
    } finally {
      ticking = false
    }
  }

