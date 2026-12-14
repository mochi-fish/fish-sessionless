  // ---- 1. 隐藏 dsh-fish 的 B 站工具 ----
  try {
    ctx.tools.guard((exec) => {
      { let gg; try { gg = gateGuard(exec) } catch { gg = gateFail(exec) } if (gg !== undefined) return gg } // 第 52 条：门（最前面）
      if (HIDDEN.includes(exec.name)) return HIDDEN_REASON
      if (MEM_FISH_HIDDEN.includes(exec.name) && isFishAgent(exec.agent)) return MEM_HIDDEN_REASON
      if ((FISH_TOOL_HIDDEN.includes(exec.name) || lbFeatureHidden(exec.name)) && inFishWorkspace(exec.agent)) return FISH_TOOL_HIDDEN_REASON // 第 54 条：wincu 关着时按名字前缀藏
      // 第 41 条：decompress 带 toFile 由 trillion-context（billion-context 的 fork）的代理进程自己写盘，哪道门都管不到：她的工作区、帮手那边一律不开
      if (exec.name === 'decompress' && decompressToFile(exec) && (inFishWorkspace(exec.agent) || helperSide(exec.agent))) {
        status.toFileBlocked = (status.toFileBlocked ?? 0) + 1
        statusDirty = true
        return DECOMPRESS_TOFILE_REASON
      }
      { let dg; try { dg = dikeGuard(exec) } catch { dg = undefined } if (dg !== undefined) return dg } // 第 64 条：D-02 内生安全堤
      { const watch = watchHook.guard(exec); if (watch !== undefined) return watch }
      { let lg; try { lg = ledgerGuard(exec) } catch { /* 第 49 条：挡板出错照放行*/ } if (lg !== undefined) return lg }
      if (inFishWorkspace(exec.agent)) {
        const reason = fishFileBlock(exec)
        if (reason !== undefined) {
          status.fishFileBlocked = (status.fishFileBlocked ?? 0) + 1
          statusDirty = true
          return reason
        }
        // 第 34 条：豆包画图的参考图、输出目录、张数
        const doubao = exec.name === 'doubao_paint' ? doubaoPaintBlock(exec) : undefined
        if (doubao !== undefined) {
          doubaoRefused.add(exec)
          status.doubao.refused += 1
          status.doubao.lastError = `${new Date().toISOString()} refused ${doubao.slice(0, 120)}`
          statusDirty = true
          return doubao
        }
      }
      return undefined
    })
    status.guard = true
  } catch (err) {
    warn(`guard 注册失败：${err?.message ?? err}`)
  }

  // DSH 0.2.3-alpha.4 起 getAll 只列此刻可见的工具。旧版还区分可收窄的名字。
  const toolView = (tools, agent) => {
    if (typeof tools.view === 'function') return tools.view(agent)
    const visible = new Map(tools.getAll(agent).map(def => [def.name, def]))
    return { visible, restrictableNames: new Set(visible.keys()) }
  }
  // 还没把该隐藏的名字全部 deny 掉的 agent → 已 deny 的名字。
  // Mem 工具在 MCP 连上后才注册（界面上关了再开也会重新注册），没注册的先挂着等 tools/change。
  const pending = new Map()
  const hiddenFor = (agent) => [
    ...HIDDEN,
    ...(isFishAgent(agent) ? MEM_FISH_HIDDEN : []),
    ...(inFishWorkspace(agent) ? FISH_TOOL_HIDDEN : []),
  ]
  const hide = (agent) => {
    const done = pending.get(agent)
    if (!done) return
    const tools = agent.ctx.tools
    let known
    try { known = toolView(tools, agent).restrictableNames } catch { return }
    const target = hiddenFor(agent)
    const todo = target.filter((n) => !done.has(n) && known.has(n))
    if (todo.length === 0) return
    try {
      tools.restrict({ deny: todo })
    } catch (err) {
      warn(`restrict 失败：${err?.message ?? err}`)
      return
    }
    for (const n of todo) done.add(n)
    if (done.size === target.length) {
      pending.delete(agent)
      status.agentsComplete += 1
    }
    note({ session: String(agent?.session?.id ?? ''), cwd: String(agentCwd(agent) ?? ''), hidden: [...done] })
  }
  // restrict 自己也会触发 tools/change，防止重入
  let busy = false
  const sweep = () => {
    if (busy || pending.size === 0) return
    busy = true
    try {
      for (const agent of [...pending.keys()]) hide(agent)
    } finally {
      busy = false
    }
    writeStatus()
  }

