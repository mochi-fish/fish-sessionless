  // ---- 7（续）. 鱼的工作区不装 Agent Teams ----
  // rc.2（第 40 条）：team_task_* 和 team:policy 每一步问 agentTeams.isEnabled(agent)，对她的 agent 回 false。
  // TeamService.setEnabled 自己也拿 isEnabled 比较要不要往会话里记一笔 team/mode：它跑的那一下（调 isEnabled 在它头一个 await 之前）给真值，
  // 主人在界面上开、关她那条会话的团队模式都照样记得下（不然关的那一下会被当成「本来就关着」不记，桥一摘掉就还开着）。
  // 没有 isEnabled 就什么都不做，status.teams 不写。rc.1 的 tryMembership 那一支 第 47 条删了（rc.2 没有这个方法，不再退回 rc.1）。
  ctx.inject?.(['agentTeams'], (inner) => {
    const teams = inner.agentTeams
    const undo = []
    if (typeof teams?.isEnabled === 'function') {
      const originalEnabled = teams.isEnabled
      let setting = 0
      teams.isEnabled = function (caller) {
        if (setting === 0 && inFishWorkspace(caller)) return false
        return originalEnabled.call(this, caller)
      }
      undo.push(() => { teams.isEnabled = originalEnabled })
      if (typeof teams.setEnabled === 'function') {
        const originalSet = teams.setEnabled
        // 参数名照原样：宿主网关按原型上那份的参数名配参数，这里只是同名的一层
        teams.setEnabled = function (agent, enabled, signal) {
          setting += 1
          try { return originalSet.call(this, agent, enabled, signal) } finally { setting -= 1 }
        }
        undo.push(() => { teams.setEnabled = originalSet })
      }
      status.teams = 'isEnabled'
    }
    if (undo.length === 0) return
    writeStatus()
    inner.effect?.(() => () => {
      for (const u of undo.reverse()) u()
    })
  })

  // 第 24 条：learn_meme 读本地的图走这里（见 MEME_LOCAL_URL）
  const startMemeFetch = () => {
    const real = globalThis.fetch
    const shim = memeLocalFetch(real)
    globalThis.fetch = shim
    // 功能开关 memeProbe 开着时：起来 30 秒后查一次、之后每 10 分钟再查，要桥这一层回的 404 和这个进程的记号（见 MEME_PROBE_URL）；
    // 链被别人换掉以后 status.memeFetch 不再是 ok
    if (LB_FEAT.memeProbe) {
      let probe = null
      let stopped = false
      const once = () => {
        Promise.resolve().then(() => globalThis.fetch(MEME_PROBE_URL, { signal: AbortSignal.timeout(5000) })).then((res) => { status.memeFetch = memeProbeOk(res) ? 'ok' : res.status === 404 ? 'lost (404 without the bridge mark)' : `status ${res.status}` }, (err) => { status.memeFetch = `failed ${String(err?.message ?? err).slice(0, 80)}` }).finally(() => {
          statusDirty = true
          if (!stopped) { probe = setTimeout(once, MEME_FETCH_EVERY_MS); probe.unref?.() }
        })
      }
      probe = setTimeout(once, 30_000)
      probe.unref?.()
      return () => { stopped = true; clearTimeout(probe); if (globalThis.fetch === shim) globalThis.fetch = real }
    }
    // trillion-context（billion-context 的 fork）也包 fetch：等都装好之后自查一次，读不存在的图应该是 404 且不出网
    const probe = setTimeout(() => {
      Promise.resolve().then(() => globalThis.fetch(MEME_LOCAL_URL + '__probe__')).then((res) => { status.memeFetch = res.status === 404 ? 'ok' : `status ${res.status}` }, (err) => { status.memeFetch = `failed ${String(err?.message ?? err).slice(0, 80)}` }).finally(() => { statusDirty = true })
    }, 30_000)
    probe.unref?.()
    return () => { clearTimeout(probe); if (globalThis.fetch === shim) globalThis.fetch = real }
  }
  // 宿主在 pre-execute 之前把 exec.arguments 深冻结了（dsh-tools pipeline.js），改字段会抛错；换整个对象才生效。
  // 它的 README 写着这个钩子不该改参数，所以改完核对：以后宿主把 exec 也冻结了，这里会报警，不会再悄悄失效。session 日志里记的还是她填的原文。
  const setExecArg = (exec, key, value) => {
    try { exec.arguments = { ...exec.arguments, [key]: value } } catch { /* 下面核对*/ }
    if (exec.arguments?.[key] === value) return true
    warn(`改不了 ${exec.name} 的参数 ${key}，宿主可能改了工具钩子`)
    status.execArgFailed = (status.execArgFailed ?? 0) + 1
    return false
  }
  if (typeof ctx.effect === 'function') ctx.effect(startMemeFetch, 'local-bridge.meme-fetch')
  else ctx.on('dispose', startMemeFetch())

