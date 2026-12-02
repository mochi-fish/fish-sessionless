  // ---- heard（第 48 条）：发布的样子、真写过的记号 ----
  // 第 48 条失败即关版：mode 是 write / dry / off / off-bad-file / off-no-ledger，开关在证据账根的 heard-switch.json；
  // written 只数这次起来以后的，跨重启的累计在 writtenTotal。这里认「写过」看 writtenTotal（没有这个键的老样子退到 written），重启以后也认得出。
  const gateHeardWritten = (hb) => {
    if (hb === null || typeof hb !== 'object') return 0
    const t = Number(hb.writtenTotal)
    const w = Number(hb.written)
    return Math.max(Number.isFinite(t) ? t : 0, Number.isFinite(w) ? w : 0)
  }
  const gateHeardPub = () => {
    const hb = status.heardBridge
    return hb !== null && typeof hb === 'object' ? { present: true, mode: String(hb.mode ?? ''), written: gateHeardWritten(hb) } : null
  }
  let gateHeardTriedAt = -Infinity
  /** 底里有第 48 条、它记的「写进去的条数」（累计）第一次大于 0：bridge/gate-state.json 写 heardWritten（只写 true，不写回）*/
  const gateHeardCheck = () => {
    try {
      const hb = status.heardBridge
      let w = gateHeardWritten(hb)
      const t = gateHook()
      if (typeof t?.heardWritten === 'number') w = t.heardWritten
      if (!(w > 0)) return
      const cur = gateReadState('bridge')
      if (cur !== null && typeof cur === 'object' && cur.heardWritten === true) return
      gateMem = { ...gateMem, heardWritten: true, heardWrittenAt: gateMem.heardWrittenAt ?? new Date().toISOString() }
      if (cur === 'bad') return // 读不出来的那份本来就按写过算；不在这里改写它
      const now = Date.now()
      if (now - gateHeardTriedAt < GATE_RETRY_MS) return
      gateHeardTriedAt = now
      gateWriteState({ heardWritten: true, heardWrittenAt: gateMem.heardWrittenAt })
    } catch {
      gateOops()
    }
  }
  const gateHeardNow = (cfg) => {
    const fileState = gateReadState('bridge')
    const gs = fileState === 'bad' ? 'bad' : { ...(fileState ?? {}), ...(gateMem.heardWritten === true ? { heardWritten: true } : {}) }
    return AUD.heardHard({ sticky: cfg.heardSticky, gateState: gs, published: gateHeardPub() })
  }

