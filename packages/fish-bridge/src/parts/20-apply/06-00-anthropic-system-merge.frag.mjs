  // ---- 9. 走 Anthropic 时合并同一空档里的 system 消息（见 mergePendingSystem）----
  // 请求对象是冻结的、最内层也直接用它，所以要改只能换一个新对象重新走一遍 llm.stream；
  // 新对象做了记号，第二遍直接放行。新对象不带 agent-loop 的标记，只影响会话标题服务认不认它。
  // 同一个钩子也管她的上下文：主人让清掉的消息在这里拿掉（agent/pre-step 只看得到这一步新加的消息，看不到历史）
  const mergedRequests = new WeakSet()
  ctx.inject?.(['llm'], (inner) => {
    inner.on('llm/stream', (options, next) => {
      if (mergedRequests.has(options) || !Array.isArray(options?.messages)) return next()
      let messages = options.messages
      let tools = options.tools
      let toolHistory = options.toolHistory
      const hidden = hideSet()
      if (hidden.size > 0) {
        const kept = withoutHidden(messages, hidden)
        if (kept !== messages) {
          const still = new Set(kept)
          status.contextHidden = messages.filter((m) => !still.has(m)).length // 换成占位的那句也算藏了
          messages = kept
        }
      }
      const hers = isHersRequest(options, messages)
      if (LB_FEAT.shadowCompare) dikeAuditAssembleView(options, hers) // 第 64 条：只读影子比对（功能开关 shadowCompare）
      // 改一次系统提示，旧宿主往历史里追加一整份；DSH 0.2.3 起平常只追加改动的那几段，换整份时才带 reset。
      // 所以从最近那份完整的留起，后面的改动都留，更早的才扔；没有完整的就一条都不扔（只留最后一条会把 fish:identity 丢掉）
      if (hers) {
        const copies = messages.filter((x) => x?.role === 'system' && x?.source?.kind === 'system-prompt')
        const from = copies.findLastIndex(isWholePrompt)
        if (from > 0) {
          const stale = new Set(copies.slice(0, from))
          messages = messages.filter((x) => !stale.has(x))
          status.systemCopiesDropped = from
        }
        // 第 21 条：收尾假调用
        const tidy = withoutJunkTail(messages)
        if (tidy !== messages) {
          status.junkTailHidden = messages.length - tidy.length
          messages = tidy
        }
        // 第 23 条：桌面打字加来源
        messages = withDeskLabel(messages)
        // 第 18 条：杀戮尖塔的局面只留最近两份
        messages = stsTrim(messages)
        // 第 24 条：工具说明（her_leave、send_meme、learn_meme）；第 67 条：指主人的代称
        const ownerTally = { seen: false, fixed: 0, missed: [] }
        tools = withFishToolText(options.tools, ownerTally)
        toolHistory = fishToolHistory(options.toolHistory)
        if (tools !== options.tools) status.fishToolText = true
        if (ownerTally.seen) {
          const to = status.toolOwner
          to.requests += 1
          to.fixed += ownerTally.fixed
          to.missed += ownerTally.missed.length
          if (ownerTally.missed.length > 0) to.lastMissed = ownerTally.missed.slice(0, 16)
          statusDirty = true
        }
        // 第 29 条：中途加的工具并进基线，不靠历史里那条激活记录
        const flat = fishFlatToolHistory(toolHistory, options.tools)
        if (flat !== toolHistory) {
          status.fishToolFlat = toolHistory.updates.length
          toolHistory = flat
        }
      }
      // 第 41 条：她的请求里已经写进历史的 Mem 回忆（nowledge 重新 apply 以后，它的 pre-step 排到第 5 条（续）那道过滤外面，回忆就写进会话记录了）：
      // 一律从送出去的请求里拿掉（会话记录不动；memRecallLeaked 是拿掉的条数，每次请求都算）。桥自己接在那句话后面的那块不是单独一条，不受影响
      if (hers || fishSessionIds.has(String(options.sessionId ?? ''))) {
        const leaked = messages.filter(isMemRecall).length
        if (leaked > 0) {
          messages = messages.filter((m) => !isMemRecall(m))
          status.memRecallLeaked = (status.memRecallLeaked ?? 0) + leaked
        }
      }
      // 第 40 条：Mem 的自动回忆接在引起它的那句话后面（只在这次请求里；所有会话都看，只有记下了的才有）
      messages = withMemRecall(messages, options.sessionId)
      if (existsSync(CONTEXT_DUMP_FLAG) && hers) dumpContext(messages)
      if (options.provider === 'anthropic') {
        // 她的工具增减已经并进基线（第 29 条），那几条 developer 消息宿主对不上账，会整条扔掉；先拿走，别让系统提示的改动并进去一起丢
        const before = hers && messages.some((m) => m?.role === 'developer') ? messages.filter((m) => m?.role !== 'developer') : messages
        const merged = mergePendingSystem(before)
        if (merged !== before) status.systemMerged = (status.systemMerged ?? 0) + 1
        messages = merged
      }
      if (messages === options.messages && tools === options.tools && toolHistory === options.toolHistory) { try { ledgerRequest(options, options, hers) } catch { /* 第 49 条：记不上只计数*/ } return next() }
      const fixed = { ...options, messages, ...(tools === undefined ? {} : { tools }), ...(toolHistory === undefined ? {} : { toolHistory }) }
      mergedRequests.add(fixed)
      statusDirty = true
      try { ledgerRequest(options, fixed, hers) } catch { /* 第 49 条：记不上只计数*/ }
      return inner.llm.stream(fixed)
    }, { prepend: true })
  })
  /** 这次请求是不是她的。她的主会话按会话编号认：旧历史归档以后请求会变短，也可能一条带抬头的来信都不剩。
   *  起标题之类的旁路请求带着同一个编号，但有 purpose，不算；别的会话仍看历史 */
  const isHersRequest = (options, messages) => {
    const sid = String(options?.sessionId ?? '')
    return (sid !== '' && options.purpose === undefined && sid === mainSessionId()) || looksLikeHers(messages)
  }
  /** 历史像不像她那条会话的：有路由标的「（QQ … · qq:…）」*/
  const looksLikeHers = (messages) => messages.length > 20 && messages.some((m) => m?.role === 'user'
    && (Array.isArray(m.content) ? m.content : []).some((b) => (LB_FEAT.vrc === true ? /^（[^）]* · (qq|mc|claude|sts|vrc):/ : /^（[^）]* · (qq|mc|claude|sts):/).test(String(b?.text ?? ''))))

  // 第 40 条：DSH rc.2 的 dsh-tool-subagent-control 给每个 agent 一句必带的运行时上下文 subagent:identity（「You are the root agent. Your name is "lead".」），
  // 和第 7 条去掉的 DSH 身份句是一类。required 的在 system-prompt/assemble 里删了，refreshContext 会按注册表补回来；
  // 只能在她 agent 自己的作用域里登记一份同名、不必带、空字的盖住（离得最近的作用域赢，空字的不渲染）。rc.1 没有这一项：登记了也只是一份空的。
  const SUBAGENT_IDENTITY = 'subagent:identity'
  const coverSubagentIdentity = (agent) => {
    if (!inFishWorkspace(agent)) return
    try {
      const sp = agent?.ctx?.systemPrompt
      if (typeof sp?.context !== 'function') { status.subagentIdentity = 'no-systemPrompt'; return }
      let order = 120 // 宿主的 SUBAGENT_DELEGATION（rc.1、rc.2 都是 120）
      try {
        const o = sp.getContextOrder?.('SUBAGENT_DELEGATION')
        if (Number.isFinite(o)) order = o
      } catch { /* 取不到就用 120*/ }
      agentKeep(agent, sp.context({ name: SUBAGENT_IDENTITY, order, interpolate: false, text: '' }))
      status.subagentIdentity = 'covered'
      status.subagentIdentityCovered = (status.subagentIdentityCovered ?? 0) + 1
    } catch (err) {
      status.subagentIdentity = `failed ${String(err?.message ?? err).slice(0, 80)}`
      warn(`盖不住 subagent:identity：${err?.message ?? err}`)
    }
  }
  // 新建或接管会话时 agent/created 比 home.json 的新编号早。只记住候选，
  // 轮到它时仍须核对主会话编号，同屋的其他会话不能拿到这些工具。
  const awaitingHome = new Map()
  const addMainTools = (agent) => {
    addMemeAdapter(agent)
    addImSend(agent)
    if (LB_FEAT.mc) addMcTool(agent) // 第 54 条：可选功能开关
    if (LB_FEAT.sts) addStsTool(agent)
    if (LB_FEAT.vrc) addVrcTool(agent) // 第 33 条：配置文件也在才有（addVrcTool 自己看）
    if (LB_FEAT.helper) addHelperTool(agent)
    addQqHistoryTool(agent)
    later(PEER_LATE_MS, peerCheck)
    addQzoneTool(agent)
    addGroupSwitchTool(agent)
    addFactMap(agent)
  }
  const agentsReplayed = new WeakSet() // 挂上时已经在、补走过一遍的：宿主晚到的 agent/created 不再走
  const onAgent = ({ agent } = {}) => {
    if (agentsReplayed.has(agent)) return
    ensureRecallFilter()
    coverSubagentIdentity(agent)
    if (inFishWorkspace(agent)) noteFishSession(agent) // 第 41 条：第 9 条认「她的请求」用
    if (!agent?.ctx?.tools?.restrict) return
    pending.set(agent, new Set())
    if (inFishWorkspace(agent)) peerAgents.add(agent)
    status.agentsSeen += 1
    const sid = agent.session?.id
    try {
      agent.ctx.on?.('dispose', () => {
        pending.delete(agent)
        peerAgents.delete(agent)
        agentOffs.delete(agent)
        if (awaitingHome.get(sid) === agent) awaitingHome.delete(sid)
      })
    } catch { /* 拿不到就靠 sweep 跳过*/ }
    if (isOnebotAgent(agent)) addMemeAdapter(agent)
    else if (routerOn) {
      if (isMainAgent(agent)) addMainTools(agent)
      else if (sid && isFishAgent(agent)) awaitingHome.set(sid, agent)
    }
    sweep()
    writeStatus()
  }
  ctx.on('agent/created', onAgent)
  ctx.on('tools/change', sweep)

