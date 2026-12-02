  // ---- 账：底里有第 49 条时 gate-made、op/gate-mode、op/gate-downgrade 交给它写，没有时只计数 ----
  // 底里有第 49 条：行交给它的写者（ledgerDo 在核心还没载上时先排着；核心不认 gate-made 这个 kind（0.1.0）时那一行不写，只计数）
  const gateLedger = {
    row: (kind, make) => {
      try {
        if (!ledgerLive()) return
        setImmediate(() => {
          try {
            ledgerDo((learnedAt) => {
              if (!ledgerOn() || !Array.isArray(ledgerCore?.KINDS) || !ledgerCore.KINDS.includes(kind)) return
              const key = ledgerCacheKey
              const f = make({
                sid: (s) => { try { return ledgerSid(s) } catch { return null } },
                id: (x) => ledgerIdOf(x),
                hash: (a) => { try { return key === null ? null : ledgerCore.argsHash(key, a) ?? null } catch { return null } },
              })
              ledgerAppend(kind, { ...f, ...(learnedAt !== null ? { learnedAt } : {}) })
            })
          } catch { ledgerOops() }
        })
      } catch { ledgerOops() }
    },
  }

