  // ---- 夜里那一轮（见 NIGHT_WINDOW）----
  // 回合结束的时间：要等她静下来才叫。重启后不知道，就从插件起来那会儿算
  const lastTurnEnd = new Map()
  const bootAt = Date.now()
  const loadNight = () => {
    try { return JSON.parse(readFileSync(NIGHT_STATE, 'utf8')) } catch { return {} }
  }
  const saveNight = (st) => {
    try { writeFileSync(NIGHT_STATE, JSON.stringify(st, null, 2)) } catch { /* 最坏今晚多叫一次*/ }
    Object.assign(status.night, { day: st.day ?? '', firedAt: st.firedAt ? new Date(st.firedAt).toISOString() : null, lastSkip: st.lastSkip ?? '' })
    writeStatus()
  }
  /** 从 since 起她在 QQ 上往哪儿说过几次话：数她会话日志里的 im_send*/
  const spokeSince = (sessionId, since) => {
    const count = new Map()
    try {
      const file = findSessionLog(sessionId)
      if (file === null) return []
      for (const e of readZstdJsonl(file)) {
        if (e.type !== 'tool/call' || e.data?.name !== IM_SEND || !(Number(e.time) >= since)) continue
        const args = typeof e.data.arguments === 'string' ? JSON.parse(e.data.arguments) : e.data.arguments
        const m = /^qq:(.+)$/.exec(String(args?.chat ?? ''))
        if (m !== null) count.set(m[1], (count.get(m[1]) ?? 0) + 1)
      }
    } catch { /* 数不出来就不提*/ }
    // 第 35 条：教学模式按真发出去的来校正（调用了没发出去的减掉，昨天交给主人、今天才发出去的加上）
    for (const [chatId, d] of teachHook.adjust(since, sessionId)) {
      const left = (count.get(chatId) ?? 0) + d
      if (left > 0) count.set(chatId, left)
      else count.delete(chatId)
    }
    return [...count].sort((a, b) => b[1] - a[1]).map(([chatId, n]) => `${qqChatLabel(chatId)}（${n} 次）`)
  }
  let nightTicking = false
  const NIGHT_PROMPT_TIMEOUT_MS = 60_000
  const NIGHT_SIGNALS_IMPERATIVE = /(?:请修改|建议你|你应该|务必|写日记|复盘一下)/
  const nightSafeHex12 = (seed) => createHash('sha256').update(String(seed ?? ''), 'utf8').digest('hex').slice(0, 12)
    .replace(/(\d{4})(\d)/g, (_, pre, d) => pre + 'abcdef'[Number(d) % 6])
  const nightSanitizeId = (rawId) => {
    const s = typeof rawId === 'string' ? rawId.trim() : ''
    if (s === '') return ''
    if (/(?:rt:)?qq:(?:group|private):\d{5,}/i.test(s) || /\d{6,}/.test(s)) return `ref_${nightSafeHex12(s)}`
    return s
  }
  const nightSignalsPath = () => {
    const envP = process.env.FISH_NIGHTLY_SIGNALS_FILE
    return typeof envP === 'string' && isAbsolute(envP) ? resolve(envP) : stateFile('local-bridge.nightly-signals.json')
  }
  const prevNightCalendarDay = (dayStr) => {
    const ms = Date.parse(`${dayStr}T12:00:00Z`)
    if (!Number.isFinite(ms)) return ''
    return new Date(ms - 86_400_000).toISOString().slice(0, 10)
  }
  const nightEvidenceFor = (day, st = {}) => {
    try {
      const fp = nightSignalsPath()
      const lst = lstatSync(fp)
      if (!lst.isFile() || lst.isSymbolicLink() || lst.nlink > 1 || lst.size > 16_384) return { text: '', tag: '' }
      const j = JSON.parse(readFileSync(fp, 'utf8'))
      if (!j || typeof j !== 'object' || Array.isArray(j)) return { text: '', tag: '' }
      const jDay = typeof j.day === 'string' ? j.day : ''
      // S4：兼容 00:00–03:00 对账写下的前一夜日界，靠 consumedSignalsTag 保证每份信号最多消费一次且过期（>1天）不用
      if (jDay !== day && jDay !== prevNightCalendarDay(day)) return { text: '', tag: '' }
      const sigTag = `${jDay}:${typeof j.generatedAt === 'string' ? j.generatedAt : lst.mtimeMs}`
      if (st.consumedSignalsTag && st.consumedSignalsTag === sigTag) return { text: '', tag: '' }
      let body = ''
      let count = 0
      if (typeof j.text === 'string' && j.text.trim() !== '') {
        body = j.text.trim()
        count = Number.isInteger(j.count) && j.count > 0 ? j.count : 1
      } else if (Array.isArray(j.signals) && j.signals.length > 0) {
        const items = []
        for (const s of j.signals.slice(0, 3)) {
          if (!s || typeof s !== 'object') continue
          const topic = String(s.topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 24)
          const oSnip = String(s.olderSnippet ?? s.olderText ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
          const nSnip = String(s.newerSnippet ?? s.newerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 90)
          if (oSnip === '' || nSnip === '') continue
          const oMeta = [s.olderDate, nightSanitizeId(s.olderId)].filter((x) => typeof x === 'string' && x !== '').join(' ')
          const nMeta = [s.newerDate, nightSanitizeId(s.newerId)].filter((x) => typeof x === 'string' && x !== '').join(' ')
          items.push(`- ${topic ? `[${topic}] ` : ''}旧记录${oMeta ? `（${oMeta}）` : ''}：「${oSnip}」 ↔ 近期${nMeta ? `（${nMeta}）` : ''}：「${nSnip}」`)
        }
        if (items.length === 0) return { text: '', tag: '' }
        count = items.length
        body = ['（本地扫描器按字面对出的几组前后记录，不替你下结论，查不查、改不改都由你：', ...items, '）'].join('\n')
      }
      if (body === '' || NIGHT_SIGNALS_IMPERATIVE.test(body)) return { text: '', tag: '' }
      const cleaned = body
        .replace(WAKE_WORDS_SEPS, '')
        .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
        .split(REACH_TRIGGER).join('')
        .trim()
      if (cleaned === '') return { text: '', tag: '' }
      const out = [...cleaned].length <= 800 ? cleaned : [...cleaned].slice(0, 799).join('') + '…'
      status.night.evidenceDay = jDay
      status.night.evidenceCount = count
      statusDirty = true
      return { text: out, tag: sigTag }
    } catch {
      return { text: '', tag: '' }
    }
  }
  const nightTick = async () => {
    if (nightTicking || !routerOn || !channels.has('qq')) return
    nightTicking = true
    try {
      const now = Date.now()
      if (!inNightWindow(now)) return
      const day = nightDay(now)
      const st = loadNight()
      if (st.day !== day) Object.assign(st, { day, firedAt: null, retryAt: null, lastSkip: '' })
      if (st.firedAt || (st.retryAt && now < st.retryAt)) return
      const sessionId = mainSessionId()
      if (sessionId === null) return
      const stale = reaching.get(sessionId)
      if (stale !== undefined && now - stale.at > 15 * 60_000) reaching.delete(sessionId)
      if (busySessions.has(sessionId) || reaching.has(sessionId) || stsBusy() || vrcBusy()) return
      if (inboxBusy(sessionId)) return
      if (debounceHooks.holding()) return // 第 55 条：有攒着还没给她的消息
      if (now - (lastTurnEnd.get(sessionId) ?? bootAt) < NIGHT_IDLE_MS) return
      if (fishWakeRecent(now)) return
      const reachAt = Number(loadReach().lastAt)
      if (Number.isFinite(reachAt) && now - reachAt < NIGHT_AFTER_REACH_MS) return
      const afterAt = Number(loadAfter().lastAt)
      if (Number.isFinite(afterAt) && now - afterAt < NIGHT_AFTER_REACH_MS) return
      const sc = ctx.get?.('sessionController')
      if (typeof sc?.prompt !== 'function') return
      const nightEv = nightEvidenceFor(day, st)
      // 夜间 60s 整理与压缩提醒互斥：有对照证据且主会话未逼近上限 (< 190k) 时压掉压缩提醒
      const nightNudge = nightEv.text !== '' && lastMainInputTokens < 190_000 ? '' : directoryWakeCompressLine()
      // S4（规则 4）：系统提示段绝不放私密原句，只放无原句压缩提醒；私密对照证据只附在当轮入站消息末尾
      const sysExtra = nightNudge
      const nightPromptText = nightEv.text !== '' ? `${REACH_TRIGGER}\n\n${nightEv.text}` : REACH_TRIGGER
      status.night.timeoutMs = NIGHT_PROMPT_TIMEOUT_MS
      reaching.set(sessionId, { kind: 'night', section: nightSection(now, spokeSince(sessionId, nightDayStart(day))) + (sysExtra !== '' ? '\n' + sysExtra : ''), state: 'queued', chars: 0, sent: 0, tools: [], routed: true, at: now })
      try {
        await sc.prompt(
          { requestId: `sys-night-${now}`, sessionId, mode: 'queue', content: [{ type: 'text', text: nightPromptText }] },
          AbortSignal.timeout(NIGHT_PROMPT_TIMEOUT_MS),
        )
      } catch (err) {
        reaching.delete(sessionId)
        st.retryAt = now + NIGHT_RETRY_MS
        st.lastSkip = `${new Date(now).toISOString()} 叫醒失败：${String(err?.message ?? err).slice(0, 160)}`
        saveNight(st)
        return
      }
      st.firedAt = now
      st.lastSkip = ''
      if (nightEv.tag !== '') st.consumedSignalsTag = nightEv.tag
      note({ session: sessionId, night: day })
      saveNight(st)
    } catch (err) {
      warn(`夜里那一轮出错：${err?.message ?? err}`)
    } finally {
      nightTicking = false
    }
  }

