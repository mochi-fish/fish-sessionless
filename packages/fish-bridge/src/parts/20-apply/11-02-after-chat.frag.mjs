  // ---- 聊完那一下（第 19 条）----
  // 她真聊过的那几段：地址 → { label, first, last, sent, sts }。只在内存里，重启从头数
  const talks = new Map()
  const talkLabels = new Map() // 私聊的人叫什么：路由送消息进来时带的
  const talkLabel = (address) => {
    if (address === STS_TALK) return ('和' + OWNER() + '打了一局杀戮尖塔')
    if (talkLabels.has(address)) return talkLabels.get(address)
    const m = /^([a-z][a-z0-9-]*):(.+)$/.exec(address)
    if (m?.[1] === 'qq') return qqChatLabel(m[2]).replace(lbDynRe(() => String.raw`^QQ 私聊 · (?:他|(?:${OWNER_ALT()}))$`, ""), (OWNER() + '的私聊'))
    if (m?.[1] === 'claude') return 'Claude 那边'
    if (m?.[1] === 'mc') return '我的世界的公屏'
    if (m?.[1] === 'vrc') return 'VRChat 的头顶聊天框'
    return address
  }
  /** 她往一个地方说了一句（im_send 发出去了、尖塔里动了一下）：隔了太久就算新的一段。一局没打完，中间等主人再久也是同一段*/
  const talkSpoke = (address) => {
    const now = Date.now()
    let t = talks.get(address)
    if (t === undefined || (now - t.last >= AFTER_QUIET_MS && !(t.sts && stsInGame()))) {
      t = { first: now, last: now, sent: 0, sts: address === STS_TALK }
      talks.set(address, t)
    }
    t.sent += 1
    t.last = now
    status.after.talks = talks.size
  }
  /** 那边又来了一句：只续上正在聊的那段*/
  const talkHeard = (address, label) => {
    if (/^qq:private:/.test(address) && address !== OWNER_ADDRESS && label) talkLabels.set(address, `${label.replace(/^QQ 私聊 · /, '')}的私聊`)
    const t = talks.get(address)
    if (t !== undefined && Date.now() - t.last < AFTER_QUIET_MS) t.last = Date.now()
  }
  /** 那一段里她每说完一句，群里别人接着说的头两句（原话）；留最近的，合起来不超过 AFTER_REACT_CHARS*/
  const afterReactions = (address, t) => {
    const gid = /^qq:group:(\d+)$/.exec(address)?.[1]
    const lines = gid === undefined || groupMode(gid) !== 'all' ? [] : groups[gid]?.lines ?? []
    const picked = new Map()
    lines.forEach((l, i) => {
      if (!l.self || l.at < t.first - 60_000 || l.at > t.last + 60_000) return
      let n = 0
      for (const x of lines.slice(i + 1)) {
        if (x.self || x.at - l.at > AFTER_REACT_MS || n >= AFTER_REACT_PER_LINE) break
        // 系统提示一类的（撤回、进群）和只有图的，她在这里看不到图，不算
        if (/^（/.test(x.text) || /^\s*(\[(图片|表情包|视频)[^\]]*\]\s*)+$/.test(x.text)) continue
        picked.set(x.seq, x)
        n += 1
      }
    })
    const out = []
    let size = 0
    for (const x of [...picked.values()].sort((a, b) => b.seq - a.seq)) {
      const chars = [...String(x.text)]
      const said = `${groupLineWho(x)}：${chars.length > AFTER_REACT_LINE_CHARS ? chars.slice(0, AFTER_REACT_LINE_CHARS).join('') + '…' : x.text}`
      if (size + said.length > AFTER_REACT_CHARS) break
      out.unshift(said)
      size += said.length
    }
    return out
  }
  const loadAfter = () => {
    try { return JSON.parse(readFileSync(AFTER_STATE, 'utf8')) } catch { return {} }
  }
  const saveAfter = (st) => {
    try { writeFileSync(AFTER_STATE, JSON.stringify(st, null, 2)) } catch { /* 最坏今天多给一次*/ }
    Object.assign(status.after, { day: st.day ?? '', fired: st.fired ?? 0, lastAt: st.lastAt ? new Date(st.lastAt).toISOString() : null, lastSkip: st.lastSkip ?? '', talks: talks.size })
    writeStatus()
  }
  let afterTicking = false
  const afterTick = async () => {
    if (afterTicking || !routerOn || !channels.has('qq') || talks.size === 0) return
    afterTicking = true
    try {
      const now = Date.now()
      for (const [k, t] of talks) if (now - t.last > AFTER_MAX_AGE_MS) talks.delete(k)
      // 静下来的、她真聊过的那几段；尖塔那段要等这一局（或房间）散了
      const ended = [...talks].filter(([, t]) => now - t.last >= AFTER_QUIET_MS && (t.sts ? !stsInGame() : t.sent >= AFTER_MIN_SENT))
      if (ended.length === 0) return
      const sessionId = mainSessionId()
      if (sessionId === null) return
      const stale = reaching.get(sessionId)
      if (stale !== undefined && now - stale.at > 15 * 60_000) reaching.delete(sessionId)
      if (busySessions.has(sessionId) || reaching.has(sessionId) || stsBusy() || vrcBusy()) return
      if (inboxBusy(sessionId)) return
      if (debounceHooks.holding()) return // 第 55 条：有攒着还没给她的消息
      if (now - (lastTurnEnd.get(sessionId) ?? bootAt) < AFTER_QUIET_MS) return
      if (fishWakeRecent(now)) return
      // 夜里那一轮今晚还没来：让给它
      const night = loadNight()
      if (inNightWindow(now) && !(night.day === nightDay(now) && night.firedAt)) return
      const st = loadAfter()
      const day = nightDay(now)
      if (st.day !== day) Object.assign(st, { day, fired: 0, lastSkip: '' })
      if (st.fired >= AFTER_PER_DAY) {
        for (const [k] of ended) talks.delete(k)
        st.lastSkip = `${new Date(now).toISOString()} 今天已经给过 ${AFTER_PER_DAY} 次`
        return saveAfter(st)
      }
      const last = Math.max(Number(st.lastAt) || 0, Number(loadReach().lastAt) || 0, Number(night.firedAt) || 0)
      if (now - last < AFTER_GAP_MS) return
      const sc = ctx.get?.('sessionController')
      if (typeof sc?.prompt !== 'function') return
      const list = ended.map(([k, t]) => ({ ...t, label: talkLabel(k), reactions: afterReactions(k, t) }))
      // 这段里有群友的原话，「这一轮是你自己的」只是对她说的；对门卫来说这一轮算群友的（第 30 条）
      // 第 52 条：这段里有人接话，requestId 末尾带 -r（门按「有外人」算）；没人接话的照旧。triggerRoles 的键和 requestId 用同一个后缀
      const afterR = list.some((t) => t.reactions?.length > 0) ? '-r' : ''
      if (list.some((t) => t.reactions?.length > 0)) triggerRoles.set(`sys-after-${now}${afterR}`, 'member')
      reaching.set(sessionId, { kind: 'after', state: 'queued', chars: 0, sent: 0, tools: [], routed: true, at: now })
      // 第 35 条：放行的结果也带上（这一下多半就是主人放行了她在群里的话才来的）
      const afterTeachScope = afterR === '' && ended.length === 1 ? ended[0][0] : ''
      const teachNotes = afterTeachScope !== '' ? teachHook.take(afterTeachScope) : []
      try {
        await sc.prompt(
          { requestId: `sys-after-${now}${afterR}`, sessionId, mode: 'queue', content: [{ type: 'text', text: `${afterText(now, list)}${teachNotes.length === 0 ? '' : `\n\n${teachNotes.join('\n')}`}` }] },
          AbortSignal.timeout(60_000),
        )
      } catch (err) {
        if (afterTeachScope !== '') teachHook.back(teachNotes, afterTeachScope)
        reaching.delete(sessionId)
        st.lastSkip = `${new Date(now).toISOString()} 叫醒失败：${String(err?.message ?? err).slice(0, 160)}`
        return saveAfter(st)
      }
      for (const [k] of ended) talks.delete(k)
      st.fired = (st.fired ?? 0) + 1
      st.lastAt = now
      st.lastSkip = ''
      note({ session: sessionId, after: ended.map(([k]) => k) })
      saveAfter(st)
    } catch (err) {
      warn(`聊完那一下出错：${err?.message ?? err}`)
    } finally {
      afterTicking = false
    }
  }

  ctx.on('session/event', (session, event) => {
    const id = String(session?.id ?? '')
    if (event?.type === 'turn/start') {
      const agent = awaitingHome.get(id)
      if (agent && isMainAgent(agent)) {
        awaitingHome.delete(id)
        addMainTools(agent)
      }
      busySessions.add(id)
      const r = reaching.get(id)
      if (r?.state === 'queued') r.state = 'running'
    } else if (event?.type === 'assistant/message') {
      const r = reaching.get(id)
      if (r?.state === 'running') {
        const content = event.data?.message?.content ?? []
        r.chars += content.filter((b) => b?.type === 'text').map((b) => b.text).join('').trim().length
        if (r.kind === 'night' || r.kind === 'after') for (const b of content) if (b?.type === 'tool-call') r.tools.push(String(b.name))
      }
    } else if (event?.type === 'turn/end') {
      busySessions.delete(id)
      lastTurnEnd.set(id, Date.now())
      memRecallTurnEnd(id) // 第 40 条：这一轮记着的 Mem 回忆清掉
      if (id === mainSessionId()) {
        stsAfterTurn()
        factSyncTrigger()
        try { // 第 58 条：当场落盘，部署脚本拿它认这一轮是不是 completed（安静时段没有别的事件替它落盘）
          const k = event.data?.reason?.kind
          status.mainTurnEnd = { at: new Date().toISOString(), kind: typeof k === 'string' ? k.slice(0, 40) : 'unknown' }
          writeStatus()
        } catch { /* 只是记一下 */ }
      }
      const r = reaching.get(id)
      if (r?.state === 'running' && (r.kind === 'night' || r.kind === 'after')) {
        // 只记她动了哪些工具，不记写了什么：那些字是她的
        reaching.delete(id)
        const own = status[r.kind]
        own.lastTools = [...new Set(r.tools)]
        own.lastOutcome = r.tools.length > 0 ? 'did' : r.chars > 0 ? 'wrote' : 'quiet'
        note({ session: id, [`${r.kind}Outcome`]: own.lastOutcome, tools: own.lastTools })
        writeStatus()
      } else if (r?.state === 'running') {
        reaching.delete(id)
        // 路由下她写的字不会发出去，发没发看她有没有 im_send 给主人
        const spoke = r.routed ? r.sent > 0 : r.chars > 0
        status.reach.lastOutcome = spoke ? 'spoke' : 'silent'
        status.reach.lastChars = r.chars
        note({ session: id, reachOutcome: status.reach.lastOutcome, chars: r.chars, sent: r.sent })
        writeStatus()
      }
      // 第 47 条：合并后的轮数（turnsSinceMerge）不再数：只给 lifeSection 附原话用，早就过了 40 轮。router.json 里那个数留着不动
    }
  })
  const startReachTimer = () => {
    const timer = setInterval(() => { void reachTick(); void nightTick(); void afterTick(); void inboxTick(); if (LB_FEAT.sts) void stsListen() }, REACH_TICK_MS) // 第 54 条：尖塔关着不听
    return () => clearInterval(timer)
  }
  if (typeof ctx.effect === 'function') ctx.effect(startReachTimer, 'local-bridge.reach')
  else ctx.on('dispose', startReachTimer())

