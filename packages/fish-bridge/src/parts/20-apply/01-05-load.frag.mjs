  // ---- 载入核心、开写者、拆卸 ----
  const ledgerReady = (core) => {
    if (core?.SCHEMA !== 1 || !/^0\.[12]\./.test(String(core?.VERSION ?? ''))) { ledgerEarly.length = 0; ledgerSet('mismatch', 'version'); return }
    ledgerCore = core
    ledger.core = { version: String(core.VERSION), schema: core.SCHEMA }
    if (ledgerGone) { ledgerEarly.length = 0; ledgerSet('off', null); return }
    const home = homedir()
    const r = LB_TEST ? core.ledgerRoot({ env: LB_LEDGER_ENV(), selfFile: LB_SELF_FILE, liveFile: LB_LIVE_FILE, home }) : lbLedgerRootOf() // 正式装的：和 fish-ledger 同一个算法；测试副本照 P0 的判法（不是线上那份就没有根，除非给了 FISH_LEDGER_DIR）
    ledgerRootDir = typeof r?.root === 'string' && r.root !== '' ? r.root : null
    ledger.root = ledgerRootDir === null ? null : core.maskPath(ledgerRootDir, home)
    if (ledgerRootDir === null) { ledgerEarly.length = 0; ledgerSet('no-root', r?.why ?? null); return }
    // 主人的假名先核：和 meta.json 里的不一样就不开写者（不拿锁、不写行）
    const meta = core.readMeta(ledgerRootDir)
    const key = core.loadKey(ledgerRootDir)
    if (meta !== null && key !== null && core.pseudoId(key, 'qq:private', REACH_CHAT.replace(/^private:/, '')) !== meta.owner?.qqPrivate) {
      ledgerEarly.length = 0
      ledgerSet('off', 'owner-mismatch')
      return
    }
    ledgerW = core.openWriter({ root: ledgerRootDir, writer: 'bridge', version: LEDGER_VERSION })
    ledgerTickAt = Date.now()
    ledgerPeekAt = Date.now()
    ledgerSync()
    ledgerPeek()
    if (ledgerOn()) {
      for (const it of ledgerEarly.splice(0)) {
        try { it.fn(ledgerIso(it.at)); ledger.preCoreReplayed += 1 } catch { ledgerOops() }
      }
    }
    ledgerEarly.length = 0
  }
  try {
    // 核心是 @mochi-fish/ledger-core；测试副本（FISH_BRIDGE_TEST=1）可以用 FISH_LEDGER_CORE 给一份绝对路径换掉它
    const fromEnv = LB_TEST ? process.env.FISH_LEDGER_CORE : undefined
    const coreLoad = typeof fromEnv === 'string' && fromEnv !== '' && isAbsolute(fromEnv) ? import(pathToFileURL(fromEnv).href) : import('@mochi-fish/ledger-core')
    coreLoad.then((core) => {
      try { ledgerReady(core) } catch { ledgerOops(); ledgerEarly.length = 0; if (ledgerW === null) ledgerSet('error', null) }
    }, () => { ledgerEarly.length = 0; ledgerSet('no-core', 'import') })
  } catch {
    ledgerSet('no-core', 'import')
  }
  // 拆：排着的请求清单一律记成只记数（每个 rid 都有一行）→ 冲缓冲、写 writer-stop、关 fd、删自己的锁
  const ledgerStart = () => () => {
    ledgerGone = true
    try {
      ledgerEarly.length = 0
      for (const job of ledgerJobs.splice(0)) {
        try { ledgerReqRow(job, 'count-only', ledgerReqData(job, { skipped: 'queue' })) } catch { ledgerOops() }
      }
      if (ledgerW !== null) { ledgerW.close('dispose'); ledgerSync() }
    } catch {
      ledgerOops()
    }
  }
  if (typeof ctx.effect === 'function') ctx.effect(ledgerStart, 'local-bridge.ledger')
  else ctx.on('dispose', ledgerStart())

