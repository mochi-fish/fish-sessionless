  // ---- 请求：llm/stream 钩子的两个出口----
  const ledgerChars = (m) => {
    const c = m?.content
    if (typeof c === 'string') return c.length
    if (!Array.isArray(c)) return 0
    let n = 0
    for (const b of c) if (b?.type === 'text' && typeof b.text === 'string') n += b.text.length
    return n
  }
  const ledgerToolsDigest = (v, tag) => {
    if (v === undefined) return null
    const obj = v !== null && typeof v === 'object'
    const hit = obj ? ledgerToolCache.get(v) : undefined
    if (hit !== undefined && hit[tag] !== undefined) return hit[tag]
    const d = ledgerCore.toolsDigest(ledgerCacheKey, v, tag)
    if (obj) ledgerToolCache.set(v, { ...(hit ?? {}), [tag]: d })
    return d
  }
  const ledgerReqData = (job, extra) => ({
    provider: ledgerStr(job.final?.provider), model: ledgerStr(job.final?.model), reasoningEffort: ledgerStr(job.final?.reasoningEffort), purpose: ledgerStr(job.final?.purpose),
    rewritten: job.rewritten, hers: job.hers, attempt: job.attempt, n: job.msgs.length,
    base: 'count', lcp: null, removed: null, divergeAt: null, samePrev: null, add: null, truncated: false, tools: null, toolHistory: null, digestMs: 0, skipped: null,
    ...extra,
  })
  const ledgerReqRow = (job, st, data, hash = null) => {
    if (!ledgerOn()) return
    const r = ledgerAppend('request-manifest', {
      ref: { layer: 'bridge', rid: job.rid, sessionId: ledgerSid(job.sid), chain: job.chain },
      data, author: 'host', learnedAt: ledgerIso(job.at), status: st, hash,
    })
    if (r === null) return
    ledger.manifests += 1
    if (st === 'count-only') ledger.manifestCountOnly += 1
    else if (st === 'over-budget') ledger.manifestOverBudget += 1
    else if (st === 'failed') ledger.manifestFailed += 1
    if (data?.skipped === 'queue') ledger.manifestSkipped += 1
    statusDirty = true
  }
  const ledgerDigestMs = (ms) => {
    ledger.digestMs.last = ms
    if (ms > ledger.digestMs.max) ledger.digestMs.max = ms
  }
  /** 排着没开始的超过 LEDGER_JOBS_MAX 份：最老的那份不算摘要，直接记数（每个 rid 都有一行）*/
  const ledgerTrimJobs = () => {
    let waiting = ledgerJobs.reduce((n, j) => n + (j.started ? 0 : 1), 0)
    const max = ledgerMs('bridgeJobsMax', LEDGER_JOBS_MAX) // 只有测试钩子能调（黄金请求一口气发二十几份，要每份都算）
    while (waiting > max) {
      const i = ledgerJobs.findIndex((j) => !j.started)
      const [job] = ledgerJobs.splice(i, 1)
      job.started = true
      ledgerReqRow(job, 'count-only', ledgerReqData(job, { skipped: 'queue' }))
      waiting -= 1
    }
  }
  const ledgerFinish = (job) => {
    const key = ledgerCacheKey
    const t0 = performance.now()
    const toolsD = ledgerToolsDigest(job.final?.tools, 'tools')
    const histD = ledgerToolsDigest(job.final?.toolHistory, 'toolhist')
    const meta = { provider: job.final?.provider, model: job.final?.model, reasoningEffort: job.final?.reasoningEffort, purpose: job.final?.purpose }
    const hash = ledgerCore.manifestHash(key, { meta, digests: job.digests, tools: toolsD, toolHistory: histD })
    const delta = ledgerCore.manifestDelta(job.prev?.digests ?? null, job.digests) ?? { lcp: 0, removed: 0, divergeAt: null, first: true }
    const n = job.msgs.length
    let from = job.first ? Math.max(0, n - LEDGER_FIRST_KEEP) : delta.lcp
    let truncated = false
    if (n - from > LEDGER_ADD_MAX) { from = n - LEDGER_ADD_MAX; truncated = true }
    const add = []
    for (let i = from; i < n; i += 1) {
      const m = job.msgs[i]
      add.push([i, ledgerIdOf(m?.id), ledgerStr(m?.role), ledgerStr(m?.source?.kind), ledgerIdOf(m?.source?.rpcId), job.digests[i] || null, ledgerChars(m)])
    }
    job.spent += performance.now() - t0
    const ms = Math.round(job.spent)
    ledgerDigestMs(ms)
    ledgerPrev.delete(job.pkey)
    ledgerPrev.set(job.pkey, { digests: job.digests, hash })
    if (ledgerPrev.size > 64) ledgerPrev.delete(ledgerPrev.keys().next().value)
    ledgerReqRow(job, 'built', ledgerReqData(job, {
      base: job.first ? 'tail64' : 'full', lcp: delta.lcp, removed: delta.removed, divergeAt: delta.divergeAt,
      samePrev: job.prev !== null && job.prev.hash === hash, add, truncated, tools: toolsD, toolHistory: histD, digestMs: ms,
    }), hash)
  }
  /** 算一片（≤ LEDGER_SLICE_MS）；算完或放弃回 true*/
  const ledgerWork = (job) => {
    if (!job.started) {
      job.started = true
      // 只对她的主链算摘要；她的旁路调用、别的会话只记数
      if (!job.hers || job.chain !== 'loop') { ledgerReqRow(job, 'count-only', ledgerReqData(job, { skipped: job.hers ? 'side' : 'not-hers' })); return true }
      if (!ledgerOn()) return true
      job.pkey = `${job.sid}\u0000${job.chain}`
      job.prev = ledgerPrev.get(job.pkey) ?? null
      job.first = job.prev === null
      job.budget = job.first ? ledgerMs('bridgeBudgetFirstMs', LEDGER_BUDGET_FIRST_MS) : ledgerMs('bridgeBudgetMs', LEDGER_BUDGET_MS)
      job.digests = new Array(job.msgs.length)
      job.i = 0
      job.spent = 0
      job.key = ledgerCacheKey
    }
    if (job.key !== ledgerCacheKey || ledgerCacheKey === null) return true
    const slice = ledgerMs('bridgeSliceMs', LEDGER_SLICE_MS)
    const t0 = performance.now()
    while (job.i < job.msgs.length) {
      const m = job.msgs[job.i]
      const obj = m !== null && typeof m === 'object'
      let d = obj ? ledgerCache.get(m) : undefined
      if (d === undefined) {
        d = ledgerCore.messageDigest(job.key, m) ?? ''
        if (obj) ledgerCache.set(m, d)
      }
      job.digests[job.i] = d
      job.i += 1
      if (performance.now() - t0 >= slice) break
    }
    job.spent += performance.now() - t0
    if (job.spent > job.budget) {
      // 超了这一份的预算：放弃，这条链的「上一份」不更新
      const ms = Math.round(job.spent)
      ledgerDigestMs(ms)
      ledgerReqRow(job, 'over-budget', ledgerReqData(job, { base: job.first ? 'tail64' : 'full', digestMs: ms, skipped: 'budget' }))
      return true
    }
    if (job.i < job.msgs.length) return false
    ledgerFinish(job)
    return true
  }
  const ledgerStep = () => {
    let again = false
    try {
      const job = ledgerJobs[0]
      if (job !== undefined) {
        let done = true
        try {
          done = ledgerWork(job)
        } catch {
          ledgerOops()
          try { ledgerReqRow(job, 'failed', ledgerReqData(job, { digestMs: Math.round(job.spent ?? 0) })) } catch { /* 不抛*/ }
        }
        if (done && ledgerJobs[0] === job) ledgerJobs.shift()
      }
      again = ledgerJobs.length > 0 && !ledgerGone
    } catch {
      ledgerOops()
    }
    if (again) setImmediate(ledgerStep)
    else ledgerPumping = false
  }
  const ledgerPump = () => {
    if (ledgerPumping || ledgerGone) return
    ledgerPumping = true
    setImmediate(ledgerStep)
  }
  /**
   * 只在 llm/stream 的两个出口调（A4、A5）：final 是交给下游的那个对象（没改写就是 original，改写了是 fixed）。
   * 同步只做「编号、放进 WeakMap、排队」；摘要在 setImmediate 里算（审查 S8）
*/
  const ledgerRequest = (original, final, hers) => {
    ledgerThrowAt('request')
    try {
      const sid = typeof final?.sessionId === 'string' ? final.sessionId : ''
      if (sid === '' || final === null || typeof final !== 'object' || !ledgerOn()) { ledger.requestsNoRid += 1; statusDirty = true; return }
      const ids = (globalThis[LEDGER_SYM.ids] ??= new WeakMap())
      if (!(ids instanceof WeakMap)) { ledger.requestsNoRid += 1; statusDirty = true; return }
      const seq = (globalThis[LEDGER_SYM.seq] ??= { n: 0 })
      if (!Number.isSafeInteger(seq.n) || seq.n < 0 || seq.n >= 999_999_999_999) seq.n = 0
      seq.n += 1
      const rid = `fq-${process.pid.toString(36)}-${Math.floor(performance.timeOrigin).toString(36)}-${seq.n}`
      ids.set(final, rid)
      const attempt = (ledgerTries.get(final) ?? 0) + 1
      ledgerTries.set(final, attempt)
      ledgerJobs.push({
        rid, original, final, sid, chain: ledgerCore.chainOf(original) ?? 'loop', hers: hers === true || fishSessionIds.has(sid), attempt,
        at: Date.now(), rewritten: final !== original, msgs: Array.isArray(final.messages) ? final.messages : [], started: false,
      })
      ledger.requests += 1
      statusDirty = true
      ledgerTrimJobs()
      ledgerPump()
    } catch {
      ledgerOops()
    }
  }

