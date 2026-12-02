  // ---- 启动：自检、先读一次开关、发布给插件 ----
  try {
    gateStat.selfTest = GATE_AUDIENCE_OK ? AUD.selfTest() : 'version'
    const cfg0 = gateCfgNow()
    gateStatusModes(cfg0, gateDowngradeNow(cfg0))
    gateStat.heardHard = gateHeardNow(cfg0)
    gatePeek()
  } catch {
    gateOops()
    gateStat.state = 'error'
  }
  if (typeof ctx.effect === 'function') ctx.effect(gateStart, 'local-bridge.gate')
  else { const stop = gateStart(); ctx.on('dispose', stop) }

  // 第 36 条：眼、耳、嘴的门（那一段里换成真的）
  let watchHook = { ask: () => {}, readOthers: () => {}, guard: () => undefined }
  // 第 41 条：帮手那边（~/.dsh/helper 里的会话、帮手开的子代理）；第 12 条里换成真的。decompress 的 toFile 在那边也不开
  let helperSide = () => false
  // 第 41 条：Nowledge Mem 的两个开关，启动时读一次（身份段讲 Mem 的那段照它说；认不出就当关）
  const memSwitches = (() => { try { return memSwitchesFrom(readFileSync(DESK_PATCH_YML, 'utf8')) } catch { return { recall: null, sync: null, pattern: false } } })()
  status.memSwitches = memSwitches
  // 第 41 条：nowledge 的触发词表，apply 时读一次（同步读得到就当场读好；退到异步时读完再写一次 status）
  status.memRecallWords = memRecallWordsStat
  void memRecallWordsLoad().then(() => { statusDirty = true })
