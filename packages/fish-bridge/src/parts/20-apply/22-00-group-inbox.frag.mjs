  // ---- 62. 群信箱----
  const inboxStamp = (ms) => {
    const d = new Date(ms)
    const p = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }
  const inboxHhmm = (ms) => {
    const d = new Date(ms)
    const p = (n) => String(n).padStart(2, '0')
    return `${p(d.getHours())}:${p(d.getMinutes())}`
  }
  const inboxAtToday = (now, hm) => {
    const [h, m] = String(hm).split(':').map(Number)
    const d = new Date(now)
    d.setHours(h, m, 0, 0)
    return d.getTime()
  }
  const inboxPostponedZero = () => ({ busy: 0, debounce: 0, owner: 0, fishWake: 0, night: 0, quiet: 0, game: 0, talked: 0, gap: 0, off: 0, unwatched: 0 })
  status.groupInbox = {
    state: 'off',
    file: 'none',
    groups: 0,
    words: 0,
    people: 0,
    peopleUnresolved: 0,
    nameWordsRefused: 0,
    unknownLines: 0,
    receipts: 0,
    editRefused: 0,
    collected: 0,
    queued: {},
    droppedFull: 0,
    expired: 0,
    letters: { today: 0, total: 0 },
    postponed: inboxPostponedZero(),
    capped: { group: 0, total: 0 },
    failed: 0,
    lastAt: null,
    lastError: '',
  }
  const inboxErr = (msg) => {
    status.groupInbox.lastError = `${new Date().toISOString()} ${String(msg?.message ?? msg).slice(0, 140)}`
    statusDirty = true
  }
  const INBOX_UTF8_DEC = new TextDecoder('utf-8', { fatal: true })
  const INBOX_SEPS_RE = new RegExp(`[${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}]`, 'g')
  const INBOX_META_RE = /[.*+?[\](){}|\\^$]/
  const INBOX_SWITCH_KEYS = new Set(['on', 'otherFish', 'nameWords'])
  let inboxSwCache = { sig: '', val: { state: 'off', on: false, otherFish: [], nameWords: true } }
  const inboxSwitch = () => {
    let st
    try { st = statSync(INBOX_SWITCH_FILE) } catch (err) {
      if (err?.code === 'ENOENT') {
        inboxSwCache = { sig: 'none', val: { state: 'off', on: false, otherFish: [], nameWords: true } }
        if (status.groupInbox.state !== 'off') { status.groupInbox.state = 'off'; statusDirty = true }
        return inboxSwCache.val
      }
      const bad = { state: 'bad-switch', on: false, otherFish: [], nameWords: true }
      status.groupInbox.state = 'bad-switch'
      statusDirty = true
      return bad
    }
    const sig = `${st.mtimeMs}:${st.size}`
    if (sig === inboxSwCache.sig) return inboxSwCache.val
    const bad = () => {
      const v = { state: 'bad-switch', on: false, otherFish: [], nameWords: true }
      inboxSwCache = { sig, val: v }
      status.groupInbox.state = 'bad-switch'
      statusDirty = true
      return v
    }
    if (!st.isFile() || st.size > 2048) return bad()
    let raw
    try { raw = readFileSync(INBOX_SWITCH_FILE, 'utf8') } catch { return bad() }
    let obj
    try { obj = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) } catch { return bad() }
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return bad()
    for (const k of Object.keys(obj)) if (!INBOX_SWITCH_KEYS.has(k)) return bad()
    if (typeof obj.on !== 'boolean') return bad()
    let otherFish = []
    if (obj.otherFish !== undefined) {
      if (!Array.isArray(obj.otherFish) || obj.otherFish.length > 4) return bad()
      for (const x of obj.otherFish) if (typeof x !== 'string' || !/^\d{5,20}$/.test(x)) return bad()
      otherFish = [...new Set(obj.otherFish)]
    }
    let nameWords = true
    if (obj.nameWords !== undefined) {
      if (typeof obj.nameWords !== 'boolean') return bad()
      nameWords = obj.nameWords
    }
    const val = { state: obj.on ? 'on' : 'off', on: obj.on, otherFish, nameWords }
    inboxSwCache = { sig, val }
    if (status.groupInbox.state !== 'tripped' || !obj.on) status.groupInbox.state = val.state
    statusDirty = true
    return val
  }

  let inboxSaveTimer = null
  let inboxStopped = false
  let inboxConsecErrs = 0
  let inboxTrippedDay = ''
  let inboxLastOwnerAt = 0
  let inboxLastDeskAt = 0
  let inboxLastAnySentAt = 0
  let inboxSending = null
  const inboxTalkHoldUntil = new Map()
  const inboxRetryNotBefore = new Map()
  const inboxSpeakerSalt = randomUUID()

  const inboxEmptyState = () => ({
    v: 1,
    day: nightDay(Date.now()),
    sentToday: {},
    sentTotalToday: 0,
    lettersTotal: 0,
    lastLetterAt: {},
    queue: {},
    counts: {},
    people: {},
    slotsDone: {},
    failures: {},
    lastReceiptSha: '',
    prevSha: '',
    prevAt: null,
    prevText: '',
    aliveAt: 0,
  })
  const inboxState = (() => {
    const base = inboxEmptyState()
    if (!existsSync(INBOX_STATE_FILE)) return base
    try {
      const s = JSON.parse(readFileSync(INBOX_STATE_FILE, 'utf8'))
      if (s === null || typeof s !== 'object' || Array.isArray(s) || s.v !== 1) throw new Error('v !== 1')
      const out = {
        ...base,
        day: typeof s.day === 'string' ? s.day : base.day,
        sentToday: s.sentToday && typeof s.sentToday === 'object' ? { ...s.sentToday } : {},
        sentTotalToday: Number(s.sentTotalToday) || 0,
        lettersTotal: Number(s.lettersTotal) || 0,
        lastLetterAt: s.lastLetterAt && typeof s.lastLetterAt === 'object' ? { ...s.lastLetterAt } : {},
        queue: s.queue && typeof s.queue === 'object' ? { ...s.queue } : {},
        counts: s.counts && typeof s.counts === 'object' ? { ...s.counts } : {},
        people: s.people && typeof s.people === 'object' ? { ...s.people } : {},
        slotsDone: s.slotsDone && typeof s.slotsDone === 'object' ? { ...s.slotsDone } : {},
        failures: s.failures && typeof s.failures === 'object' ? { ...s.failures } : {},
        lastReceiptSha: typeof s.lastReceiptSha === 'string' ? s.lastReceiptSha : '',
        prevSha: typeof s.prevSha === 'string' ? s.prevSha : '',
        prevAt: Number.isFinite(s.prevAt) ? s.prevAt : null,
        prevText: typeof s.prevText === 'string' ? s.prevText : '',
        aliveAt: Number(s.aliveAt) || 0,
      }
      const bootNow = Date.now()
      if (out.aliveAt > 0 && bootNow - out.aliveAt > 10 * 60_000) {
        for (const c of Object.values(out.counts)) {
          if (c && typeof c === 'object' && !c.gapNote) c.gapNote = { from: out.aliveAt, to: bootNow }
        }
      }
      return out
    } catch (err) {
      try { renameSync(INBOX_STATE_FILE, `${INBOX_STATE_FILE}.bad-${Date.now()}`) } catch { /* ignore*/ }
      inboxErr(`群信箱状态文件读不出，已改名留存：${err?.message ?? err}`)
      return base
    }
  })()
  status.groupInbox.letters.today = inboxState.sentTotalToday
  status.groupInbox.letters.total = inboxState.lettersTotal

  const inboxSyncQueuedStatus = () => {
    const q = {}
    for (const [gid, arr] of Object.entries(inboxState.queue)) {
      if (Array.isArray(arr) && arr.length > 0) q[gid] = arr.length
    }
    status.groupInbox.queued = q
    statusDirty = true
  }
  inboxSyncQueuedStatus()

  const inboxFlushState = () => {
    if (inboxSaveTimer !== null) { clearTimeout(inboxSaveTimer); inboxSaveTimer = null }
    try {
      const tmp = `${INBOX_STATE_FILE}.tmp-${process.pid}`
      writeFileSync(tmp, JSON.stringify(inboxState), 'utf8')
      renameSync(tmp, INBOX_STATE_FILE)
    } catch (err) { inboxErr(`写群信箱状态失败：${err?.message ?? err}`) }
    writeStatus()
  }
  const inboxSave = () => {
    if (inboxStopped) return
    if (inboxSaveTimer !== null) return
    inboxSaveTimer = setTimeout(inboxFlushState, 2000)
    inboxSaveTimer.unref?.()
  }

  const inboxSafeRegularTarget = (file) => {
    try {
      const l = lstatSync(file)
      return l.isFile() && !l.isSymbolicLink() && l.nlink <= 1
    } catch (err) {
      return err?.code === 'ENOENT'
    }
  }
  const inboxWriteSeenAtomic = (content) => {
    if (!inboxSafeRegularTarget(INBOX_SEEN_FILE)) {
      inboxErr('群信箱-桥读到的.md 不是普通单链接文件，拒写')
      return false
    }
    const tmp = `${INBOX_SEEN_FILE}.tmp-${process.pid}-${Date.now()}`
    try {
      writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx' })
      if (!inboxSafeRegularTarget(INBOX_SEEN_FILE)) {
        try { rmSync(tmp, { force: true }) } catch { /* ignore*/ }
        inboxErr('群信箱-桥读到的.md 在写入前变成链接，拒写')
        return false
      }
      renameSync(tmp, INBOX_SEEN_FILE)
      return true
    } catch (err) {
      try { rmSync(tmp, { force: true }) } catch { /* ignore*/ }
      inboxErr(`写 群信箱-桥读到的.md 失败：${err?.message ?? err}`)
      return false
    }
  }
  const inboxArchiveOld = (rawText, sha, now) => {
    if (inboxState.prevSha === sha) return
    if (inboxState.prevSha !== '' && inboxState.prevText.trim() !== '') {
      if (!inboxSafeRegularTarget(INBOX_OLD_FILE)) {
        inboxErr('群信箱-以前的.md 不是普通单链接文件，没往里写')
      } else {
        try {
          const from = Number.isFinite(inboxState.prevAt) ? inboxStamp(inboxState.prevAt) : '以前'
          appendFileSync(INBOX_OLD_FILE, `---- ${from} 到 ${inboxStamp(now)} 用的是这一份 ----\n${inboxState.prevText.replace(/\s+$/, '')}\n\n`, 'utf8')
        } catch (err) { inboxErr(`写 群信箱-以前的.md 失败：${err?.message ?? err}`) }
      }
    }
    inboxState.prevSha = sha
    inboxState.prevAt = now
    inboxState.prevText = rawText
    inboxSave()
  }

  const inboxCleanLine = (s) => {
    let out = ''
    for (const ch of String(s ?? '').replace(INBOX_SEPS_RE, '')) {
      const cp = ch.codePointAt(0)
      if (cp < 0x20 && ch !== '\t') continue
      if (cp === 0x7f) continue
      if (OWNER_MARK_INVIS.test(ch) && ch !== ' ' && ch !== '\t' && ch !== '\u3000') continue
      out += ch
    }
    return out.normalize('NFKC').trim()
  }
  const inboxStripMentions = (s) => {
    const str = String(s ?? '')
    let out = ''
    let i = 0
    while (i < str.length) {
      if (str[i] === '@') {
        let j = i + 1
        while (j < str.length && !/\s/.test(str[j])) j += 1
        i = j
        while (i < str.length && str[i] === ' ') i += 1
        continue
      }
      out += str[i]
      i += 1
    }
    return out.normalize('NFKC').toLowerCase()
  }
  const inboxIsNameWord = (word) => {
    const w = word.normalize('NFKC').toLowerCase()
    if (GROUP_NAME_RE.test(w)) return true
    const selfNick = groupNames.get(FISH_QQ) ? notOwnerName(groupNames.get(FISH_QQ)).normalize('NFKC').toLowerCase() : ''
    const names = [...inboxSelfNames().map((x) => x.toLowerCase()), ...(selfNick.length >= 2 ? [selfNick] : [])]
    for (const nm of names) {
      if (w.includes(nm)) return true
      if ([...w].length >= 2 && nm.includes(w)) return true
    }
    return false
  }
  const inboxNickBase = (who) => {
    const s = String(who ?? '')
    for (const lb of OWNER_LABELS()) {
      const suf = `（${lb}）`
      if (s.endsWith(suf)) return s.slice(0, -suf.length).trim()
    }
    return s.trim()
  }
  const inboxResolvePerson = (gid, token, selfId, otherFish) => {
    if (/^\d{5,12}$/.test(token)) {
      if (token === selfId) return { ok: false, why: '不能写你自己' }
      if (otherFish.includes(token)) return { ok: false, why: '总闸排除了这个号' }
      return { ok: true, uid: token, how: 'id' }
    }
    const lines = Array.isArray(groups[gid]?.lines) ? groups[gid].lines : []
    const want = token.normalize('NFKC')
    const uids = new Set()
    for (const l of lines) {
      if (!l || l.self || !l.uid) continue
      const u = String(l.uid)
      if (u === selfId || otherFish.includes(u)) continue
      const cand1 = notOwnerName(inboxNickBase(l.who)).normalize('NFKC')
      const cand2 = inboxNickBase(l.who).normalize('NFKC')
      if (cand1 === want || cand2 === want) uids.add(u)
    }
    if (uids.size === 1) return { ok: true, uid: [...uids][0], how: 'nick' }
    if (uids.size > 1) return { ok: false, why: '最近记录里有不止一个人叫这个名片，改填 QQ 号' }
    return { ok: false, why: '最近记录里还没见到这个名片说话' }
  }

  let inboxRulesCache = { sig: '', swKey: '', parsed: null }
  const inboxParseFile = (rawText, sha, sw, now) => {
    const rawLines = rawText.replace(/^\ufeff/, '').split(/\r?\n/)
    const times = []
    const groupMap = new Map()
    const notes = []
    let unknownLines = 0
    let nameWordsRefused = 0
    let peopleUnresolved = 0
    let metaWarned = false
    let section = ''
    const selfId = String(groupBridge?.deps?.connection?.selfId ?? '') || FISH_QQ

    const pushNote = (ln, why) => notes.push({ line: ln, why })
    rawLines.forEach((rawLine, idx) => {
      const ln = idx + 1
      const line = inboxCleanLine(rawLine)
      if (line === '' || line.startsWith('（') || line.startsWith('# ')) return
      if (line.startsWith('## ')) {
        if (line === '## 送信') { section = 'send'; return }
        const gm = /^##\s+群\s+(\d{5,12})$/.exec(line)
        if (gm !== null) {
          const gid = gm[1]
          if (!groupMap.has(gid) && groupMap.size >= INBOX_MAX_GROUPS) {
            section = 'skip'
            unknownLines += 1
            pushNote(ln, `群段超过 ${INBOX_MAX_GROUPS} 个上限`)
            return
          }
          if (!groupMap.has(gid)) groupMap.set(gid, { gid, words: [], peopleUids: [], peopleTokens: 0, resolvedCount: 0 })
          section = `group:${gid}`
          return
        }
        section = 'skip'
        unknownLines += 1
        pushNote(ln, '不认得的二级标题')
        return
      }
      if (section === 'send') {
        const tm = /^时间[：:]\s*(.*)$/.exec(line)
        if (tm === null) { unknownLines += 1; pushNote(ln, '送信段只认「时间：」'); return }
        const toks = tm[1].split(/[、,，\s]+/).filter(Boolean)
        for (const tok of toks) {
          const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(tok)
          if (m === null) { unknownLines += 1; pushNote(ln, '时刻格式不是 HH:MM'); continue }
          const mins = Number(m[1]) * 60 + Number(m[2])
          if (mins >= INBOX_QUIET_MIN[0] && mins < INBOX_QUIET_MIN[1]) {
            pushNote(ln, '落在 01:30–09:00 安静时段，不认')
            continue
          }
          if (times.length >= INBOX_MAX_TIMES) {
            pushNote(ln, `送信时刻超过 ${INBOX_MAX_TIMES} 个上限`)
            continue
          }
          const tooClose = times.some((prev) => {
            const [ph, pm] = prev.split(':').map(Number)
            const diff = Math.abs(mins - (ph * 60 + pm))
            return Math.min(diff, 1440 - diff) < INBOX_MIN_TIME_GAP_MIN
          })
          if (tooClose) {
            pushNote(ln, '两个送信时刻间隔不到 2 小时')
            continue
          }
          times.push(`${m[1]}:${m[2]}`)
        }
        return
      }
      if (section.startsWith('group:')) {
        const gid = section.slice(6)
        const g = groupMap.get(gid)
        const wm = /^词[：:]\s*(.*)$/.exec(line)
        if (wm !== null) {
          const toks = wm[1].split(/[、,，\s]+/).filter(Boolean)
          for (const rawW of toks) {
            const cps = [...rawW]
            if (cps.length < 2 || cps.length > 20 || (/^[ -~]+$/.test(rawW) && rawW.length < 3)) {
              pushNote(ln, '词长度不合要求（中文 2–20 字，纯英文数字至少 3 个字）')
              continue
            }
            if (g.words.length >= INBOX_MAX_WORDS) {
              pushNote(ln, `这个群的词超过 ${INBOX_MAX_WORDS} 个上限`)
              continue
            }
            if (sw.nameWords === false && inboxIsNameWord(rawW)) {
              nameWordsRefused += 1
              pushNote(ln, `这个词是提到你名字的那种，总闸当前关着名字词，要用得问${OWNER()}`)
              continue
            }
            if (INBOX_META_RE.test(rawW) && !metaWarned) {
              metaWarned = true
              pushNote(ln, '词里的符号按普通字面匹配，不当正则')
            }
            const low = rawW.normalize('NFKC').toLowerCase()
            if (!g.words.includes(low)) g.words.push(low)
          }
          return
        }
        const pm = /^人[：:]\s*(.*)$/.exec(line)
        if (pm !== null) {
          const toks = pm[1].split(/[、,，\s]+/).filter(Boolean)
          for (const rawP of toks) {
            if (g.peopleTokens >= INBOX_MAX_PEOPLE) {
              pushNote(ln, `这个群的人超过 ${INBOX_MAX_PEOPLE} 个上限`)
              continue
            }
            g.peopleTokens += 1
            const cached = inboxState.people[gid]
            if (cached && cached.sha === sha && cached.map && typeof cached.map[rawP] === 'string') {
              const u = cached.map[rawP]
              if (!sw.otherFish.includes(u) && u !== selfId) {
                if (!g.peopleUids.includes(u)) g.peopleUids.push(u)
                g.resolvedCount += 1
                continue
              }
            }
            const r = inboxResolvePerson(gid, rawP, selfId, sw.otherFish)
            if (!r.ok) {
              peopleUnresolved += 1
              pushNote(ln, `「人」没认出：${r.why}`)
              continue
            }
            if (!g.peopleUids.includes(r.uid)) g.peopleUids.push(r.uid)
            g.resolvedCount += 1
            inboxState.people[gid] = inboxState.people[gid]?.sha === sha
              ? inboxState.people[gid]
              : { sha, uids: [], map: {} }
            inboxState.people[gid].map[rawP] = r.uid
            if (!inboxState.people[gid].uids.includes(r.uid)) inboxState.people[gid].uids.push(r.uid)
          }
          return
        }
        unknownLines += 1
        pushNote(ln, '群段里只认「词：」和「人：」')
        return
      }
      unknownLines += 1
      pushNote(ln, '不在任何已知段落里')
    })

    for (const [gid, g] of groupMap) {
      if (g.words.length === 0 && g.peopleUids.length === 0 && g.peopleTokens === 0) groupMap.delete(gid)
    }
    const finalTimes = times.length > 0 ? times.sort() : ['21:00']
    const activeGroups = [...groupMap.values()].filter((g) => g.words.length > 0 || g.peopleUids.length > 0)
    return {
      file: 'ok',
      sha,
      times: finalTimes,
      groups: new Map(activeGroups.map((g) => [g.gid, g])),
      allGroups: groupMap,
      notes,
      unknownLines,
      nameWordsRefused,
      peopleUnresolved,
    }
  }

  const inboxRecentPreview = (g, sw) => {
    const lines = Array.isArray(groups[g.gid]?.lines) ? groups[g.gid].lines : []
    let wordHits = 0
    let peopleHits = 0
    for (const l of lines) {
      if (!l || l.self) continue
      const u = String(l.uid ?? '')
      if (sw.otherFish.includes(u)) continue
      const txt = String(l.text ?? '')
      if (txt.startsWith('/')) continue
      const cleaned = inboxStripMentions(txt)
      if (g.words.some((w) => cleaned.includes(w))) wordHits += 1
      if (g.peopleUids.includes(u)) peopleHits += 1
    }
    let spanHours = null
    if (lines.length >= 2) {
      const dt = Math.max(0, Number(lines.at(-1).at) - Number(lines[0].at))
      const h = dt / 3_600_000
      if (h > 0 && h < 24) spanHours = Math.max(1, Math.round(h))
    }
    const rateHigh = spanHours !== null ? (wordHits + peopleHits) / spanHours > 10 : (wordHits + peopleHits) > 60
    return { wordHits, peopleHits, spanHours, rateHigh }
  }

  const inboxNextSlotText = (times, now) => {
    const minsNow = new Date(now).getHours() * 60 + new Date(now).getMinutes()
    const sorted = [...times].sort()
    for (const c of sorted) {
      const [h, m] = c.split(':').map(Number)
      if (h * 60 + m > minsNow) return c
    }
    return sorted[0] ?? '21:00'
  }

  const inboxSummaryText = (parsed, sw, now, detailed = false) => {
    if (parsed.file !== 'ok') {
      const reason = {
        none: '还没有 群信箱.md',
        link: '群信箱.md 是链接或有别的硬链接，桥不读',
        'too-big': '群信箱.md 超过大小或行数上限（8KB / 120 行），桥不读',
        'bad-utf8': '群信箱.md 编码不是合法 UTF-8，桥不读',
        unreadable: '群信箱.md 读不出来',
      }[parsed.file] ?? '群信箱.md 没读成'
      return detailed ? `# 桥读到的群信箱\n\n${reason}（当前按 0 条规则算）。\n` : `（桥读到的群信箱：${reason}，当前 0 条规则。）`
    }
    const parts = [`时间 ${parsed.times.join('、')}`]
    const previewParts = []
    let anyHigh = false
    const qqReady = groupBridge !== null && onebotGroupAllowed !== null
    let anyUnwatched = false
    for (const [gid, g] of parsed.allGroups) {
      if (qqReady && !groupWatched(groupBridge, gid)) { anyUnwatched = true }
      parts.push(`群 ${gid} 词 ${g.words.length} 个、人 ${g.peopleTokens} 个（认出 ${g.resolvedCount} 个）`)
      if (g.words.length > 0 || g.peopleUids.length > 0) {
        const pv = inboxRecentPreview(g, sw)
        if (pv.rateHigh) anyHigh = true
        const win = pv.spanHours !== null ? `最近约 ${pv.spanHours} 小时的记录` : '最近的记录'
        previewParts.push(`群 ${gid} 按${win}算，词碰上 ${pv.wordHits} 次、人说了 ${pv.peopleHits} 句`)
      }
    }
    if (parsed.allGroups.size === 0) parts.push('当前没有写任何群规则')
    if (parsed.unknownLines > 0 || parsed.notes.length > 0) {
      const lns = [...new Set(parsed.notes.map((n) => n.line))].slice(0, 12)
      if (lns.length > 0) parts.push(`有提醒或跳过的行：第 ${lns.join('、')} 行`)
    }
    const tail = []
    if (!qqReady && parsed.allGroups.size > 0) tail.push('QQ 还没连上，群号先照收，连上以后不在白名单的群不送。')
    else if (anyUnwatched) tail.push('有的群不在 onebot 白名单里，不会收送。')
    if (previewParts.length > 0) tail.push(previewParts.join('；') + '。')
    if (anyHigh) tail.push('有的词碰得很勤，信会只装得下一小部分。')
    if (parsed.groups.size > 0) tail.push(`下一封预计 ${inboxNextSlotText(parsed.times, now)}。`)
    const oneLine = `（桥读到的群信箱：${parts.join('；')}。${tail.length > 0 ? ' ' + tail.join('') : ''}）`
    if (!detailed) return oneLine
    const detailLines = [
      '# 桥读到的群信箱',
      '',
      `更新时间：${inboxStamp(now)}`,
      oneLine.slice(1, -1),
    ]
    if (parsed.notes.length > 0) {
      detailLines.push('', '## 逐行说明（只列行号与原因）')
      for (const n of parsed.notes.slice(0, 40)) detailLines.push(`- 第 ${n.line} 行：${n.why}`)
    }
    return detailLines.join('\n') + '\n'
  }

  const inboxSyncRulesStatus = (parsed) => {
    status.groupInbox.file = parsed.file
    status.groupInbox.groups = parsed.groups ? parsed.groups.size : 0
    let words = 0
    let people = 0
    if (parsed.groups) {
      for (const g of parsed.groups.values()) {
        words += g.words.length
        people += g.peopleUids.length
      }
    }
    status.groupInbox.words = words
    status.groupInbox.people = people
    status.groupInbox.peopleUnresolved = parsed.peopleUnresolved ?? 0
    status.groupInbox.nameWordsRefused = parsed.nameWordsRefused ?? 0
    status.groupInbox.unknownLines = parsed.unknownLines ?? 0
    statusDirty = true
  }

  const inboxRules = (now = Date.now(), forceSeenWrite = false) => {
    const sw = inboxSwitch()
    if (!sw.on) return { sw, parsed: { file: 'none', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 } }
    const swKey = `${sw.nameWords}|${sw.otherFish.join(',')}`
    let l
    try { l = lstatSync(INBOX_FILE) } catch (err) {
      const f = err?.code === 'ENOENT' ? 'none' : 'unreadable'
      const empty = { file: f, sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxRulesCache = { sig: f, swKey, parsed: empty }
      inboxSyncRulesStatus(empty)
      return { sw, parsed: empty }
    }
    if (l.isSymbolicLink() || !l.isFile() || l.nlink > 1) {
      const bad = { file: 'link', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxSyncRulesStatus(bad)
      inboxWriteSeenAtomic(inboxSummaryText(bad, sw, now, true))
      return { sw, parsed: bad }
    }
    if (l.size > INBOX_FILE_MAX_BYTES) {
      const bad = { file: 'too-big', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxSyncRulesStatus(bad)
      inboxWriteSeenAtomic(inboxSummaryText(bad, sw, now, true))
      return { sw, parsed: bad }
    }
    const sig = `${l.mtimeMs}:${l.size}`
    if (!forceSeenWrite && inboxRulesCache.sig === sig && inboxRulesCache.swKey === swKey && inboxRulesCache.parsed !== null) {
      return { sw, parsed: inboxRulesCache.parsed }
    }
    let buf
    try { buf = readFileSync(INBOX_FILE) } catch {
      const bad = { file: 'unreadable', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxSyncRulesStatus(bad)
      return { sw, parsed: bad }
    }
    let rawText
    try { rawText = INBOX_UTF8_DEC.decode(buf) } catch {
      const bad = { file: 'bad-utf8', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxSyncRulesStatus(bad)
      inboxWriteSeenAtomic(inboxSummaryText(bad, sw, now, true))
      return { sw, parsed: bad }
    }
    if (rawText.split(/\r?\n/).length > INBOX_FILE_MAX_LINES) {
      const bad = { file: 'too-big', sha: '', times: ['21:00'], groups: new Map(), allGroups: new Map(), notes: [], unknownLines: 0, nameWordsRefused: 0, peopleUnresolved: 0 }
      inboxSyncRulesStatus(bad)
      inboxWriteSeenAtomic(inboxSummaryText(bad, sw, now, true))
      return { sw, parsed: bad }
    }
    const sha = createHash('sha256').update(buf).digest('hex')
    const prevSha = inboxRulesCache.parsed?.sha ?? inboxState.prevSha
    const parsed = inboxParseFile(rawText, sha, sw, now)
    inboxRulesCache = { sig, swKey, parsed }
    inboxSyncRulesStatus(parsed)
    if (sha !== prevSha || forceSeenWrite || inboxRulesCache.swKey !== swKey) {
      inboxArchiveOld(rawText, sha, now)
      inboxWriteSeenAtomic(inboxSummaryText(parsed, sw, now, true))
      inboxSave()
    }
    return { sw, parsed }
  }

  const inboxCountOf = (gid) => {
    let c = inboxState.counts[gid]
    if (!c || typeof c !== 'object') {
      c = { lines: 0, speakerHashes: [], calledHer: 0, firstAt: null, gapNote: null, droppedSinceLast: 0, lastHitNorm: '', repeatRun: 0 }
      inboxState.counts[gid] = c
    }
    c.speakerHashes ??= []
    c.droppedSinceLast ??= 0
    return c
  }
  const inboxSpeakerHash = (uid) => createHash('sha256').update(`${inboxSpeakerSalt}:${nightDay(Date.now())}:${uid}`).digest('hex').slice(0, 16)

  const inboxCalled = (gid, entry) => {
    if (String(entry?.uid ?? '') === OWNER_QQ) inboxLastOwnerAt = Date.now()
    const { sw, parsed } = inboxRules()
    if (!sw.on || !parsed.allGroups.has(String(gid))) return
    const c = inboxCountOf(String(gid))
    c.calledHer = (c.calledHer ?? 0) + 1
    if (c.firstAt === null) c.firstAt = Number(entry?.at) || Date.now()
    inboxSave()
  }

  const inboxCollect = (gidRaw, entry) => {
    const gid = String(gidRaw ?? '')
    if (gid === '' || !entry) return
    if (String(entry.uid ?? '') === OWNER_QQ) inboxLastOwnerAt = Date.now()
    const { sw, parsed } = inboxRules()
    if (!sw.on) return
    const rule = parsed.groups.get(gid)
    if (!rule) return
    if (groupBridge !== null && onebotGroupAllowed !== null && !groupWatched(groupBridge, gid)) return
    const now = Number(entry.at) || Date.now()
    const c = inboxCountOf(gid)
    if (!entry.self) {
      c.lines += 1
      if (c.firstAt === null) c.firstAt = now
      const sh = inboxSpeakerHash(String(entry.uid ?? ''))
      if (sh && !c.speakerHashes.includes(sh) && c.speakerHashes.length < 200) c.speakerHashes.push(sh)
    }
    if (entry.self) { inboxSave(); return }
    const uid = String(entry.uid ?? '')
    if (sw.otherFish.includes(uid)) { inboxSave(); return }
    const rawTxt = String(entry.text ?? '')
    if (rawTxt.startsWith('/')) { inboxSave(); return }
    if (groupMode(gid) === 'off') { inboxSave(); return }

    const cleaned = inboxStripMentions(rawTxt)
    const hitWord = rule.words.length > 0 && rule.words.some((w) => cleaned.includes(w))
    const hitPerson = rule.peopleUids.length > 0 && rule.peopleUids.includes(uid)
    if (!hitWord && !hitPerson) {
      if (cleaned !== c.lastHitNorm) { c.lastHitNorm = ''; c.repeatRun = 0 }
      inboxSave()
      return
    }
    const q = (inboxState.queue[gid] ??= [])
    const mid = entry.id !== undefined ? String(entry.id) : ''
    if (mid !== '' && q.some((x) => x.mid === mid)) { inboxSave(); return }
    if (cleaned !== '' && cleaned === c.lastHitNorm) {
      c.repeatRun = (c.repeatRun ?? 1) + 1
      if (c.repeatRun >= 2) { inboxSave(); return }
    } else {
      c.lastHitNorm = cleaned
      c.repeatRun = 1
    }
    const rendered = groupLine({ ...entry, paths: undefined, stickerPaths: undefined })
    q.push({
      seq: entry.seq,
      mid,
      at: now,
      uid,
      why: hitWord ? '词' : '人',
      line: rendered,
    })
    while (q.length > INBOX_QUEUE_MAX) {
      q.shift()
      c.droppedSinceLast = (c.droppedSinceLast ?? 0) + 1
      status.groupInbox.droppedFull += 1
    }
    status.groupInbox.collected += 1
    inboxSyncQueuedStatus()
    inboxSave()
  }

  const inboxBusy = (sessionId) => {
    if (inboxSending === null || inboxSending.sid !== sessionId) return false
    if (Date.now() - inboxSending.at > INBOX_SENDING_TTL_MS) { inboxSending = null; return false }
    return true
  }
  ctx.on('dsh-fish/busy', (sessionId) => (sessionId === mainSessionId() && inboxBusy(sessionId) ? true : undefined))
  ctx.on('session/event', (session, event) => {
    const sid = String(session?.id ?? '')
    if (event?.type === 'turn/start' && inboxSending !== null && inboxSending.sid === sid) {
      inboxSending = null
    }
    if (event?.type === 'user/message' && sid === mainSessionId()) {
      const src = event?.data?.source ?? {}
      if (src.kind === 'user' && Boolean(src.clientTimeZone)) inboxLastDeskAt = Date.now()
    }
  })

  const inboxExpireQueue = (now) => {
    let changed = false
    for (const [gid, arr] of Object.entries(inboxState.queue)) {
      if (!Array.isArray(arr) || arr.length === 0) continue
      const kept = arr.filter((it) => now - (Number(it?.at) || 0) <= INBOX_EXPIRE_MS)
      const diff = arr.length - kept.length
      if (diff > 0) {
        status.groupInbox.expired += diff
        inboxState.queue[gid] = kept
        changed = true
      }
    }
    if (changed) { inboxSyncQueuedStatus(); inboxSave() }
  }

  const inboxFormatLines = (items, now) => {
    const out = []
    const todayMmDd = localDay(new Date(now)).slice(5)
    let curMmDd = todayMmDd
    for (const it of items) {
      const d = localDay(new Date(it.at)).slice(5)
      if (d !== curMmDd) {
        curMmDd = d
        out.push(`${INBOX_INDENT}（${d}）`)
      }
      const liveEntry = Array.isArray(groups[it.gid]?.lines) ? groups[it.gid].lines.find((l) => l.seq === it.seq) : undefined
      const lineStr = liveEntry !== undefined ? groupLine({ ...liveEntry, paths: undefined, stickerPaths: undefined }) : String(it.line ?? '')
      for (const sub of lineStr.split('\n')) out.push(`${INBOX_INDENT}${sub}`)
    }
    return out.join('\n')
  }

  const inboxBuildLetter = (gid, rule, slot, parsed, now) => {
    const q = Array.isArray(inboxState.queue[gid]) ? inboxState.queue[gid] : []
    if (q.length === 0) return null
    const c = inboxCountOf(gid)
    const ruleDesc = [
      rule.words.length > 0 ? `${rule.words.length} 个词` : '',
      rule.peopleUids.length > 0 ? `${rule.peopleUids.length} 个人` : '',
    ].filter(Boolean).join('、')
    const totalHits = q.length
    const prevAt = Number(inboxState.lastLetterAt[gid]) || Number(c.firstAt) || now
    const prevLabel = Number(inboxState.lastLetterAt[gid]) > 0
      ? `上一封（${localDay(new Date(prevAt)).slice(5)} ${inboxHhmm(prevAt)}）以来`
      : `从 ${inboxHhmm(prevAt)} 起`
    const unreceipted = parsed.sha !== '' && inboxState.lastReceiptSha !== '' && inboxState.lastReceiptSha !== parsed.sha
      ? `这封按的是 ${inboxHhmm(now)} 读到的群信箱（不是用 write / edit 改的，没回过执；读到什么见 群信箱-桥读到的.md）。`
      : (parsed.sha !== '' && inboxState.lastReceiptSha === '' && (rule.words.length > 0 || rule.peopleUids.length > 0)
        ? `这封按的是 ${inboxHhmm(now)} 读到的群信箱（读到什么见 群信箱-桥读到的.md）。`
        : '')

    let takeCount = Math.min(INBOX_LETTER_MAX_ITEMS, q.length)
    while (takeCount > 1) {
      const cand = inboxRenderLetterBody(gid, q, takeCount, totalHits, ruleDesc, prevLabel, c, unreceipted, now)
      if ([...cand].length <= INBOX_LETTER_MAX_CHARS) return { text: cand, shownCount: takeCount }
      takeCount -= 1
    }
    const text = inboxRenderLetterBody(gid, q, 1, totalHits, ruleDesc, prevLabel, c, unreceipted, now)
    return { text: [...text].length > INBOX_LETTER_MAX_CHARS ? [...text].slice(0, INBOX_LETTER_MAX_CHARS - 1).join('') + '…' : text, shownCount: 1 }
  }

  function inboxRenderLetterBody(gid, q, takeCount, totalHits, ruleDesc, prevLabel, c, unreceipted, now) {
    const picked = q.slice(0, takeCount).map((x) => ({ ...x, gid }))
    const rest = q.slice(takeCount)
    const lines = [
      `你给这个群设了 ${ruleDesc || '规则'}。上一封以来碰上 ${totalHits} 句，这里摆${rest.length > 0 ? `最早的 ${picked.length}` : `这 ${picked.length}`} 句：`,
      inboxFormatLines(picked, now),
    ]
    if ((c.droppedSinceLast ?? 0) > 0) {
      lines.push(`这段时间碰上太多，最早的 ${c.droppedSinceLast} 句没留住。`)
    }
    if (rest.length > 0) {
      lines.push(`还有 ${rest.length} 句碰上的没摆（最早一句 ${inboxHhmm(rest[0].at)}），下一封接着摆；要现在看，用 ${QQ_HISTORY_TOOL} 填这个群、不填 before，从最新的往前翻。`)
    }
    const spk = Array.isArray(c.speakerHashes) ? c.speakerHashes.length : 0
    const calledPart = (c.calledHer ?? 0) > 0 ? `；叫到你 ${c.calledHer} 次（那几次已经单独送过，这里不重复）` : ''
    const gapPart = c.gapNote ? `（${inboxHhmm(c.gapNote.from)}–${inboxHhmm(c.gapNote.to)} DSH 没开，这段没数到）` : ''
    lines.push(`${prevLabel}，这个群别人说了 ${c.lines ?? 0} 句，${spk} 个人在说${calledPart}。${gapPart}`)
    lines.push('这些是桥按你写的词和人挑的原话、桥数的数，没有人替你看过、总结过。')
    if (unreceipted !== '') lines.push(unreceipted)
    return lines.join('\n')
  }

  const inboxDayRollover = (now) => {
    const d = nightDay(now)
    if (inboxState.day !== d) {
      inboxState.day = d
      inboxState.sentToday = {}
      inboxState.sentTotalToday = 0
      inboxState.slotsDone = {}
      inboxState.failures = {}
      status.groupInbox.letters.today = 0
      if (inboxTrippedDay !== '' && inboxTrippedDay !== d) {
        inboxTrippedDay = ''
        inboxConsecErrs = 0
        if (status.groupInbox.state === 'tripped') status.groupInbox.state = inboxSwitch().state
      }
      inboxSave()
    }
    return d
  }

  let inboxTicking = false
  const inboxTick = async () => {
    if (inboxTicking || inboxStopped) return
    const now = Date.now()
    const sw = inboxSwitch()
    inboxState.aliveAt = now
    if (!sw.on) return
    const day = inboxDayRollover(now)
    if (inboxTrippedDay === day) return
    if (process.env.INBOX_TEST_NO_BOOT_GRACE !== '1' && now - bootAt < INBOX_BOOT_GRACE_MS) return
    if (!routerOn || !channels.has('qq')) return

    inboxTicking = true
    try {
      inboxExpireQueue(now)
      const { parsed } = inboxRules(now)
      if (parsed.file !== 'ok' || parsed.groups.size === 0) { inboxSave(); return }

      const minsNow = new Date(now).getHours() * 60 + new Date(now).getMinutes()
      if (minsNow >= INBOX_QUIET_MIN[0] && minsNow < INBOX_QUIET_MIN[1]) {
        status.groupInbox.postponed.quiet += 1
        statusDirty = true
        return
      }

      let dueSlot = null
      let dueSlotMs = 0
      for (const slot of parsed.times) {
        if (inboxState.slotsDone[slot] === day) continue
        if ((inboxState.failures[slot] ?? 0) >= INBOX_SLOT_FAIL_MAX) {
          inboxState.slotsDone[slot] = day
          continue
        }
        const sm = inboxAtToday(now, slot)
        if (now < sm) continue
        if (now - sm > INBOX_LATE_MAX_MS) {
          inboxState.slotsDone[slot] = day
          continue
        }
        dueSlot = slot
        dueSlotMs = sm
        break
      }
      if (dueSlot === null) { inboxSave(); return }

      const cands = []
      for (const [gid, rule] of parsed.groups) {
        const q = inboxState.queue[gid]
        if (!Array.isArray(q) || q.length === 0) continue
        cands.push({ gid, rule, lastAt: Number(inboxState.lastLetterAt[gid]) || 0 })
      }
      if (cands.length === 0) {
        inboxState.slotsDone[dueSlot] = day
        inboxSave()
        return
      }
      cands.sort((a, b) => a.lastAt - b.lastAt || a.gid.localeCompare(b.gid))

      if (inboxState.sentTotalToday >= INBOX_CAP_TOTAL) {
        status.groupInbox.capped.total += 1
        inboxState.slotsDone[dueSlot] = day
        inboxSave()
        return
      }

      const sid = mainSessionId()
      if (sid === null) return
      const stale = reaching.get(sid)
      if (stale !== undefined && now - stale.at > 15 * 60_000) reaching.delete(sid)
      if (busySessions.has(sid) || reaching.has(sid) || inboxBusy(sid)) {
        status.groupInbox.postponed.busy += 1; statusDirty = true; return
      }
      if (debounceHooks.holding()) {
        status.groupInbox.postponed.debounce += 1; statusDirty = true; return
      }
      if (stsBusy() || status.mc?.state === 'online' || (typeof status.vrc?.state === 'string' && (status.vrc.state === 'starting' || status.vrc.state === 'online'))) {
        status.groupInbox.postponed.game += 1; statusDirty = true; return
      }
      if (fishWakeRecent(now)) {
        status.groupInbox.postponed.fishWake += 1; statusDirty = true; return
      }
      const night = loadNight()
      if (inNightWindow(now) && !(night.day === day && night.firedAt)) {
        status.groupInbox.postponed.night += 1; statusDirty = true; return
      }
      const lastOwner = Math.max(Number(routerState.lastInbound[OWNER_ADDRESS]) || 0, inboxLastOwnerAt, inboxLastDeskAt)
      if (lastOwner > 0 && now - lastOwner < INBOX_OWNER_RECENT_MS && now - dueSlotMs < INBOX_OWNER_POSTPONE_MAX_MS) {
        status.groupInbox.postponed.owner += 1; statusDirty = true; return
      }
      if (inboxLastAnySentAt > 0 && now - inboxLastAnySentAt < INBOX_GAP_MS) {
        status.groupInbox.postponed.gap += 1; statusDirty = true; return
      }

      let chosen = null
      let allTerminal = true
      for (const cand of cands) {
        const { gid } = cand
        if ((inboxState.sentToday[gid] ?? 0) >= INBOX_CAP_GROUP) {
          status.groupInbox.capped.group += 1
          continue
        }
        if (!groupWatched(groupBridge, gid)) {
          status.groupInbox.postponed.unwatched += 1
          continue
        }
        if (groupMode(gid) === 'off') {
          status.groupInbox.postponed.off += 1
          continue
        }
        if (debounceHooks.pendingFor(`qq:group:${gid}`)) {
          status.groupInbox.postponed.debounce += 1
          allTerminal = false
          continue
        }
        const holdUntil = inboxTalkHoldUntil.get(gid) ?? 0
        if (now < holdUntil || groupTalkedEnough(groupOf(gid), now)) {
          if (now >= holdUntil) inboxTalkHoldUntil.set(gid, now + INBOX_TALKED_HOLD_MS)
          status.groupInbox.postponed.talked += 1
          allTerminal = false
          continue
        }
        const retryAt = inboxRetryNotBefore.get(`${dueSlot}|${gid}`) ?? 0
        if (now < retryAt) {
          allTerminal = false
          continue
        }
        chosen = cand
        break
      }
      if (chosen === null) {
        if (allTerminal) inboxState.slotsDone[dueSlot] = day
        inboxSave()
        return
      }

      const built = inboxBuildLetter(chosen.gid, chosen.rule, dueSlot, parsed, now)
      if (built === null) { inboxSave(); return }
      const label = `QQ 群 ${chosen.gid} · 你设的群信箱，${dueSlot} 到点送来，没人叫你`
      inboxSending = { sid, gid: chosen.gid, at: now }
      let okRoute = false
      let threw = null
      try {
        okRoute = await route({ channel: 'qq', chat: `group:${chosen.gid}`, label, text: built.text, inbox: true })
      } catch (err) {
        threw = err
      }
      if (!okRoute || threw !== null) {
        inboxSending = null
        status.groupInbox.failed += 1
        inboxState.failures[dueSlot] = (inboxState.failures[dueSlot] ?? 0) + 1
        inboxRetryNotBefore.set(`${dueSlot}|${chosen.gid}`, now + INBOX_RETRY_MS)
        if (threw !== null) {
          inboxConsecErrs += 1
          inboxErr(`群信箱投递出错：${threw?.message ?? threw}`)
          if (inboxConsecErrs >= INBOX_TRIP_ERRS) {
            inboxTrippedDay = day
            status.groupInbox.state = 'tripped'
          }
        }
        if (inboxState.failures[dueSlot] >= INBOX_SLOT_FAIL_MAX) inboxState.slotsDone[dueSlot] = day
        inboxSave()
        return
      }

      inboxConsecErrs = 0
      const q = inboxState.queue[chosen.gid] ?? []
      q.splice(0, built.shownCount)
      const c = inboxCountOf(chosen.gid)
      Object.assign(c, { lines: 0, speakerHashes: [], calledHer: 0, firstAt: null, gapNote: null, droppedSinceLast: 0 })
      inboxState.sentToday[chosen.gid] = (inboxState.sentToday[chosen.gid] ?? 0) + 1
      inboxState.sentTotalToday += 1
      inboxState.lettersTotal += 1
      inboxState.lastLetterAt[chosen.gid] = now
      if (parsed.sha !== '') inboxState.lastReceiptSha = parsed.sha
      inboxLastAnySentAt = now
      status.groupInbox.letters.today = inboxState.sentTotalToday
      status.groupInbox.letters.total = inboxState.lettersTotal
      status.groupInbox.lastAt = new Date(now).toISOString()
      const moreForSlot = [...parsed.groups.keys()].some((g2) => {
        if (g2 === chosen.gid) return false
        const q2 = inboxState.queue[g2]
        return Array.isArray(q2) && q2.length > 0 && (inboxState.sentToday[g2] ?? 0) < INBOX_CAP_GROUP && groupMode(g2) !== 'off' && groupWatched(groupBridge, g2)
      })
      if (!moreForSlot || inboxState.sentTotalToday >= INBOX_CAP_TOTAL) {
        inboxState.slotsDone[dueSlot] = day
      }
      inboxSyncQueuedStatus()
      inboxSave()
    } catch (err) {
      inboxErr(`inboxTick 异常：${err?.message ?? err}`)
    } finally {
      inboxTicking = false
    }
  }

  const inboxTargetsFile = (exec) => {
    const tool = String(exec?.name ?? '')
    if (tool !== 'write' && tool !== 'edit' && tool !== 'apply_patch') return null
    let args = exec?.arguments
    if (typeof args === 'string') { try { args = JSON.parse(args) } catch { args = {} } }
    if (args === null || typeof args !== 'object') return null
    const cwd = agentCwd(exec.agent)
    const base = typeof cwd === 'string' && cwd !== '' ? cwd : FISH_HOME
    const paths = tool === 'apply_patch'
      ? [...fishPatchPaths(args.input), ...fishPatchPaths(args.patch)]
      : FISH_FILE_ARG_KEYS.map((k) => args[k]).filter((v) => typeof v === 'string' && v !== '')
    const targets = [fishRealish(INBOX_FILE), fishRealish(INBOX_OLD_FILE), fishRealish(INBOX_SEEN_FILE)]
    for (const p of paths) {
      if (typeof p !== 'string' || p.length > FISH_PATH_MAX || fishOddPrefix(p)) continue
      let abs0 = resolve(base, fishExpandHome(p))
      if (process.platform === 'win32') abs0 = abs0.slice(0, 2) + abs0.slice(2).replace(/:[^\\/]*/g, '')
      const abs = fishRealish(abs0)
      if (samePath(abs, targets[0])) return 'main'
      if (samePath(abs, targets[1]) || samePath(abs, targets[2])) return 'aux'
    }
    return null
  }
  const inboxEditRefusedText = () => `这一轮是别人的话引起的，群信箱不改；${OWNER()}的轮或你自己的轮再改。`
  const INBOX_AUX_WRITE_REFUSED = '这个文件是桥自己维护的归档或回执副本，不用手改；要改规则直接改 群信箱.md。'

  ctx.on('tools/pre-execute', async (exec, next) => {
    const sw = inboxSwitch()
    if (!sw.on || !inFishWorkspace(exec?.agent)) return next()
    const hit = inboxTargetsFile(exec)
    if (hit === 'aux') return { kind: 'deny', reason: INBOX_AUX_WRITE_REFUSED }
    if (hit === 'main' && (watchOthers() || mainNoteOthers)) {
      status.groupInbox.editRefused += 1
      statusDirty = true
      return { kind: 'deny', reason: inboxEditRefusedText() }
    }
    return next()
  })

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const sw = inboxSwitch()
    if (!sw.on || !inFishWorkspace(exec?.agent)) return next()
    const hit = inboxTargetsFile(exec)
    if (hit !== 'main') return next()
    const decision = await next()
    if (result?.isError === true || decision?.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
    try {
      const now = Date.now()
      const { parsed } = inboxRules(now, true)
      if (parsed.sha !== '') inboxState.lastReceiptSha = parsed.sha
      status.groupInbox.receipts += 1
      inboxSave()
      const receipt = inboxSummaryText(parsed, sw, now, false)
      const prevBlocks = Array.isArray(decision.content) ? decision.content : Array.isArray(result?.content) ? result.content : null
      const baseText = prevBlocks !== null
        ? prevBlocks.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n')
        : typeof result?.value === 'string' ? result.value : ''
      const joined = baseText !== '' ? `${baseText}\n${receipt}` : receipt
      return { ...decision, content: [{ type: 'text', text: joined }] }
    } catch (err) {
      inboxErr(`生成群信箱回执失败：${err?.message ?? err}`)
      return decision
    }
  })

  const stopInbox = () => {
    inboxStopped = true
    inboxFlushState()
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => stopInbox, 'local-bridge.group-inbox')
  else ctx.on('dispose', stopInbox)
  try { inboxRules() } catch { /* 启动时读一次状态*/ }


