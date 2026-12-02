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
