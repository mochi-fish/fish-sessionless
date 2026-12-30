  // ---- 送达：imDeliver 每发出一段、im_send 的每个出口----
  /** channel.send 回的东西规范成字符串数组：数组逐个取、对象取 message_id、数字或字符串直接取；不合格式的丢掉并计数，最多 8 个*/
  const ledgerPlatformIds = (v) => {
    const raw = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]
    const out = []
    for (const x of raw) {
      const y = x !== null && typeof x === 'object' ? x.message_id : x
      const s = typeof y === 'string' || (typeof y === 'number' && Number.isFinite(y)) ? String(y) : null
      if (s === null || !LEDGER_PID_RE.test(s) || out.length >= 8) { ledger.platformIdsDropped += 1; continue }
      out.push(s)
    }
    return out
  }
  const ledgerDelivered = (a) => {
    handedHook.part(a) // 第 71 条
    ledgerThrowAt('delivered')
    try {
      if (!ledgerLive()) return
      const at = Date.now()
      const ids = ledgerPlatformIds(a?.ids)
      const x = {
        address: String(a?.address ?? ''), text: String(a?.text ?? ''), i: ledgerInt(a?.i), of: ledgerInt(a?.of), sessionId: a?.sessionId,
        callId: ledgerIdOf(a?.callId), teachId: ledgerIdOf(a?.teachId), replierUsed: a?.replierUsed === true,
      }
      ledgerDo((learnedAt) => {
        if (!ledgerOn()) return
        const key = ledgerCacheKey
        const m = /^([a-z][a-z0-9-]*):(.+)$/.exec(x.address)
        const rd = m === null ? null : ledgerCore.readersOfChat(key, { channel: m[1], chat: m[2], ownerPseudo: ledgerOwner })
        const r = ledgerAppend('delivery', {
          ref: { layer: 'out', address: ledgerCore.pseudoAddress(key, x.address), callId: x.callId, sessionId: ledgerSid(x.sessionId), teachId: x.teachId, part: { i: x.i, of: x.of }, platformIds: ids },
          data: { replierUsed: x.replierUsed }, author: 'fish', relayer: x.replierUsed ? 'replier' : 'bridge',
          readers: rd?.readers ?? ['fish'], readersBy: 'chat', occurredAt: ledgerIso(at), ...(learnedAt !== null ? { learnedAt } : {}),
          status: 'sent', hash: ledgerCore.sayHash(key, x.text), size: { chars: x.text.length },
        })
        if (r !== null) { ledger.delivered += 1; statusDirty = true }
      })
    } catch {
      ledgerOops()
    }
  }
  const ledgerDeliverOp = (x, counter) => (learnedAt) => {
    if (!ledgerOn()) return
    const r = ledgerAppend('op', {
      ref: { layer: 'out', action: 'deliver', address: x.address === '' ? null : ledgerCore.pseudoAddress(ledgerCacheKey, x.address), callId: x.callId, sessionId: ledgerSid(x.sessionId), teachId: x.teachId },
      data: { of: x.of, sentParts: x.sentParts, reason: x.reason, ok: x.ok }, author: 'bridge',
      ...(learnedAt !== null ? { learnedAt } : {}), derivedFrom: [], status: x.status,
    })
    if (r !== null) { ledger[counter] += 1; statusDirty = true }
  }
  const ledgerDeliveryEnd = (a) => {
    ledgerThrowAt('deliveryEnd')
    try {
      if (!ledgerLive()) return
      const status = LEDGER_OUTCOMES.has(a?.outcome) ? a.outcome : 'unknown'
      ledgerDo(ledgerDeliverOp({
        address: typeof a?.address === 'string' ? a.address : '', status, reason: ledgerWhy(a?.reason), sentParts: ledgerInt(a?.sentParts), of: ledgerInt(a?.of),
        ok: status === 'sent', sessionId: a?.sessionId, callId: ledgerIdOf(a?.callId), teachId: ledgerIdOf(a?.teachId),
      }, 'deliverEnds'))
    } catch {
      ledgerOops()
    }
  }
  const ledgerImSendEarly = (a) => {
    ledgerThrowAt('imSendEarly')
    try {
      if (!ledgerLive()) return
      const exec = a?.exec
      ledgerDo(ledgerDeliverOp({
        address: typeof a?.address === 'string' ? a.address : '', status: LEDGER_EARLY_STATES.has(a?.status) ? a.status : 'rejected', reason: ledgerWhy(a?.reason),
        sentParts: 0, of: null, ok: a?.ok === null || a?.ok === undefined ? null : a.ok === true,
        sessionId: exec?.agent?.session?.id, callId: ledgerIdOf(exec?.callId), teachId: ledgerIdOf(a?.teachId),
      }, 'imSendEarly'))
    } catch {
      ledgerOops()
    }
  }
  /** teachQueue 回她的那句里的教学编号；取不到是 null*/
  const ledgerTeachIdOf = (q) => LEDGER_TEACH_ID_RE.exec(String(q?.message ?? ''))?.[1] ?? null
  /** P0.5（heard）用：从一条已经记下的证据派生出来的一行 op（P0 里只定义、不调）*/
  const ledgerDerived = ({ action, from = null, ref = {}, data = null } = {}) => {
    try {
      if (typeof action !== 'string' || !/^[a-z][a-z-]{0,30}$/.test(action) || !ledgerOn()) return null
      const id = ledgerIdOf(from)
      const r = ledgerAppend('op', {
        ref: { layer: 'route', ...(ref !== null && typeof ref === 'object' ? ref : {}), action }, data, author: 'bridge',
        derivedFrom: id === null ? [] : [id], status: data?.dry === true ? 'dry' : 'written',
      })
      if (r !== null) statusDirty = true
      return r
    } catch {
      ledgerOops()
      return null
    }
  }

