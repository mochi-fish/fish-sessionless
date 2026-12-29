  // ---- 28. 她问人的卡片转到 QQ 私聊 ----
  const FISH_CARD_KEEP_MS = 7 * 24 * 3600_000 // 只是清旧账。过没过期由 dsh-fish 说了算：ask 一天，规矩申请三天，带东西回家不过期
  const FISH_CARD_HINT_MS = 24 * 3600_000 // 没引用的那句提醒，只在这段时间里提
  const FISH_CARD_MARK = '【卡片】'
  status.cards = { relayed: 0, answered: 0, failed: 0, open: 0, lastError: '' }
  const fishCardError = (message) => { status.cards.lastError = `${new Date().toISOString()} ${String(message).slice(0, 160)}` }
  let fishCards = (() => {
    try {
      const saved = JSON.parse(readFileSync(FISH_CARD_FILE, 'utf8'))?.cards
      return Array.isArray(saved) ? saved.filter((c) => typeof c?.id === 'string' && Array.isArray(c.ids) && Array.isArray(c.options) && Number.isFinite(c.at)) : []
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        // 里面是还没答的卡。别让下一次保存把它盖掉
        fishCardError(`卡片记录读不出来：${err?.message ?? err}`)
        warn(`卡片记录读不出来，挪到一边：${err?.message ?? err}`)
        try { renameSync(FISH_CARD_FILE, `${FISH_CARD_FILE}.bad-${Date.now()}`) } catch { /* 挪不走就算了*/ }
      }
      return []
    }
  })()
  const fishCardSeen = new Map() // message_id → 第一次的结果。这一段跑在 onebot 的去重之前，重投要和第一次一样
  const fishCardSettling = new Set() // 正在记账的卡：两句同时到，只有第一句去记
  const saveFishCards = () => {
    status.cards.open = fishCards.filter((c) => c.closed !== true).length
    try {
      writeFileSync(`${FISH_CARD_FILE}.tmp`, JSON.stringify({ cards: fishCards }, null, 1))
      renameSync(`${FISH_CARD_FILE}.tmp`, FISH_CARD_FILE)
    } catch (err) { fishCardError(err?.message ?? err) }
  }
  status.cards.open = fishCards.filter((c) => c.closed !== true).length
  // 提醒发给主人。带上 card 时记下提醒的 message_id：主人顺手引用这句回数字，也算答这张卡
  const fishCardSay = async (text, card) => {
    try {
      const ids = await channels.get('qq')?.send(REACH_CHAT, `${FISH_CARD_MARK}${text}`)
      if (card !== undefined && Array.isArray(ids)) {
        card.ids.push(...ids.map(String))
        saveFishCards()
      }
    } catch { /* 提醒发不出去不影响别的*/ }
  }
  // 选项本身是数字时不编号，不然「回 1」和「选项 1」说不清
  const fishCardPlain = (options) => options.some((label) => /^\d+$/.test(label.normalize('NFKC').trim()))
  const fishCardHow = (options) => (fishCardPlain(options) ? `回 ${options.join('、')}` : `回 ${options.map((_, i) => i + 1).join('、')}`)
  const fishCardText = (q, options, detail) => [
    `${FISH_CARD_MARK}${String(q.header ?? '').trim() || '她有事想问你'}`,
    String(q.question ?? '').trim(),
    ...(detail ? [`为什么：${detail}`] : []),
    fishCardPlain(options) ? options.join(' / ') : options.map((label, i) => `${i + 1} ${label}`).join(' / '),
    fishCardPlain(options) ? '引用这条回复，回选项原文才记上。' : '引用这条回复，回数字或选项才记上。',
  ].filter((line) => line !== '').join('\n')
  const fishCardRelay = async (channel, card, q, options) => {
    let ids
    try {
      // 按文字发：sendToChat 超过 textImageThreshold（onebot 0.9.19 默认 150 字，0.10.0 起 350）会变成一张图，引用时就看不出是卡片了
      const text = fishCardText(q, options, String(card.detail ?? '').trim())
      // 第 47 条：没有 sendSegments 时退回 channel.send 的那一支删了（没有它就是 onebot 还没接上，channel.send 一样发不出去）：发不出去就不接
      if (typeof groupBridge?.sendSegments !== 'function') throw new Error('onebot 还没接上（没有 sendSegments）')
      ids = [await groupBridge.sendSegments(REACH_CHAT, [{ type: 'text', data: { text } }])].filter((id) => id !== undefined && id !== null)
    } catch (err) {
      fishCardError(err?.message ?? err)
      writeStatus()
      return undefined // 发不出去就不接，dsh-fish 照常弹在桌面上
    }
    const now = Date.now()
    fishCards = [
      ...fishCards.filter((c) => c.id !== card.id && now - c.at < FISH_CARD_KEEP_MS),
      // 按字符截，别把半个 emoji 送进她的会话
      { id: card.id, ids: (Array.isArray(ids) ? ids : []).map(String), options, q: Array.from(String(q.question ?? '').trim()).slice(0, 40).join(''), at: now },
    ]
    saveFishCards()
    status.cards.relayed += 1
    writeStatus()
    return { via: 'QQ 私聊' }
  }
  // 她出门时在另一条会话里：bring_back 只能从那条调
  const fishOutingSession = () => {
    try {
      const active = JSON.parse(readFileSync(join(dirname(FISH_HOME_JSON), 'outings.json'), 'utf8'))?.outings?.find((o) => o?.status === 'active')
      return String(active?.sessionId ?? '').replace(/^session-/, '')
    } catch { return '' }
  }
  // dsh-fish 弹卡之前会问一声。不接的情况同步返回，别挡住别的插件（bail 停在第一个非空返回值上）
  ctx.on('dsh-fish/card', (card) => {
    if (!LB_OWNER_KNOWN || !routerOn || status.groups.state !== 'on') return undefined // 不知道主人的 QQ 就没处发；回答靠 processInbound 的钩子，它没挂上就答不回来
    const main = mainSessionId()
    const sid = String(card?.sessionId ?? '').replace(/^session-/, '')
    if (main === null || sid === '' || (sid !== main.replace(/^session-/, '') && sid !== fishOutingSession())) return undefined
    const channel = channels.get('qq')
    const q = Array.isArray(card?.questions) && card.questions.length === 1 ? card.questions[0] : null
    const options = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o?.label ?? '').trim()).filter((label) => label !== '')
    if (channel === undefined || q === null || options.length === 0 || typeof card.id !== 'string' || card.id === '') return undefined
    return fishCardRelay(channel, card, q, options)
  })
  // message_id 对不上时再看一眼主人引用的那条：是这张卡就给卡，是【卡片】但对不上哪张给 null，别的给 undefined
  const fishCardByQuote = async (replyId) => {
    if (!/^-?\d+$/.test(String(replyId)) || typeof groupBridge?.guardedConnectionCall !== 'function') return undefined
    try {
      const res = await groupBridge.guardedConnectionCall('get_msg', { message_id: Number(replyId) })
      const raw = typeof res?.raw_message === 'string' && res.raw_message !== '' ? res.raw_message : JSON.stringify(res?.message ?? '')
      if (!raw.includes(FISH_CARD_MARK)) return undefined
      const hits = fishCards.filter((c) => raw.includes(c.q))
      return hits.findLast((c) => c.closed !== true) ?? hits.at(-1) ?? null
    } catch { return undefined }
  }
  // 选项原文优先（和 dsh-fish 一样），其次第几个，也认照抄卡上的「1 可以」
  const fishCardOption = (text, options) => {
    const norm = (value) => value.normalize('NFKC').replace(/[\s。.!~]+$/u, '').trim()
    const t = norm(text)
    const hit = options.find((label) => label === text.trim()) ?? options.find((label) => norm(label) === t)
    if (hit !== undefined || fishCardPlain(options)) return hit
    const m = t.match(/^(\d+)(?:[\s.、:)]*(.+))?$/)
    if (m === null) return undefined
    const picked = options[Number(m[1]) - 1]
    return picked !== undefined && (m[2] === undefined || norm(m[2]) === norm(picked)) ? picked : undefined
  }
  // 给她的那句送不到（会话一时起不来）就记在卡上，主人下次说话时补上：记上了的事她得知道
  const fishCardTell = async (card, note) => {
    let told = false
    try {
      told = await route({ channel: 'qq', chat: REACH_CHAT, label: qqChatLabel(REACH_CHAT), text: note, role: 'admin' })
    } catch (err) { warn(`卡片的结果没送到她那里：${err?.message ?? err}`) }
    if (told) delete card.unheard
    else card.unheard = note
    saveFishCards()
    return told
  }
  const fishCardInboundOnce = async (inbound) => {
    if (fishCards.length === 0 && inbound.replyId === undefined) return false
    const now = Date.now()
    const kept = fishCards.filter((c) => now - c.at < FISH_CARD_KEEP_MS)
    if (kept.length !== fishCards.length) {
      fishCards = kept
      saveFishCards()
    }
    for (const c of fishCards.filter((x) => typeof x.unheard === 'string')) await fishCardTell(c, c.unheard)
    const text = String(inbound.text ?? '').replace(/\[引用\]/g, '').trim()
    if (inbound.replyId === undefined) {
      const near = fishCards.filter((c) => c.closed !== true && c.hinted !== true && now - c.at < FISH_CARD_HINT_MS && fishCardOption(text, c.options) !== undefined)
      if (near.length === 0) return false
      for (const c of near) c.hinted = true
      saveFishCards()
      await fishCardSay('这句没记到卡上，也可能你说的是别的事。要算数就引用那张卡回复。这句话她看得到。', near.length === 1 ? near[0] : undefined) // 这句没说是哪张，有两张时引用它答不到任何一张
      return false
    }
    const card = fishCards.find((c) => c.ids.includes(String(inbound.replyId))) ?? await fishCardByQuote(inbound.replyId)
    if (card === null) {
      await fishCardSay('引用的这条对不上开着的卡，没记上。要记就引用那张卡回复。这句话她看得到。')
      return false
    }
    if (card === undefined) return false
    // 记上的那条重投（重启之后内存里的记录没了）：和当时一样，什么都不用再说
    if (card.closed === true && card.mid !== undefined && card.mid === String(inbound.messageId ?? '')) return true
    if (fishCardSettling.has(card.id)) {
      await fishCardSay('这张卡上一句还在记，这句没算。这句话她看得到。', card)
      return false
    }
    const label = fishCardOption(text, card.options)
    if (label === undefined) {
      if (card.closed !== true) await fishCardSay(`这句没记成选项。要记就引用那张卡${fishCardHow(card.options)}。这句话她看得到。`, card)
      return false
    }
    fishCardSettling.add(card.id)
    let result
    try {
      result = await ctx.bail?.('dsh-fish/answer', { id: card.id, selected: [label] })
    } finally { fishCardSettling.delete(card.id) }
    if (result?.ok !== true) {
      const why = String(result?.why ?? 'dsh-fish 没接')
      status.cards.failed += 1
      fishCardError(why)
      writeStatus()
      await fishCardSay(`这张没记上：${why}。`, card)
      return fishCardTell(card, `（${OWNER()}想答你那张卡：「${card.q}」→ ${label}。没记上：${why}）`)
    }
    card.closed = true
    if (inbound.messageId !== undefined) card.mid = String(inbound.messageId)
    saveFishCards()
    status.cards.answered += 1
    writeStatus()
    // 隔天才答的，她得知道是哪天问的：rest 算的是问的那一天
    const asked = new Date(card.at)
    const day = asked.toDateString() === new Date(now).toDateString() ? '' : `（这张是 ${asked.getMonth() + 1} 月 ${asked.getDate()} 日问的）`
    await fishCardTell(card, `（${OWNER()}答了你那张卡：「${card.q}」→ ${label}）${day}`)
    return true // 记上了，原话不再送；那句没送到的话下次补
  }
  /** 主人的私聊进来一句。返回 true：这句已经处理了，不用再送她*/
  const fishCardInbound = (inbound) => {
    if (inbound?.kind !== 'private' || inbound.userId !== OWNER_QQ) return false
    const mid = String(inbound.messageId ?? '')
    if (mid === '') return fishCardInboundOnce(inbound)
    if (fishCardSeen.has(mid)) return fishCardSeen.get(mid)
    const result = fishCardInboundOnce(inbound)
    fishCardSeen.set(mid, result)
    if (fishCardSeen.size > 256) fishCardSeen.delete(fishCardSeen.keys().next().value)
    return result
  }

