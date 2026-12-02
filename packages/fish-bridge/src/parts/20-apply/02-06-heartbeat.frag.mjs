  // ---- 插件心跳：只用来写状态（每轮开头核一次），挡不挡照「有没有判定」走----
  const gatePeek = () => {
    try {
      if (gateRootInfo.root === null) { gateStat.fallback = 'plugin-missing'; return }
      let at = NaN
      try { at = Date.parse(String(JSON.parse(readFileSync(join(gateRootInfo.root, 'plugin', 'heartbeat.json'), 'utf8'))?.at ?? '')) } catch { at = NaN }
      gateStat.fallback = Number.isFinite(at) ? (Date.now() - at <= GATE_ALIVE_MS ? 'plugin-alive' : 'plugin-stale') : 'plugin-missing'
      statusDirty = true
    } catch {
      gateOops()
    }
  }

