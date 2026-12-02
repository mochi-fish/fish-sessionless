  // ---- 开关 gate.json：每次调用 stat 一下，mtime、大小变了才重读 ----
  let gateCfgKey = null
  let gateCfg = AUD.gateConfig(null, { why: GATE_WHY, rootMissing: false })
  let gateModeSeen = null // 上一次记 gate-mode 时的样子
  const gateCfgSet = (cfg) => {
    gateCfg = cfg
    if (cfg.bad > 0 || cfg.source === 'bad') gateStat.switchBad += 1
    const seen = { mode: cfg.mode, source: cfg.source, rearm: cfg.rearm, autoAudit: cfg.autoAudit }
    if (gateModeSeen === null || Object.keys(seen).some((k) => seen[k] !== gateModeSeen[k])) {
      const from = gateModeSeen === null ? null : gateModeSeen.mode
      gateModeSeen = seen
      if (gateLedger !== null) {
        gateLedger.row('op', () => ({
          ref: { layer: 'gate', action: 'gate-mode' },
          data: { from, to: cfg.mode, source: cfg.source, by: cfg.by, bad: cfg.bad, rearm: cfg.rearm, autoAudit: cfg.autoAudit },
          author: 'bridge', status: 'changed',
        }))
      }
    }
    statusDirty = true
  }
  const gateCfgNow = () => {
    try {
      if (GATE_FILE === null) {
        if (gateCfgKey === null) { gateCfgKey = 'none'; gateCfgSet(AUD.gateConfig(null, { why: GATE_WHY, rootMissing: false })) }
        return gateCfg
      }
      let st = null
      let code = null
      try { st = statSync(GATE_FILE) } catch (e) { code = String(e?.code ?? 'E') }
      const missing = st === null && (code === 'ENOENT' || code === 'ENOTDIR')
      const rootMissing = missing && gateRootInfo.why === 'live' && !gateRootThere()
      const key = st !== null ? `f|${st.mtimeMs}|${st.size}` : `x|${code}|${rootMissing}`
      if (key === gateCfgKey) return gateCfg
      gateCfgKey = key
      let raw = null
      if (st !== null) { try { raw = readFileSync(GATE_FILE, 'utf8') } catch { raw = false } } else if (!missing) raw = false
      gateCfgSet(AUD.gateConfig(raw, { why: GATE_WHY, rootMissing }))
      return gateCfg
    } catch {
      gateOops()
      return gateCfg
    }
  }

