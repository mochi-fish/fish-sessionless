  // ---- 夜里那一轮（见 NIGHT_WINDOW）----
  // 回合结束的时间：要等她静下来才叫。重启后不知道，就从插件起来那会儿算
  const lastTurnEnd = new Map()
  const bootAt = Date.now()
  const loadNight = () => {
    try { return JSON.parse(readFileSync(NIGHT_STATE, 'utf8')) } catch { return {} }
  }
  const saveNight = (st) => {
    try { writeFileSync(NIGHT_STATE, JSON.stringify(st, null, 2)) } catch { /* 最坏今晚多叫一次*/ }
    Object.assign(status.night, { day: st.day ?? '', firedAt: st.firedAt ? new Date(st.firedAt).toISOString() : null, lastSkip: st.lastSkip ?? '' })
    writeStatus()
  }
  /** 从 since 起她在 QQ 上往哪儿说过几次话：数她会话日志里的 im_send*/
  const spokeSince = (sessionId, since) => {
    const count = new Map()
    try {
      const file = findSessionLog(sessionId)
      if (file === null) return []
      for (const e of readZstdJsonl(file)) {
        if (e.type !== 'tool/call' || e.data?.name !== IM_SEND || !(Number(e.time) >= since)) continue
        const args = typeof e.data.arguments === 'string' ? JSON.parse(e.data.arguments) : e.data.arguments
        const m = /^qq:(.+)$/.exec(String(args?.chat ?? ''))
        if (m !== null) count.set(m[1], (count.get(m[1]) ?? 0) + 1)
      }
    } catch { /* 数不出来就不提*/ }
    // 第 35 条：教学模式按真发出去的来校正（调用了没发出去的减掉，昨天交给主人、今天才发出去的加上）
    for (const [chatId, d] of teachHook.adjust(since, sessionId)) {
      const left = (count.get(chatId) ?? 0) + d
      if (left > 0) count.set(chatId, left)
      else count.delete(chatId)
    }
    return [...count].sort((a, b) => b[1] - a[1]).map(([chatId, n]) => `${qqChatLabel(chatId)}（${n} 次）`)
  }
  let nightTicking = false
  const nightTick = async () => {
    if (nightTicking || !routerOn || !channels.has('qq')) return
    nightTicking = true
    try {
      const now = Date.now()
      if (!inNightWindow(now)) return
      const day = nightDay(now)
      const st = loadNight()
      if (st.day !== day) Object.assign(st, { day, firedAt: null, retryAt: null, lastSkip: '' })
      if (st.firedAt || (st.retryAt && now < st.retryAt)) return
      const sessionId = mainSessionId()
      if (sessionId === null) return
      const stale = reaching.get(sessionId)
      if (stale !== undefined && now - stale.at > 15 * 60_000) reaching.delete(sessionId)
      if (busySessions.has(sessionId) || reaching.has(sessionId) || stsBusy() || vrcBusy()) return
      if (inboxBusy(sessionId)) return
      if (debounceHooks.holding()) return // 第 55 条：有攒着还没给她的消息
      if (now - (lastTurnEnd.get(sessionId) ?? bootAt) < NIGHT_IDLE_MS) return
      if (fishWakeRecent(now)) return
      const reachAt = Number(loadReach().lastAt)
      if (Number.isFinite(reachAt) && now - reachAt < NIGHT_AFTER_REACH_MS) return
      const afterAt = Number(loadAfter().lastAt)
      if (Number.isFinite(afterAt) && now - afterAt < NIGHT_AFTER_REACH_MS) return
      const sc = ctx.get?.('sessionController')
      if (typeof sc?.prompt !== 'function') return
      const nightNudge = directoryWakeCompressLine()
      reaching.set(sessionId, { kind: 'night', section: nightSection(now, spokeSince(sessionId, nightDayStart(day))) + (nightNudge !== '' ? '\n' + nightNudge : ''), state: 'queued', chars: 0, sent: 0, tools: [], routed: true, at: now })
      try {
        await sc.prompt(
          { requestId: `sys-night-${now}`, sessionId, mode: 'queue', content: [{ type: 'text', text: REACH_TRIGGER }] },
          AbortSignal.timeout(60_000),
        )
      } catch (err) {
        reaching.delete(sessionId)
        st.retryAt = now + NIGHT_RETRY_MS
        st.lastSkip = `${new Date(now).toISOString()} 叫醒失败：${String(err?.message ?? err).slice(0, 160)}`
        saveNight(st)
        return
      }
      st.firedAt = now
      st.lastSkip = ''
      note({ session: sessionId, night: day })
      saveNight(st)
    } catch (err) {
      warn(`夜里那一轮出错：${err?.message ?? err}`)
    } finally {
      nightTicking = false
    }
  }

