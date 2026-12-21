  // ---- 来话：route 把一条消息交给 sc.prompt 之前、之后 ----
  const ledgerRouteIn = (a) => {
    ledgerThrowAt('routeIn')
    try {
      if (!ledgerLive()) return null
      const token = { id: null, rpcId: ledgerIdOf(a?.requestId) }
      const x = { channel: a?.channel, chat: a?.chat, requestId: a?.requestId, sessionId: a?.sessionId, mode: a?.mode, look: a?.look === true, text: String(a?.text ?? ''), teachLines: Number.isSafeInteger(a?.teachLines) && a.teachLines > 0 ? a.teachLines : 0, carries: Array.isArray(a?.carries) ? a.carries : null }
      ledgerDo((learnedAt) => {
        if (!ledgerOn()) return
        const key = ledgerCacheKey
        const cls = ledgerCore.classifyRoute(key, { channel: x.channel, chat: x.chat, requestId: x.requestId, ownerPseudo: ledgerOwner, teachLines: x.teachLines })
        if (cls === null) { ledgerOops(); return }
        const r = ledgerAppend('utterance', {
          ref: { layer: 'route', channel: ledgerChan(x.channel), chat: cls.chat, rpcId: token.rpcId, sessionId: ledgerSid(x.sessionId) },
          data: { mode: x.mode === 'steer' ? 'steer' : 'queue', gate: cls.gate, look: x.look, teachLines: x.teachLines, envelopeReaders: cls.envelopeReaders, preCore: learnedAt !== null, ...(x.carries === null ? {} : { carries: x.carries.length }) },
          author: cls.author, relayer: cls.relayer, readers: cls.readers, readersBy: cls.readersBy, occurredAt: null,
          ...(learnedAt !== null ? { learnedAt } : {}),
          status: 'received', hash: ledgerCore.utteranceHash(key, x.content ?? [{ type: 'text', text: x.text }]), size: { chars: x.text.length },
          ...(x.carries === null ? {} : { derivedFrom: x.carries.map((d) => d?.ledger).filter((v) => typeof v === 'string') }), // 第 55 条
        })
        if (r !== null) {
          token.id = r.id
          ledger.routeIn += 1
          statusDirty = true
          try {
            if (ledgerRootDir !== null && !DIKE_BACKUPS_RE.test(ledgerRootDir)) {
              const rdir = join(ledgerRootDir, 'readers')
              mkdirSync(rdir, { recursive: true })
              appendFileSync(join(rdir, 'readers.jsonl'), JSON.stringify({ v: 1, rpcId: token.rpcId, id: r.id, readers: cls.readers, at: new Date().toISOString() }) + '\n', 'utf8')
            }
          } catch { /* ignore*/ }
        }
      })
      return token
    } catch {
      ledgerOops()
      return null
    }
  }
  const ledgerRouteOut = (token, st, err) => {
    ledgerThrowAt('routeOut')
    try {
      if (token === null || typeof token !== 'object' || !ledgerLive()) return
      const failed = st === 'failed'
      const errClass = !failed ? null : err?.name === 'TimeoutError' ? 'timeout' : err?.name === 'AbortError' ? 'abort' : 'other'
      const errCode = failed && typeof err?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(err.code) ? err.code : null
      ledgerDo((learnedAt) => {
        if (!ledgerOn()) return
        const r = ledgerAppend('op', {
          ref: { layer: 'route', action: 'route', rpcId: token.rpcId, utterance: token.id }, data: { errClass, errCode }, author: 'bridge',
          ...(learnedAt !== null ? { learnedAt } : {}), derivedFrom: token.id === null ? [] : [token.id], status: failed ? 'failed' : 'routed',
        })
        if (r !== null) { ledger.routeOut += 1; if (failed) ledger.routeFailed += 1; statusDirty = true }
      })
    } catch {
      ledgerOops()
    }
  }

