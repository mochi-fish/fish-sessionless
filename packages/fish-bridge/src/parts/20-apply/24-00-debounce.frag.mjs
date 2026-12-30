  // ---- 55. 传入消息防抖----
  // 同一个聊天里接连来的先攒着，静下来 ms（缺省 10 秒）或从第一条起满 maxMs（缺省 60 秒）再作为一轮给她。
  // local-bridge.debounce.json 每来一条现读；{"ms":0} 是关（和原来逐字节一样）。攒着的整份写进 local-bridge.debounce-pending.json，下次起来补送。
  const DEBOUNCE_FILE = stateFile('local-bridge.debounce.json')
  const DEBOUNCE_PENDING_FILE = stateFile('local-bridge.debounce-pending.json')
  const DEBOUNCE_MS = 10_000
  const DEBOUNCE_MAX_MS = 60_000
  const DEBOUNCE_MS_LIMIT = 600_000
  const DEBOUNCE_MAX_MS_LIMIT = 3_600_000
  const DEBOUNCE_ITEMS_MAX = 100
  const DEBOUNCE_CHARS_MAX = 60_000
  const DEBOUNCE_CALLERS_MAX = 8
  const DEBOUNCE_RETRY_MAX_MS = 600_000 // 重启前留下的送不进去：等的工夫一次比一次长（3 个 ms 起翻倍），最长 10 分钟
  const DEBOUNCE_RESTORE_MAX_MS = 120_000 // 重启后补送至少等 max(ms, maxMs)（缺省 60 秒，等代理接好），最多等这么久
  const DB_DONE_KEEP_MS = 30 * 60_000 // 送成了的指纹留多久（同一个进程里桥被重新载入时用）
  const DB_DONE_MAX = 500
  status.debounce = {
    ms: DEBOUNCE_MS, maxMs: DEBOUNCE_MAX_MS, config: 'default',
    held: 0, merged: 0, batches: 0, carried: 0, flushedByQuiet: 0, flushedByCap: 0, flushedByOrder: 0, flushedOnStop: 0,
    recovered: 0, restored: 0, restoreDropped: 0, maxBatch: 0, pending: 0, fellBack: 0, retried: 0, persistFailed: 0, ledgerRows: 0,
    forgotAfterStop: 0, skippedDone: 0, lastError: '',
  }
  const dbErr = (what, err) => { status.debounce.lastError = `${new Date().toISOString()} ${what}：${String(err?.message ?? err).slice(0, 160)}`; statusDirty = true }
  /** 开关现读：没有文件 = 缺省（开着）；读不出、坏了、数不对 = 缺省；ms 0 = 关*/
  const debounceConfig = () => {
    let raw
    try {
      raw = readFileSync(DEBOUNCE_FILE, 'utf8')
    } catch (err) {
      return { ms: DEBOUNCE_MS, maxMs: DEBOUNCE_MAX_MS, from: err?.code === 'ENOENT' ? 'default' : 'unreadable' }
    }
    try {
      const j = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
      if (j === null || typeof j !== 'object' || Array.isArray(j)) throw new Error('不是对象')
      const num = (v, dflt, max) => {
        if (v === undefined) return dflt
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new Error('数不对')
        return Math.floor(v)
      }
      return { ms: num(j.ms, DEBOUNCE_MS, DEBOUNCE_MS_LIMIT), maxMs: num(j.maxMs, DEBOUNCE_MAX_MS, DEBOUNCE_MAX_MS_LIMIT), from: 'file' }
    } catch {
      return { ms: DEBOUNCE_MS, maxMs: DEBOUNCE_MAX_MS, from: 'bad' }
    }
  }
  const dbOpen = new Map() // 聊天（qq:private:X / qq:group:Y / telegram:owner / telegram:群[:话题]）→ 攒着的这一批 { id, key, channel, chat, capFrom, lastAt, notBefore, items, timer }
  const dbSending = new Map() // 批的编号 → { key, batch }：正在送的（送成了才从待送文件里划掉）
  const dbTail = new Map() // 聊天 → 这个聊天最后一批送完的 Promise（同一个聊天一批一批按先后送）
  let dbStopped = false
  let dbSeq = 0
  const dbTag = `${process.pid.toString(36)}${Date.now().toString(36)}`
  const dbKeyOf = (channel, chatId) => `${channel}:${chatId}`
  const dbChatOk = (channel, chatId) => (channel === 'qq' ? /^(?:private|group):\d+$/ : /^(?:owner|-[1-9]\d*(?::[1-9]\d*)?)$/).test(chatId)
  const dbClock = (t) => { const d = new Date(t); return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':') }
  const dbChars = (b) => b.items.reduce((n, it) => n + it.text.length, 0)
  const dbBusyKey = (key) => dbOpen.has(key) || [...dbSending.values()].some((s) => s.key === key)
  /**
   * 送成了的那几条的指纹（聊天、收到的时刻、来路、正文的 sha256），放在进程级的表里：桥在同一个进程里被重新载入时，
   * 旧的那一份停了以后才送成的那一批，新的那一份从待送文件里读回来了，补送前对一下指纹就不再送一遍。只在内存里，不落盘
*/
  const dbDone = (() => {
    const k = Symbol.for('local-bridge/debounce-done')
    if (!(globalThis[k] instanceof Map)) globalThis[k] = new Map()
    return globalThis[k]
  })()
  const dbFp = (it) => createHash('sha256').update(`${it.chatId}\n${it.at}\n${it.via}\n${it.text}`).digest('hex')
  const dbMarkDone = (items) => {
    const now = Date.now()
    for (const it of items) dbDone.set(dbFp(it), now)
    for (const [k, t] of dbDone) {
      if (dbDone.size <= DB_DONE_MAX && now - t < DB_DONE_KEEP_MS) break
      dbDone.delete(k)
    }
  }
  const DB_ITEM_KEYS = ['at', 'via', 'chatId', 'text', 'role', 'nickname', 'look', 'qOthers', 'quotes', 'gid', 'seq', 'mid', 'who', 'mention', 'ledger', 'restored', 'batches', 'tg']
  const dbItemOut = (it) => Object.fromEntries(DB_ITEM_KEYS.map((k) => [k, it[k] ?? null]))
  /** 攒着的、正在送的整份写进待送文件（先写临时文件再改名）；都没有了就删掉。停了以后不再碰它（停的那一刻写过最后一次）*/
  const dbSave = (force = false) => {
    if (dbStopped && !force) return
    // 第 72 条补上来的不进这个文件：没送到的话下次再从 QQ 的记录里翻，还算主人说的；写进来就只能按别人的话补送了
    const list = [...[...dbSending.values()].map((s) => s.batch), ...dbOpen.values()]
      .map((b) => ({ ...b, items: b.items.filter((it) => typeof it.missed !== 'string') })).filter((b) => b.items.length > 0)
      .sort((a, b) => a.items[0].at - b.items[0].at)
    try {
      if (list.length === 0) rmSync(DEBOUNCE_PENDING_FILE, { force: true })
      else {
        const tmp = `${DEBOUNCE_PENDING_FILE}.tmp`
        writeFileSync(tmp, JSON.stringify({ v: 1, batches: list.map((b) => ({ id: b.id, key: b.key, channel: b.channel, chat: b.chat, items: b.items.map(dbItemOut) })) }))
        renameSync(tmp, DEBOUNCE_PENDING_FILE)
      }
    } catch (err) {
      status.debounce.persistFailed += 1
      dbErr('待送文件没写成', err)
    }
    status.debounce.pending = list.reduce((n, b) => n + b.items.length, 0)
    statusDirty = true
  }
  /** 证据账：每条攒下时记一行 utterance（ref.layer inbound，不进对账；整批送的那一行 route utterance 的 derivedFrom 指回它）*/
  const dbLedgerIn = (it, channel) => {
    try {
      if (!ledgerLive()) return
      const x = { chat: it.chatId, at: it.at, via: it.via, text: it.text, letter: it.role !== 'admin' ? 'm' : it.qOthers ? 'x' : 'a' }
      ledgerDo((learnedAt) => {
        if (!ledgerOn()) return
        const key = ledgerCacheKey
        const cls = ledgerCore.classifyRoute(key, { channel, chat: x.chat, requestId: `sys-im-${channel}-${x.at}-0-${x.letter}`, ownerPseudo: ledgerOwner, teachLines: 0 })
        if (cls === null) { ledgerOops(); return }
        const r = ledgerAppend('utterance', {
          ref: { layer: 'inbound', channel: ledgerChan(channel), chat: cls.chat, rpcId: null },
          data: { via: x.via, gate: cls.gate, held: true, preCore: learnedAt !== null },
          author: cls.author, relayer: cls.relayer, readers: cls.readers, readersBy: cls.readersBy, occurredAt: ledgerIso(x.at),
          ...(learnedAt !== null ? { learnedAt } : {}),
          status: 'held', hash: ledgerCore.utteranceHash(key, [{ type: 'text', text: x.text }]), size: { chars: x.text.length },
        })
        if (r !== null) { it.ledger = r.id; status.debounce.ledgerRows += 1; statusDirty = true }
      })
    } catch {
      ledgerOops()
    }
  }
  /** onebot 交来的一条 → 攒着的一条（和原来交给 route 的一样：onebot 拼好的正文、发话人的档、昵称、看一眼、引用的原串；群里那条在群记录里的编号）*/
  const dbItemOf = (inst, a, chatId) => {
    const at = Date.now()
    const steer = a.via === 'steer'
    const text = steer ? String(a.text ?? '') : String(inst.prefixTurn(chatId, a.text))
    // 语音转写这些拿不到发话人：只有主人的私聊算主人的（和 steerMessage 原来一样）
    const role = steer ? (chatId === REACH_CHAT ? 'admin' : 'member') : a.role === 'admin' ? 'admin' : 'member'
    const look = !steer && chatId === REACH_CHAT && a.role === 'admin' && lookAskText(qqOwnText(a.text)) === true
    let gid = null
    let seq = null
    let mid = null
    let who = null
    const gs = groupScope.getStore()
    if (gs !== undefined && chatId === `group:${gs.gid}`) {
      gs.called = true // 叫到她了：processInbound 不再交给第 11 条（和 withGroupContext 一样）
      gid = String(gs.gid)
      seq = Number.isSafeInteger(gs.seq) ? gs.seq : null
      const line = seq === null ? undefined : groupOf(gid).lines.find((l) => l.seq === seq)
      if (typeof line?.id === 'string') mid = line.id
      if (line !== undefined) who = groupLineWho(line)
    }
    const qs = steer ? undefined : quoteScope.getStore()
    return {
      at, via: steer ? 'steer' : 'dispatch', chatId, text, role, nickname: !steer && typeof a.nickname === 'string' ? a.nickname : null, look,
      qOthers: qs?.others === true, quotes: Array.isArray(qs?.quotes) ? qs.quotes.filter((q) => typeof q === 'string') : null,
      // onebot 的抬头是头一个带 <user_message 的那一行（/goal 的「【当前目标】」会排在它前面）；抬头里的昵称删掉了 <，冒充不出这一串，正文在它后面
      gid, seq, mid, who, mention: chatId.startsWith('group:') && (text.includes('<user_message ') ? (text.split('\n').find((x) => x.includes('<user_message ')) ?? '').includes('][@我] <user_message ') : qqPlainMessages(text)[0]?.mention === true),
      ledger: null, restored: false, fallback: typeof a.fallback === 'function' ? a.fallback : null,
    }
  }
  /** 定时器：最后一条之后静 ms，或从第一条起满 maxMs，取早的；满了条数、字数马上送；重启前留下的至少等到 notBefore*/
  const dbArm = (b, cfg) => {
    if (b.timer !== null) clearTimeout(b.timer)
    const now = Date.now()
    let at
    let why
    if (b.items.length >= DEBOUNCE_ITEMS_MAX || dbChars(b) >= DEBOUNCE_CHARS_MAX) {
      at = now
      why = 'cap'
    } else {
      const quietAt = b.lastAt + cfg.ms
      const capAt = b.capFrom + cfg.maxMs
      at = Math.min(quietAt, capAt)
      why = capAt < quietAt ? 'cap' : 'quiet'
    }
    if (b.items.some((it) => it.restored)) why = 'recovered'
    at = Math.max(at, b.notBefore)
    b.timer = setTimeout(() => {
      b.timer = null
      void dbFlush(b.key, why)
    }, Math.max(0, at - now))
  }
  /** 攒下一条：攒下了返回 true（调用方到此为止）；关着、停了、出错返回 false（调用方照原来往下走）*/
  const dbHold = (inst, a) => {
    const chatId = String(a?.chatId ?? '')
    if (missedHook.collect(() => dbItemOf(inst, a, chatId))) return true // 第 72 条
    if (dbStopped || !routerOn) return false
    if (!dbChatOk('qq', chatId)) return false
    const cfg = debounceConfig()
    Object.assign(status.debounce, { ms: cfg.ms, maxMs: cfg.maxMs, config: cfg.from })
    const key = dbKeyOf('qq', chatId)
    // 关着：原样往下走。刚关上、这个聊天还有攒着的：这一条也并进去马上送，免得插到前面
    if (!(cfg.ms > 0) && !dbOpen.has(key)) { statusDirty = true; return false }
    let it
    try {
      it = dbItemOf(inst, a, chatId)
    } catch (err) {
      dbErr('没攒下，照原来送', err)
      return false
    }
    return dbPut('qq', chatId, cfg, it)
  }
  const dbImagesOf = (b) => b.items.flatMap((it) => it.tg?.images?.parts ?? [])
  const dbImageBytes = (parts) => parts.reduce((n, p) => n + p.encodedBytes, 0)
  /**
   * Telegram 交来的一条。画面先存成宿主附件，待送文件里只留附件的引用。没有原路可退：送不进去就留着重试。
   * 没攒（关着、停了）返回 false，调用方照原来送
  */
  const dbHoldTelegram = async ({ text, picture, group, context, messageKey }) => {
    const chatId = String(group?.chat ?? 'owner')
    const key = dbKeyOf('telegram', chatId)
    if (dbStopped || !routerOn || !dbChatOk('telegram', chatId)) return false
    if (!(debounceConfig().ms > 0) && !dbOpen.has(key)) return false
    let it
    try {
      const given = [picture, context.picture].filter(Boolean)
      const parts = given.length > 0 ? await telegramImages(given) : []
      it = {
        at: Date.now(), via: 'dispatch', chatId, text: String(text ?? ''), role: group ? 'member' : 'admin', nickname: null, look: false,
        qOthers: context.foreign === true, quotes: null, gid: null, seq: null, mid: null, who: group?.speakerName || null, mention: false,
        ledger: null, restored: false, fallback: null,
        tg: {
          id: context.id ?? null, quote: context.quote ?? '', original: context.original ?? '', pairedSender: context.pairedSender === true,
          key: context.id && typeof messageKey === 'function' ? messageKey(chatId, context.id) : null,
          speakerId: group?.speakerId ?? null, speakerName: group?.speakerName ?? null,
          images: given.length > 0 ? { parts, wanted: given.length, quoted: !!context.picture } : null,
        },
      }
      // 加上这一条就超过宿主一条消息能带的图：前面的先送，这一条另起一批
      const open = dbOpen.get(key)
      if (open !== undefined && parts.length > 0) {
        const limits = ctx.get('attachments').imageLimits
        const all = [...dbImagesOf(open), ...parts]
        if (all.length > limits.maxImagesPerMessage || dbImageBytes(all) > limits.maxMessageImageBytes) void dbFlush(key, 'cap')
      }
    } catch (err) {
      dbErr('没攒下，照原来送', err)
      return false
    }
    // 存图的工夫里可能停了、关了
    const cfg = debounceConfig()
    if (dbStopped || (!(cfg.ms > 0) && !dbOpen.has(key))) return false
    Object.assign(status.debounce, { ms: cfg.ms, maxMs: cfg.maxMs, config: cfg.from })
    return dbPut('telegram', chatId, cfg, it)
  }
  /** 放进这个聊天的那一批，存盘，排定时器。一次给几条的是第 72 条补上来的，标的是发的时间：排在正攒着的前面，等多久从现在算*/
  const dbPut = (channel, chatId, cfg, ...its) => {
    const key = dbKeyOf(channel, chatId)
    const missed = typeof its[0].missed === 'string'
    const came = missed ? Date.now() : its[0].at
    // 重启前留下的那一批还在等补送：先送它（排在前面），这一条另起一批，免得新来的话跟着它按别人的话算
    if (dbOpen.get(key)?.restoredOnly === true) void dbFlush(key, 'recovered')
    let b = dbOpen.get(key)
    if (b === undefined) {
      b = { id: `${dbTag}-${++dbSeq}`, key, channel, chat: chatId, capFrom: came, lastAt: came, notBefore: 0, items: [], timer: null, retries: 0, restoredOnly: false }
      dbOpen.set(key, b)
    }
    // 上一次没送成、还在等重试（Telegram 没有原路可退，会走到这里）：有新话来就按新话的窗口再送
    if (b.retries > 0 && b.notBefore > came) Object.assign(b, { notBefore: 0, capFrom: came })
    const first = missed ? b.items.findIndex((it) => !it.restored) : -1 // 重启前留下的还是最前
    b.items.splice(first < 0 ? b.items.length : first, 0, ...its)
    b.lastAt = came
    status.debounce.held += its.length
    // 下面出什么错这一条都已经在批里了（定时器没排上的话下一条、route 外面那层、停的时候都会带上它），照样答「攒下了」
    try {
      for (const it of its) dbLedgerIn(it, channel)
      dbSave()
      if (!(cfg.ms > 0)) void dbFlush(key, 'order')
      // 满了 100 条或 6 万字：当场从「攒着的」里拿走去送（不等定时器，免得紧跟着来的那一条又挤进这一批、超过上限）
      else if (b.notBefore <= Date.now() && (b.items.length >= DEBOUNCE_ITEMS_MAX || dbChars(b) >= DEBOUNCE_CHARS_MAX)) void dbFlush(key, 'cap')
      else dbArm(b, cfg)
      writeStatus()
    } catch (err) {
      dbErr('攒下以后出错', err)
    }
    return true
  }
  /** 重启前留下的那几条，这一条在群记录里还对得上才用它的编号（对不上就不附群里前面那几句）*/
  const dbSeqOf = (g, it) => {
    if (it.gid === null || !Number.isSafeInteger(it.seq)) return null
    if (!it.restored) return it.seq
    const line = g.lines.find((l) => l.seq === it.seq)
    if (line === undefined || (it.mid !== null && line.id !== it.mid)) return null
    it.who = groupLineWho(line)
    return it.seq
  }
  const dbRestoredHead = (items) => {
    const n = items.length
    const restored = items.filter((it) => it.restored).length
    if (restored === 0) return []
    return [restored === n ? `（这 ${n} 条是重启之前收到的，那时没来得及给你，现在补上；每条标的是收到的时间。）` : `（前 ${restored} 条是重启之前收到的，那时没来得及给你，现在一起补上；每条标的是收到的时间。）`]
  }
  /** 第 72 条补上来的是哪几条；missed 里另写着没带上的*/
  const dbMissedHead = (items) => {
    const at = items.flatMap((it, i) => (typeof it.missed === 'string' ? [i + 1] : []))
    if (at.length === 0) return []
    return [`（${at.length === items.length ? `这 ${at.length} 条` : `第 ${at.join('、')} 条`}是 DSH 没开着的时候发来的，刚从 QQ 的聊天记录里补上；标的是发的时间。${items.map((it) => it.missed ?? '').join('')}）`]
  }
  /** 不止一条（或者有重启前留下的、补上来的）时给她看的正文：信封后面第一行说几条、谁叫的她，再按先后排*/
  const dbMergedText = (b, items, segs) => {
    const n = items.length
    const group = b.chat.startsWith('group:')
    const head = [...dbRestoredHead(items), ...dbMissedHead(items)]
    if (group) {
      const callers = items.slice(0, DEBOUNCE_CALLERS_MAX).map((it) => `${dbClock(it.at)} ${it.who ?? '群里有人'}${it.mention ? '（@ 你）' : ''}`)
      const more = n > DEBOUNCE_CALLERS_MAX ? `……一共 ${n} 条` : ''
      head.push(`${n > 1 ? `群里接连有 ${n} 条叫到你` : '群里有人叫到你'}：${callers.join('、')}${more}。下面按先后排，标了「叫你的第几条」；每条后面「这一条之前大家在聊的」是叫这一条之前群里在聊的。`)
    } else {
      head.push(n > 1 ? `这个私聊里接连来了 ${n} 条，攒成这一轮一起给你，按先后排：` : '这个私聊里来的这一条：')
    }
    const body = []
    items.forEach((it, i) => {
      body.push(`${group ? '叫你的' : ''}第 ${i + 1} 条（${typeof it.missed === 'string' ? handedWhen(it.at) : dbClock(it.at)}）：`)
      body.push(it.text)
      if (segs[i].some((l) => !l.self)) body.push(`这一条之前大家在聊的：\n${groupBlock(segs[i])}`)
    })
    return [...head, ...body].join('\n')
  }
  /** Telegram 的一批 → 交给 routeNow 的那些参数。只有一条时和不攒时逐字一样；不止一条时每条带自己的编号、引用和图号*/
  const dbBuildTelegram = async (b) => {
    const items = b.items
    const n = items.length
    const group = b.chat !== 'owner'
    for (const it of items) it.own = it.restored || it.role !== 'admin' ? 'm' : it.qOthers ? 'x' : 'a'
    // 攒的时候换成了看不了图的模型，或者带着图连着三次没送成（附件可能没了）：只送字
    let canSee = false
    if (dbImagesOf(b).length > 0 && (b.retries ?? 0) < 3) {
      try { canSee = await telegramStore() !== null } catch { /* 查不到就只送字*/ }
    }
    const partsOf = (it) => (canSee ? it.tg.images?.parts ?? [] : [])
    const single = n === 1 && !items[0].restored
    const speakers = new Set(items.map((it) => it.tg.speakerId))
    const speaker = speakers.size === 1 ? { speakerId: items[0].tg.speakerId ?? undefined, speakerName: items[0].tg.speakerName ?? undefined } : {}
    const base = {
      items, done: () => {}, look: false, quotes: undefined,
      role: items.every((it) => it.own !== 'm') ? 'admin' : 'member',
      him: items.some((it) => !it.restored && it.role === 'admin'),
      others: items.some((it) => it.qOthers),
      group: group ? { chat: b.chat, ...speaker } : undefined,
    }
    if (single) {
      const { tg, text } = items[0]
      return {
        ...base, label: telegramLabel(group, tg.id), text,
        telegram: { id: tg.id, quote: tg.quote, pairedSender: tg.pairedSender },
        images: tg.images ? { ...tg.images, parts: partsOf(items[0]) } : undefined,
      }
    }
    const head = dbRestoredHead(items)
    if (group) {
      const callers = items.slice(0, DEBOUNCE_CALLERS_MAX).map((it) => `${dbClock(it.at)} ${it.who ?? '群里有人'}`)
      head.push(`${n > 1 ? `群里接连有 ${n} 条叫到你` : '群里有人叫到你'}：${callers.join('、')}${n > DEBOUNCE_CALLERS_MAX ? `……一共 ${n} 条` : ''}。下面按先后排：`)
    } else head.push(n > 1 ? `这个私聊里接连来了 ${n} 条，攒成这一轮一起给你，按先后排：` : '这个私聊里来的这一条：')
    const body = []
    const parts = []
    items.forEach((it, i) => {
      const { tg } = it
      let note = ''
      if (tg.images) {
        const got = partsOf(it)
        for (let k = 0; k < tg.images.wanted; k++) {
          const quoted = tg.images.quoted && k === tg.images.wanted - 1
          note += k < got.length ? `（图 ${parts.length + k + 1}${quoted ? ' 是引用的' : ''}）` : quoted ? '（引用的画面没附上）' : '（画面没附上）'
        }
        parts.push(...got)
      }
      body.push(`第 ${i + 1} 条（${dbClock(it.at)}${tg.id ? ` · 这条编号 ${tg.id}` : ''}）：`)
      body.push(`${tg.quote ? `${tg.quote}\n〔这次来信〕\n` : ''}${it.text}${note}`)
    })
    return {
      ...base, label: telegramLabel(group), text: [...head, ...body].join('\n'),
      telegram: {}, // 不止一条，或者重启前留下的：不给「删本人这条」的权限
      images: parts.length > 0 ? { parts, noted: true } : undefined,
    }
  }
  /** 一批 → 交给 routeNow 的那些参数；done 在送成以后调（群记录标成看过、计数，和 withGroupContext 的 done 一样）*/
  const dbBuild = async (b) => {
    if (b.channel === 'telegram') return dbBuildTelegram(b)
    const items = b.items
    const n = items.length
    const group = b.chat.startsWith('group:')
    const gid = group ? b.chat.slice('group:'.length) : null
    const segs = items.map(() => [])
    const seqs = items.map(() => null)
    if (group) {
      const g = groupOf(gid)
      const since = Date.now() - GROUP_CONTEXT_HOURS * 3600_000
      let lo = g.lastShown
      items.forEach((it, i) => {
        const seq = dbSeqOf(g, it)
        if (seq === null) return
        seqs[i] = seq
        // 和 unseenLines 一样：还没给她看过的、6 小时以内的、最多 20 句；这一条和上一条叫她的之间
        segs[i] = g.lines.filter((l) => l.seq > lo && l.seq < seq && l.at >= since).slice(-GROUP_CONTEXT_MAX)
        if (seq > lo) lo = seq
      })
      if (seqs.some((s) => s !== null)) await resolveGroupImages(gid, segs.flat())
    }
    // 每条单独送时会有的记号（重启前留下的一律按别人的话算）
    items.forEach((it, i) => { it.own = it.restored || it.role !== 'admin' ? 'm' : segs[i].some((l) => !l.self) || it.qOthers ? 'x' : 'a' })
    const nick = [...items].reverse().find((it) => it.via === 'dispatch' && typeof it.nickname === 'string')?.nickname
    const label = items.every((it) => it.via === 'steer') ? qqChatLabel(b.chat) : qqChatLabel(b.chat, nick)
    let text
    if (n === 1 && !items[0].restored && typeof items[0].missed !== 'string') text = segs[0].some((l) => !l.self) ? `${items[0].text}\n被叫到之前大家在聊的：\n${groupBlock(segs[0])}` : items[0].text
    else text = dbMergedText(b, items, segs)
    const done = () => {
      const got = seqs.filter((s) => s !== null)
      if (!group || got.length === 0) return
      markShown(gid, Math.max(...got))
      groupOf(gid).lastCalledAt = Date.now()
      seqs.forEach((s, i) => {
        if (s === null) return
        status.groups.called += 1
        if (segs[i].length > 0) status.groups.withContext += 1
      })
    }
    return {
      label, text, done, items,
      role: items.every((it) => it.own !== 'm') ? 'admin' : 'member',
      him: items.some((it) => !it.restored && it.role === 'admin'),
      others: items.some((it, i) => segs[i].some((l) => !l.self) || it.qOthers),
      look: items.some((it) => !it.restored && it.look === true),
      quotes: n === 1 && Array.isArray(items[0].quotes) ? items[0].quotes : undefined,
    }
  }
  /**
   * 送不进去、又有重启前留下的：过一会儿再试（这个聊天这时又攒了新的，就并到前面）。等的工夫一次比一次长（3 个 ms 起翻倍，最长 10 分钟），
   * 等着重试的这一批不再让 dsh-fish、主动搭话、夜里、聊完那一下答忙（holding），免得一批送不进去的把她别的几轮一直压着
*/
  const dbRetryWait = (cfg, retries) => Math.min(DEBOUNCE_RETRY_MAX_MS, Math.max(1_000, 3 * (cfg.ms > 0 ? cfg.ms : DEBOUNCE_MS)) * 2 ** Math.min(retries - 1, 20))
  const dbRetry = (b) => {
    status.debounce.retried += 1
    const cfg = debounceConfig()
    const now = Date.now()
    const retries = (b.retries ?? 0) + 1
    const wait = dbRetryWait(cfg, retries)
    const cur = dbOpen.get(b.key)
    if (cur === b) { Object.assign(b, { retries, notBefore: Math.max(b.notBefore, now + wait) }); dbArm(b, cfg); return }
    // 这个聊天这时又攒了新的：补的那几条排到它前面，跟着它按它自己的静默窗口送（新来的不陪着等重试；再送不进去时新来的各自退回原路）
    if (cur !== undefined) {
      cur.items = [...b.items, ...cur.items]
      cur.retries = Math.max(cur.retries ?? 0, retries)
      cur.restoredOnly = false
      dbArm(cur, cfg)
      return
    }
    Object.assign(b, { capFrom: now, lastAt: now, notBefore: now + wait, timer: null, retries })
    dbOpen.set(b.key, b)
    dbArm(b, cfg)
  }
  /** 送一批：回 'routed'（送进她会话了）或 'failed'（退回原路了、留着重试了、停了留在待送文件里）*/
  const dbDeliverOnce = async (b, why) => {
    const d = status.debounce
    if (dbStopped) return 'failed' // 停了以后才排到的（前面那一批停的时候还在送）：不送了，待送文件里留着，下次起来送
    // 重启前留下的、同一个进程里旧的那一份桥停了以后已经送成的：不再送一遍
    // 还有上一次断电前宿主已经收下、只差从待送文件里划掉的（第 71 条看宿主的会话记录认）；那几条没答完的话先接着答，排在这一批前面
    if (b.items.some((it) => it.restored)) await handedHook.first()
    if (dbStopped) return 'failed'
    const done = b.items.filter((it) => it.restored && (dbDone.has(dbFp(it)) || handedHook.got(it.batches)))
    if (done.length > 0) {
      d.skippedDone += done.length
      b.items = b.items.filter((it) => !done.includes(it))
      if (b.items.length === 0) { b.routed = true; return 'routed' }
    }
    let built = null
    let routed = false
    let error = null
    try {
      built = await dbBuild(b)
      routed = await routeNow({ channel: b.channel, chat: b.chat, label: built.label, text: built.text, role: built.role, him: built.him, others: built.others, look: built.look, quotes: built.quotes, debounced: built.items, group: built.group, telegram: built.telegram, images: built.images, batch: b.id })
    } catch (err) {
      error = err
    }
    if (routed) {
      b.routed = true
      dbMarkDone(b.items)
      missedHook.done(b.items)
      try { built.done() } catch (err) { status.groups.lastError = `${new Date().toISOString()} ${String(err?.message ?? err).slice(0, 160)}` }
      d.batches += 1
      d.carried += b.items.length
      if (b.items.length > 1) d.merged += 1
      if (b.items.length > d.maxBatch) d.maxBatch = b.items.length
      if (why === 'cap') d.flushedByCap += 1
      else if (why === 'order') d.flushedByOrder += 1
      else if (why === 'recovered') d.recovered += 1
      else d.flushedByQuiet += 1
      return 'routed'
    }
    if (error !== null) {
      status.router.lastError = `${new Date().toISOString()} ${String(error?.message ?? error).slice(0, 160)}`
      warn(`攒着的${b.channel === 'telegram' ? ' Telegram' : ' QQ'} 消息没送到她那里：${error?.message ?? error}`)
    }
    if (dbStopped) return 'failed' // 待送文件里还留着（停的时候写的），下次起来再送
    // 这次起来以后收到的：每条各自退回原路（和原来一样，不跟着重启前留下的那几条一起等重试、也不跟着它们按别人的话算）；
    // 重启前留下的（没有原路了）：过一会儿再试
    const back = b.items.filter((it) => typeof it.fallback === 'function')
    const keep = b.items.filter((it) => typeof it.fallback !== 'function')
    if (keep.length > 0) {
      b.items = keep
      b.restoredOnly = keep.every((it) => it.restored)
      dbRetry(b)
      b.retrying = true
    } else b.fellBack = true
    if (back.length > 0) {
      for (const it of back) {
        status.router.fellBack += 1
        d.fellBack += 1
        try { await it.fallback() } catch (err) { warn(`退回原路也没送成：${err?.message ?? err}`) }
      }
      writeStatus()
    }
    return 'failed'
  }
  /** 外面再包一层：里面意外抛错时，没送成、也没退回原路、没排上重试的，留着重试（不丢）*/
  const dbDeliver = async (b, why) => {
    try {
      return await dbDeliverOnce(b, why)
    } catch (err) {
      dbErr('攒着的没送成', err)
      if (b.routed === true) return 'routed'
      if (!dbStopped && b.fellBack !== true && b.retrying !== true) {
        try { dbRetry(b) } catch (err2) { dbErr('重试也没排上', err2) }
      }
      return 'failed'
    }
  }
  /**
   * 停了以后才送成的那一批（停的那一刻正在送）：从待送文件里划掉，下次起来不再送一遍。
   * 只认这一份桥自己的批号（批号里带进程号和起来的时刻）：文件已经被新的那一份桥读回去、改写过的话，这里什么都不动（那边靠指纹认）
*/
  const dbForgetStopped = (id) => {
    try {
      const j = JSON.parse(readFileSync(DEBOUNCE_PENDING_FILE, 'utf8'))
      if (!Array.isArray(j?.batches) || !j.batches.some((x) => x?.id === id)) return
      const rest = j.batches.filter((x) => x?.id !== id)
      if (rest.length === 0) rmSync(DEBOUNCE_PENDING_FILE, { force: true })
      else {
        const tmp = `${DEBOUNCE_PENDING_FILE}.tmp`
        writeFileSync(tmp, JSON.stringify({ ...j, batches: rest }))
        renameSync(tmp, DEBOUNCE_PENDING_FILE)
      }
      status.debounce.forgotAfterStop += 1
    } catch { /* 读不出、写不成：留着，下次起来照样补送（宁可重一次，不丢）*/ }
  }
  /** 把这个聊天攒着的那一批送出去（排在这个聊天上一批后面）；返回这个聊天最后一批送完的 Promise*/
  const dbFlush = (key, why) => {
    const b = dbOpen.get(key)
    if (b === undefined) return dbTail.get(key) ?? Promise.resolve()
    dbOpen.delete(key)
    if (b.timer !== null) { clearTimeout(b.timer); b.timer = null }
    b.retrying = false
    b.fellBack = false
    dbSending.set(b.id, { key, batch: b })
    const p = (dbTail.get(key) ?? Promise.resolve()).then(() => dbDeliver(b, why)).then((res) => {
      dbSending.delete(b.id)
      if (dbTail.get(key) === p) dbTail.delete(key)
      if (!dbStopped) {
        dbSave()
        writeStatus()
      } else if (res === 'routed') dbForgetStopped(b.id)
    }).catch((err) => dbErr('送完收尾出错', err))
    dbTail.set(key, p)
    return p
  }
  /** 待送文件里 Telegram 那几样，逐个核对形状*/
  const dbTelegramIn = (t) => {
    if (t === null || typeof t !== 'object') return null
    const str = (v) => (typeof v === 'string' ? v : null)
    const im = t.images
    const parts = Array.isArray(im?.parts) ? im.parts.filter((p) => p?.type === 'image' && typeof p.attachment?.attachmentId === 'string' && Number.isFinite(p.encodedBytes)) : []
    return {
      id: Number.isSafeInteger(t.id) ? t.id : null, quote: str(t.quote) ?? '', original: str(t.original) ?? '', pairedSender: t.pairedSender === true,
      key: str(t.key), speakerId: str(t.speakerId), speakerName: str(t.speakerName),
      images: Number.isSafeInteger(im?.wanted) && im.wanted > 0 && im.wanted <= 2 ? { parts: parts.slice(0, im.wanted), wanted: im.wanted, quoted: im.quoted === true } : null,
    }
  }
  /** 待送文件里的一条 → 攒着的一条（重启前留下的：没有原路、不信它写的档）*/
  const dbItemIn = (r, chat, channel) => {
    if (r === null || typeof r !== 'object' || !Number.isFinite(r.at) || typeof r.text !== 'string' || r.text === '' || r.chatId !== chat) return null
    if (r.via !== 'dispatch' && r.via !== 'steer') return null
    const str = (v) => (typeof v === 'string' ? v : null)
    const tg = channel === 'telegram' ? dbTelegramIn(r.tg) : null
    if (channel === 'telegram' && tg === null) return null
    return {
      at: r.at, via: r.via, chatId: chat, text: r.text, role: r.role === 'admin' ? 'admin' : 'member', nickname: str(r.nickname), look: false,
      qOthers: r.qOthers === true, quotes: Array.isArray(r.quotes) ? r.quotes.filter((q) => typeof q === 'string') : null,
      gid: chat.startsWith('group:') ? chat.slice('group:'.length) : null, seq: Number.isSafeInteger(r.seq) ? r.seq : null, mid: str(r.mid),
      who: tg?.speakerName ?? null, mention: r.mention === true, ledger: str(r.ledger), restored: true, fallback: null, tg,
    }
  }
  /** 起来以后等多久才补送：一个满窗口（max(ms, maxMs)，缺省 60 秒；关着时按缺省），刚起来时代理可能还没接好，最多等 2 分钟*/
  const dbRestoreWait = ({ ms, maxMs }) => Math.min(DEBOUNCE_RESTORE_MAX_MS, ms > 0 ? Math.max(ms, maxMs) : DEBOUNCE_MAX_MS)
  /** 起来的时候：上次停的时候（或者断电前）还攒着、正在送的，读回来，等一个静默窗口再补送*/
  const dbRestore = () => {
    let raw
    try {
      raw = readFileSync(DEBOUNCE_PENDING_FILE, 'utf8')
    } catch (err) {
      if (err?.code !== 'ENOENT') dbErr('待送文件读不出', err)
      return
    }
    let list
    try {
      list = JSON.parse(raw)?.batches
      if (!Array.isArray(list)) throw new Error('没有 batches')
    } catch (err) {
      // 坏了：挪到旁边留着（不删），这次不补送
      try { renameSync(DEBOUNCE_PENDING_FILE, `${DEBOUNCE_PENDING_FILE}.bad-${Date.now()}`) } catch { /* 挪不动就留在原处，下次再看*/ }
      status.debounce.restoreDropped += 1
      dbErr('待送文件坏了，挪到旁边', err)
      return
    }
    const now = Date.now()
    const cfg = debounceConfig()
    const wait = dbRestoreWait(cfg)
    let dropped = 0
    for (const sb of list) {
      const chat = typeof sb?.chat === 'string' ? sb.chat : ''
      const channel = sb?.channel === 'telegram' ? 'telegram' : 'qq'
      if (!dbChatOk(channel, chat) || !Array.isArray(sb.items)) { dropped += 1; continue }
      const items = []
      for (const r of sb.items) {
        const it = dbItemIn(r, chat, channel)
        if (it === null) dropped += 1
        else items.push(Object.assign(it, { batches: [...(Array.isArray(r.batches) ? r.batches : []), sb.id] })) // 第 71 条
      }
      if (items.length === 0) continue
      const key = dbKeyOf(channel, chat)
      let b = dbOpen.get(key)
      if (b === undefined) {
        b = { id: `${dbTag}-${++dbSeq}`, key, channel, chat, capFrom: now, lastAt: now, notBefore: now + wait, items: [], timer: null, retries: 0, restoredOnly: true }
        dbOpen.set(key, b)
      }
      b.items.push(...items)
      status.debounce.restored += items.length
    }
    if (dropped > 0) {
      status.debounce.restoreDropped += dropped
      // 有认不出的条目：原文件整份另存一份（.bad-<时刻>）再改写，认不出的那几条不丢
      try { writeFileSync(`${DEBOUNCE_PENDING_FILE}.bad-${Date.now()}`, raw) } catch (err) { dbErr('认不出的那几条没另存成', err) }
      dbErr('待送文件里有认不出的条目，原文件另存了一份', `${dropped} 处`)
    }
    for (const b of dbOpen.values()) {
      b.items.sort((x, y) => x.at - y.at)
      dbArm(b, cfg)
    }
    dbSave()
  }
  /** 停：不再送、不再攒；攒着的写最后一次（正在送的也在里面），下次起来补送*/
  const dbStop = () => {
    if (dbStopped) return
    for (const b of dbOpen.values()) {
      if (b.timer !== null) clearTimeout(b.timer)
      b.timer = null
      status.debounce.flushedOnStop += 1
    }
    dbSave(true)
    dbStopped = true
    writeStatus()
  }
  Object.assign(debounceHooks, {
    // 还没到点的那一批不算（等重试、刚起来等补送：可能要等好几分钟，不该一直压着 dsh-fish 和桥自己的几轮）
    holding: () => !dbStopped && (dbSending.size > 0 || [...dbOpen.values()].some((b) => !(b.notBefore > Date.now()))),
    pendingFor: (key) => !dbStopped && dbBusyKey(key),
    flushFirst: (key) => dbFlush(key, 'order'),
    hold: (inst, a) => dbHold(inst, a),
    holdTelegram: (a) => dbHoldTelegram(a),
  })
  // dsh-fish 问她忙不忙（ctx.bail：前面那个监听答了 undefined 才问到这里）：攒着、正在送的时候答忙
  ctx.on('dsh-fish/busy', (sessionId) => (sessionId === mainSessionId() && debounceHooks.holding() ? true : undefined))
  if (routerOn) {
    try { dbRestore() } catch (err) { dbErr('读回待送的没成', err) }
    writeStatus()
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => dbStop, 'local-bridge.debounce')
  else ctx.on('dispose', dbStop)

