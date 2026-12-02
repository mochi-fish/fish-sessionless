  // ---- 退回的状态 gate-state.json：两份都读（自己的写、插件的只读），只写自己的 bridge/ 那份 ----
  const gateStateCache = { bridge: { key: null, val: null }, plugin: { key: null, val: null } }
  /** 读一份：对象、null（不在）、'bad'（读不出）*/
  const gateReadState = (who) => {
    if (GATE_STATE_FILES === null) return null
    const p = GATE_STATE_FILES[who]
    const c = gateStateCache[who]
    let st = null
    let code = null
    try { st = statSync(p) } catch (e) { code = String(e?.code ?? 'E') }
    const key = st !== null ? `f|${st.mtimeMs}|${st.size}` : `x|${code}`
    if (key === c.key) return c.val
    c.key = key
    if (st === null) c.val = code === 'ENOENT' || code === 'ENOTDIR' ? null : 'bad'
    else {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8'))
        c.val = j !== null && typeof j === 'object' && !Array.isArray(j) ? j : 'bad'
      } catch { c.val = 'bad' }
    }
    return c.val
  }
  let gateMem = {} // 写不进盘时只留在内存里的（退回记号、heardWritten）
  /** 往 bridge/gate-state.json 加几个键：写旁边再改名；只建 bridge/ 这一层、从不建根；写不进去就只留在内存里（downgradeVolatile）*/
  const gateWriteState = (patch) => {
    gateMem = { ...gateMem, ...patch }
    try {
      if (GATE_STATE_FILES === null || !gateRootThere()) { gateStat.downgradeVolatile = true; return false }
      const p = GATE_STATE_FILES.bridge
      try { mkdirSync(dirname(p)) } catch (e) { if (e?.code !== 'EEXIST') { gateStat.downgradeVolatile = true; return false } }
      const cur = gateReadState('bridge')
      // 读不出来的那份按「heard 写过」算：改写时把这一点留下
      const base = cur === 'bad' ? { heardWritten: true } : cur !== null && typeof cur === 'object' ? cur : {}
      const body = JSON.stringify({ ...base, ...gateMem, schema: 1, writer: 'bridge', at: new Date().toISOString() }) + '\n'
      const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
      try {
        writeFileSync(tmp, body, { flag: 'wx' })
        renameSync(tmp, p)
      } catch {
        try { rmSync(tmp, { force: true }) } catch { /* 没建成就算了*/ }
        gateStat.downgradeVolatile = true
        return false
      }
      gateStateCache.bridge.key = null
      return true
    } catch {
      gateOops()
      gateStat.downgradeVolatile = true
      return false
    }
  }
  /** 这一刻的自动退回：两份状态文件（和内存里的）有比 gate.json 的 rearm 新的退回记号就算；级别不同时取放得少的 uncertain-only*/
  const gateDowngradeNow = (cfg) => {
    const rearm = typeof cfg?.rearm === 'number' ? cfg.rearm : -Infinity
    let level = null
    let at = null
    for (const s of [gateReadState('bridge'), gateReadState('plugin'), gateMem]) {
      if (s === null || s === 'bad' || typeof s !== 'object') continue
      const t = Date.parse(String(s.downgradedAt ?? ''))
      if (!Number.isFinite(t) || t <= rearm || !AUD.AUTO_AUDIT.includes(s.downgradeLevel)) continue
      level = level === null || level === s.downgradeLevel ? s.downgradeLevel : 'uncertain-only'
      at = at === null ? t : Math.max(at, t)
    }
    gateStat.downgradeLevel = level
    gateStat.downgradedAt = at === null ? null : gateIso(at)
    return level
  }

